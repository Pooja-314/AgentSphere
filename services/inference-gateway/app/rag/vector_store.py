import math
from typing import Any
import httpx
from app.config import settings
from app.documents.embeddings import EMBEDDING_DIM
from app.providers.base import ProviderError


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


class TenantVectorStore:
    """
    Tenant-scoped vector storage backed by Qdrant HTTP REST API when QDRANT_URL is reachable,
    with an isolated in-memory vector index fallback for zero-cost offline / unit test execution.
    Every read and delete strictly requires and filters on `tenant_id`.
    """

    def __init__(self) -> None:
        self.collection_name = f"{settings.qdrant_collection_prefix}_chunks"
        self._memory_points: dict[str, dict[str, Any]] = {}
        self._qdrant_available: bool | None = None

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if settings.qdrant_api_key:
            headers["api-key"] = settings.qdrant_api_key
        return headers

    async def _ensure_qdrant_collection(self) -> bool:
        if not settings.qdrant_url:
            if settings.require_qdrant:
                raise ProviderError(
                    "Qdrant Cloud is required in cloud production mode (QDRANT_URL is not configured).",
                    code="QDRANT_UNAVAILABLE",
                    retryable=False,
                    status_code=503,
                )
            return False
        if self._qdrant_available is False and not settings.require_qdrant:
            return False
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                r = await client.get(
                    f"{settings.qdrant_url}/collections/{self.collection_name}",
                    headers=self._headers(),
                )
                if r.status_code == 200:
                    self._qdrant_available = True
                    return True
                create = await client.put(
                    f"{settings.qdrant_url}/collections/{self.collection_name}",
                    headers=self._headers(),
                    json={"vectors": {"size": EMBEDDING_DIM, "distance": "Cosine"}},
                )
                self._qdrant_available = create.status_code in (200, 201)
                if not self._qdrant_available and settings.require_qdrant:
                    raise ProviderError(
                        f"Failed to initialize Qdrant collection (HTTP {create.status_code}).",
                        code="QDRANT_UNAVAILABLE",
                        retryable=True,
                        status_code=503,
                    )
                return bool(self._qdrant_available)
        except ProviderError:
            raise
        except Exception as exc:
            self._qdrant_available = False
            if settings.require_qdrant:
                raise ProviderError(
                    f"Qdrant Cloud unreachable in required mode: {type(exc).__name__}",
                    code="QDRANT_UNAVAILABLE",
                    retryable=True,
                    status_code=503,
                ) from exc
            return False

    async def upsert_chunks(
        self,
        tenant_id: str,
        points: list[dict[str, Any]],
    ) -> str:
        """Upserts vector points strictly tagged with tenant_id."""
        if not tenant_id:
            raise ValueError("tenant_id is mandatory for vector upsert.")

        sanitized = []
        for p in points:
            payload = {**p["payload"], "tenant_id": tenant_id}
            sanitized.append(
                {
                    "id": p["id"],
                    "vector": p["vector"],
                    "payload": payload,
                }
            )

        if await self._ensure_qdrant_collection():
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.put(
                    f"{settings.qdrant_url}/collections/{self.collection_name}/points?wait=true",
                    headers=self._headers(),
                    json={"points": sanitized},
                )
                if resp.status_code in (200, 201):
                    return "qdrant"

        for p in sanitized:
            self._memory_points[p["id"]] = p
        return "in-memory-tenant-isolated"

    async def delete_document_vectors(self, tenant_id: str, document_id: str) -> int:
        """Deletes all vectors belonging to (tenant_id, document_id)."""
        if not tenant_id:
            raise ValueError("tenant_id is mandatory for vector deletion.")

        if await self._ensure_qdrant_collection():
            try:
                async with httpx.AsyncClient(timeout=5.0) as client:
                    await client.post(
                        f"{settings.qdrant_url}/collections/{self.collection_name}/points/delete?wait=true",
                        headers=self._headers(),
                        json={
                            "filter": {
                                "must": [
                                    {"key": "tenant_id", "match": {"value": tenant_id}},
                                    {"key": "document_id", "match": {"value": document_id}},
                                ]
                            }
                        },
                    )
            except Exception:
                pass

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
        """Performs tenant-scoped vector similarity search. Cross-tenant records are never returned."""
        if not tenant_id:
            raise ValueError("tenant_id is mandatory for vector search.")

        if await self._ensure_qdrant_collection():
            must_filters: list[dict[str, Any]] = [
                {"key": "tenant_id", "match": {"value": tenant_id}}
            ]
            if knowledge_source_ids:
                must_filters.append(
                    {"key": "knowledge_source_id", "match": {"any": knowledge_source_ids}}
                )
            try:
                async with httpx.AsyncClient(timeout=5.0) as client:
                    resp = await client.post(
                        f"{settings.qdrant_url}/collections/{self.collection_name}/points/search",
                        headers=self._headers(),
                        json={
                            "vector": query_vector,
                            "filter": {"must": must_filters},
                            "limit": limit,
                            "with_payload": True,
                        },
                    )
                    if resp.status_code == 200:
                        hits = resp.json().get("result", [])
                        # Defense-in-depth verification of tenant_id
                        verified = [
                            {
                                "id": str(h["id"]),
                                "score": float(h["score"]),
                                "payload": h["payload"],
                            }
                            for h in hits
                            if h.get("payload", {}).get("tenant_id") == tenant_id
                        ]
                        return verified, "qdrant"
            except Exception:
                pass

        # In-memory tenant-isolated fallback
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


vector_store = TenantVectorStore()
