import asyncio
import json
import math
import uuid
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import asyncpg

from app.config import settings
from app.documents.embeddings import validate_embedding
from app.providers.base import ProviderError

# Transient errors seen when Neon compute wakes from idle or the pooler drops a connection.
_TRANSIENT = (
    OSError,
    asyncio.TimeoutError,
    asyncpg.PostgresConnectionError,
    asyncpg.InterfaceError,
    asyncpg.CannotConnectNowError,
    asyncpg.TooManyConnectionsError,
)


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def asyncpg_dsn(url: str) -> str:
    """Prisma/libpq URLs carry params asyncpg would send as server settings (pgbouncer, schema, ...)."""
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query) if k == "sslmode"]
    return urlunsplit(parts._replace(scheme="postgresql", query=urlencode(query)))


def _vector_literal(vec: list[float]) -> str:
    return "[" + ",".join(repr(float(x)) for x in validate_embedding(vec)) + "]"


class TenantVectorStore:
    """
    Tenant-scoped vector storage backed by Neon PostgreSQL + pgvector (table `document_vectors`)
    when DATABASE_URL is configured, with an isolated in-memory index for offline / unit-test runs.

    Every pgvector statement runs inside a transaction that first sets
    `app.current_tenant_id` with set_config(..., is_local=true), so FORCE RLS on document_vectors
    scopes it to one tenant and the setting cannot leak through pooled connections.
    Queries also filter on organization_id explicitly (defense in depth).
    """

    def __init__(self) -> None:
        self._memory_points: dict[str, dict[str, Any]] = {}
        self._pool: asyncpg.Pool | None = None
        self._pool_lock = asyncio.Lock()
        self._iterative_scan = False

    def _use_pg(self) -> bool:
        if settings.database_url:
            return True
        if settings.require_pgvector:
            raise ProviderError(
                "pgvector storage is required (REQUIRE_PGVECTOR=true) but DATABASE_URL is not configured.",
                code="VECTOR_STORE_UNAVAILABLE",
                retryable=False,
                status_code=503,
            )
        return False

    async def _get_pool(self) -> asyncpg.Pool:
        async with self._pool_lock:
            if self._pool is None:
                self._pool = await asyncpg.create_pool(
                    asyncpg_dsn(settings.database_url),
                    min_size=0,
                    max_size=settings.vector_db_pool_size,
                    timeout=settings.vector_db_connect_timeout_seconds,
                    command_timeout=settings.vector_db_command_timeout_seconds,
                    # Neon's pooler runs PgBouncer in transaction mode: no server-side prepared statements.
                    statement_cache_size=0,
                    max_inactive_connection_lifetime=60,
                )
                version = await self._pool.fetchval(
                    "SELECT extversion FROM pg_extension WHERE extname = 'vector'"
                )
                if version is None:
                    raise ProviderError(
                        "pgvector extension is not installed. Run the Prisma migrations as the owner role.",
                        code="VECTOR_STORE_UNAVAILABLE",
                        retryable=False,
                        status_code=503,
                    )
                major, minor = (int(p) for p in version.split(".")[:2])
                self._iterative_scan = (major, minor) >= (0, 8)
            return self._pool

    async def _in_tenant_tx(self, tenant_id: str, fn):
        """Runs fn(conn) in a tenant-scoped transaction; retries transient connection failures."""
        attempts = settings.vector_db_max_retries + 1
        for attempt in range(1, attempts + 1):
            try:
                pool = await self._get_pool()
                async with pool.acquire() as conn:
                    async with conn.transaction():
                        await conn.execute(
                            "SELECT set_config('app.current_tenant_id', $1, true)", tenant_id
                        )
                        return await fn(conn)
            except ProviderError:
                raise
            except _TRANSIENT as exc:
                if attempt == attempts:
                    raise ProviderError(
                        f"Vector database unavailable: {type(exc).__name__}",
                        code="VECTOR_STORE_UNAVAILABLE",
                        retryable=True,
                        status_code=503,
                    ) from exc
                await asyncio.sleep(0.5 * 2 ** (attempt - 1))
            except asyncpg.PostgresError as exc:
                # Class name only: server messages can echo row data.
                raise ProviderError(
                    f"Vector database error: {type(exc).__name__}",
                    code="VECTOR_STORE_ERROR",
                    retryable=False,
                    status_code=500,
                ) from exc

    @staticmethod
    def _require_uuid_tenant(tenant_id: str) -> str:
        try:
            return str(uuid.UUID(tenant_id))
        except (ValueError, AttributeError, TypeError) as exc:
            raise ProviderError(
                "tenant_id must be an organization UUID.",
                code="INVALID_TENANT_ID",
                retryable=False,
                status_code=400,
            ) from exc

    async def upsert_chunks(
        self,
        tenant_id: str,
        points: list[dict[str, Any]],
    ) -> str:
        """
        Atomically replaces the vectors of every document in `points` for this tenant
        (delete + insert in one transaction), so a failed re-index never leaves a half-written document.
        """
        if not tenant_id:
            raise ValueError("tenant_id is mandatory for vector upsert.")

        sanitized = [
            {"id": p["id"], "vector": validate_embedding(p["vector"]), "payload": {**p["payload"], "tenant_id": tenant_id}}
            for p in points
        ]
        document_ids = sorted({p["payload"]["document_id"] for p in sanitized})

        if self._use_pg():
            org_id = self._require_uuid_tenant(tenant_id)
            rows = [
                (
                    p["id"],
                    org_id,
                    str(p["payload"]["knowledge_source_id"]),
                    str(p["payload"]["document_id"]),
                    int(p["payload"].get("chunk_index", 0)),
                    str(p["payload"].get("filename", "unknown")),
                    str(p["payload"].get("content", "")),
                    json.dumps(p["payload"].get("metadata", {})),
                    _vector_literal(p["vector"]),
                )
                for p in sanitized
            ]

            async def write(conn):
                await conn.execute(
                    "DELETE FROM document_vectors WHERE organization_id = $1 AND document_id = ANY($2::text[])",
                    org_id,
                    document_ids,
                )
                await conn.executemany(
                    """
                    INSERT INTO document_vectors
                      (id, organization_id, knowledge_source_id, document_id, chunk_index,
                       filename, content, metadata, embedding)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::vector)
                    """,
                    rows,
                )

            await self._in_tenant_tx(org_id, write)
            return "pgvector"

        for pid, pt in list(self._memory_points.items()):
            if pt["payload"]["tenant_id"] == tenant_id and pt["payload"].get("document_id") in document_ids:
                del self._memory_points[pid]
        for p in sanitized:
            self._memory_points[p["id"]] = p
        return "in-memory-tenant-isolated"

    async def delete_document_vectors(self, tenant_id: str, document_id: str) -> int:
        """Deletes all vectors belonging to (tenant_id, document_id)."""
        if not tenant_id:
            raise ValueError("tenant_id is mandatory for vector deletion.")

        if self._use_pg():
            org_id = self._require_uuid_tenant(tenant_id)

            async def delete(conn):
                status = await conn.execute(
                    "DELETE FROM document_vectors WHERE organization_id = $1 AND document_id = $2",
                    org_id,
                    document_id,
                )
                return int(status.split()[-1])

            return await self._in_tenant_tx(org_id, delete)

        to_delete = [
            pid
            for pid, pt in self._memory_points.items()
            if pt["payload"].get("tenant_id") == tenant_id
            and pt["payload"].get("document_id") == document_id
        ]
        for pid in to_delete:
            del self._memory_points[pid]
        return len(to_delete)

    async def search(
        self,
        *,
        tenant_id: str,
        query_vector: list[float],
        knowledge_source_ids: list[str] | None = None,
        limit: int = 10,
    ) -> tuple[list[dict[str, Any]], str]:
        """Performs tenant-scoped cosine similarity search. Cross-tenant records are never returned."""
        if not tenant_id:
            raise ValueError("tenant_id is mandatory for vector search.")
        validate_embedding(query_vector)

        if self._use_pg():
            org_id = self._require_uuid_tenant(tenant_id)
            vec = _vector_literal(query_vector)

            async def query(conn):
                if self._iterative_scan:
                    # pgvector >= 0.8: keep scanning the HNSW index until enough rows pass the tenant filter.
                    await conn.execute("SELECT set_config('hnsw.iterative_scan', 'relaxed_order', true)")
                return await conn.fetch(
                    """
                    SELECT id, organization_id::text AS tenant_id, knowledge_source_id, document_id,
                           chunk_index, filename, content, metadata,
                           1 - (embedding <=> $2::vector) AS score
                    FROM document_vectors
                    WHERE organization_id = $1
                      AND ($3::text[] IS NULL OR knowledge_source_id = ANY($3::text[]))
                    ORDER BY embedding <=> $2::vector
                    LIMIT $4
                    """,
                    org_id,
                    vec,
                    knowledge_source_ids or None,
                    limit,
                )

            rows = await self._in_tenant_tx(org_id, query)
            hits = [
                {
                    "id": r["id"],
                    "score": round(float(r["score"]), 6),
                    "payload": {
                        # Callers compare payload tenant_id to the request's tenant_id as-is.
                        "tenant_id": tenant_id,
                        "knowledge_source_id": r["knowledge_source_id"],
                        "document_id": r["document_id"],
                        "chunk_index": r["chunk_index"],
                        "filename": r["filename"],
                        "content": r["content"],
                        "metadata": json.loads(r["metadata"]),
                    },
                }
                for r in rows
                if r["tenant_id"] == org_id  # defense in depth on top of WHERE + RLS
            ]
            hits.sort(key=lambda h: h["score"], reverse=True)  # relaxed_order may be slightly out of order
            return hits, "pgvector"

        scored = []
        for pid, pt in self._memory_points.items():
            payload = pt["payload"]
            if payload.get("tenant_id") != tenant_id:
                continue
            if knowledge_source_ids and payload.get("knowledge_source_id") not in knowledge_source_ids:
                continue
            sim = cosine_similarity(query_vector, pt["vector"])
            scored.append({"id": pid, "score": round(sim, 6), "payload": payload})

        scored.sort(key=lambda x: x["score"], reverse=True)
        return scored[:limit], "in-memory-tenant-isolated"

    async def ping(self) -> str:
        """Readiness probe: 'ok', 'disabled' (in-memory mode) or 'unavailable'."""
        if not settings.database_url:
            return "disabled"
        try:
            pool = await self._get_pool()
            await pool.fetchval("SELECT 1")
            return "ok"
        except Exception:
            return "unavailable"

    async def close(self) -> None:
        if self._pool is not None:
            await self._pool.close()
            self._pool = None


vector_store = TenantVectorStore()
