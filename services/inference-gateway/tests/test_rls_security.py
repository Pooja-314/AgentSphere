"""
RLS / least-privilege checks for the runtime role, against a real PostgreSQL with
Prisma migrations + prisma/rls_neon.sql applied. Skipped unless TEST_VECTOR_* URLs are set.
"""

import os
import re
from pathlib import Path

import asyncpg
import pytest
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.main import app
from app.rag.vector_store import asyncpg_dsn, vector_store

APP_URL = os.getenv("TEST_VECTOR_DATABASE_URL", "")
OWNER_URL = os.getenv("TEST_VECTOR_OWNER_URL", "")
needs_db = pytest.mark.skipif(not (APP_URL and OWNER_URL), reason="TEST_VECTOR_* URLs not set")
AUTH = {"X-Service-Token": settings.service_auth_token}
PRISMA_DIR = Path(__file__).resolve().parents[2] / "core-api" / "prisma"
TENANT_TABLES = [
    "agents", "agent_versions", "prompts", "prompt_versions", "tool_registry", "tool_permissions",
    "encrypted_secrets", "knowledge_sources", "documents", "document_chunks", "ingestion_jobs",
    "workflow_definitions", "workflow_versions", "workflow_steps", "executions", "execution_steps",
    "execution_events", "approval_requests", "approval_events", "provider_configurations",
    "token_usage", "usage_quotas", "subscriptions", "billing_records", "api_keys",
    "release_records", "document_vectors",
]
INSERT_VEC = (
    "INSERT INTO document_vectors (id, organization_id, knowledge_source_id, document_id,"
    " chunk_index, filename, content, embedding)"
    " VALUES ($1, $2, 'k', 'd', 0, 'f', 'c', array_fill(0.1::real, ARRAY[384])::vector)"
)


@pytest.mark.skipif(not PRISMA_DIR.exists(), reason="core-api sources not present (e.g. gateway image)")
def test_sql_sources_have_no_bypass_or_hardcoded_role_password():
    for path in [*PRISMA_DIR.glob("*.sql"), *PRISMA_DIR.glob("migrations/*/migration.sql")]:
        sql = re.sub(r"--[^\n]*", "", path.read_text())  # ignore comments
        assert "bypass_rls" not in sql, path
        assert not re.search(r"CREATE\s+ROLE[^;]*PASSWORD", sql, re.I), path
        assert not re.search(r"ON\s+ALL\s+TABLES[^;]*TO\s+agentsphere_app", sql, re.I), path
        assert not re.search(r"DEFAULT\s+PRIVILEGES[^;]*GRANT", sql, re.I), path


async def app_conn():
    return await asyncpg.connect(asyncpg_dsn(APP_URL), statement_cache_size=0)


async def seed(org_a, org_b):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        for org, doc in ((org_a, "doc-a"), (org_b, "doc-b")):
            r = await c.post(
                "/v1/documents/ingest",
                headers=AUTH,
                json={
                    "tenant_id": org, "knowledge_source_id": "ks", "document_id": doc,
                    "filename": f"{doc}.txt", "mime_type": "text/plain", "raw_text": f"data of {doc}",
                },
            )
            assert r.status_code == 200, r.text


@needs_db
@pytest.mark.anyio
async def test_runtime_role_attributes_and_catalog():
    conn = await app_conn()
    try:
        role = await conn.fetchrow(
            "SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user"
        )
        assert await conn.fetchval("SELECT current_user") == "agentsphere_app"
        assert not any(role.values())
        assert await conn.fetchval(
            "SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace"
            " AND relowner = current_user::regrole"
        ) == 0
        forced = await conn.fetch(
            "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace"
            " AND relrowsecurity AND relforcerowsecurity"
        )
        assert set(TENANT_TABLES) <= {r[0] for r in forced}
        # No policy anywhere contains a bypass escape hatch; tenant policies are strict.
        assert await conn.fetchval(
            "SELECT count(*) FROM pg_policies WHERE coalesce(qual,'') ILIKE '%bypass%'"
            " OR coalesce(with_check,'') ILIKE '%bypass%'"
        ) == 0
        quals = await conn.fetch(
            "SELECT tablename, qual, with_check FROM pg_policies"
            " WHERE policyname = 'tenant_isolation_policy' AND 'agentsphere_app' = ANY(roles)"
        )
        assert {q["tablename"] for q in quals} == set(TENANT_TABLES)
        for q in quals:
            for expr in (q["qual"], q["with_check"]):
                assert "app.current_tenant_id" in expr and "organization_id" in expr
        # No default privileges that would hand future tables to the runtime role.
        assert await conn.fetchval(
            "SELECT count(*) FROM pg_default_acl WHERE array_to_string(defaclacl, ',') LIKE '%agentsphere_app%'"
        ) == 0
    finally:
        await conn.close()


@needs_db
@pytest.mark.anyio
async def test_no_access_to_prisma_migrations_and_cannot_disable_rls():
    conn = await app_conn()
    try:
        if await conn.fetchval("SELECT to_regclass('public._prisma_migrations')") is not None:
            for stmt in (
                "SELECT count(*) FROM _prisma_migrations",
                "DELETE FROM _prisma_migrations",
                "UPDATE _prisma_migrations SET id = id",
            ):
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    await conn.execute(stmt)
        for stmt in (
            "ALTER TABLE document_vectors DISABLE ROW LEVEL SECURITY",
            "ALTER TABLE document_vectors NO FORCE ROW LEVEL SECURITY",
            "DROP POLICY tenant_isolation_policy ON document_vectors",
            "SET row_security = off; SELECT count(*) FROM document_vectors",
        ):
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await conn.execute(stmt)
        # Append-only audit log and no DELETE on global tables.
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await conn.execute("UPDATE audit_logs SET action = action")
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await conn.execute("DELETE FROM users WHERE false")
    finally:
        await conn.close()


@needs_db
@pytest.mark.anyio
async def test_tenant_isolation_read_insert_update_delete(orgs):
    a, b = orgs
    await seed(a, b)
    conn = await app_conn()
    try:
        # No tenant context: zero rows in every tenant table.
        for t in TENANT_TABLES:
            assert await conn.fetchval(f'SELECT count(*) FROM "{t}"') == 0, t

        async with conn.transaction():
            await conn.execute("SELECT set_config('app.current_tenant_id', $1, true)", a)
            # Read: only A, even when explicitly asking for B.
            assert {r[0] for r in await conn.fetch("SELECT organization_id::text FROM document_vectors")} == {a}
            assert await conn.fetchval(
                "SELECT count(*) FROM document_vectors WHERE organization_id = $1", b
            ) == 0
            # Update / delete of B's rows touch nothing.
            assert await conn.execute(
                "UPDATE document_vectors SET content = 'pwned' WHERE organization_id = $1", b
            ) == "UPDATE 0"
            assert await conn.execute("DELETE FROM document_vectors WHERE organization_id = $1", b) == "DELETE 0"

        for stmt, args in (
            (INSERT_VEC, ("x-insert", b)),  # insert as B while A is the tenant
            ("UPDATE document_vectors SET organization_id = $1", (b,)),  # move A's rows to B
        ):
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                async with conn.transaction():
                    await conn.execute("SELECT set_config('app.current_tenant_id', $1, true)", a)
                    await conn.execute(stmt, *args)
    finally:
        await conn.close()

    owner = await asyncpg.connect(asyncpg_dsn(OWNER_URL))
    try:
        rows = await owner.fetch(
            "SELECT organization_id::text AS org, content FROM document_vectors"
            " WHERE organization_id = ANY($1::uuid[])", [a, b]
        )
        assert {r["org"] for r in rows} == {a, b}
        assert all(r["content"] != "pwned" for r in rows)
        assert sum(r["org"] == b for r in rows) == 1  # B's row intact, nothing inserted as B
    finally:
        await owner.close()


@needs_db
@pytest.mark.anyio
async def test_tenant_context_does_not_leak_between_pooled_transactions(orgs, monkeypatch):
    a, b = orgs
    monkeypatch.setattr(settings, "vector_db_pool_size", 1)  # force reuse of one pooled connection
    vector_store._pool = None
    await seed(a, b)
    hits, _ = await vector_store.search(tenant_id=a, query_vector=[0.05] * 384, limit=10)
    assert {h["payload"]["document_id"] for h in hits} == {"doc-a"}

    pool = await vector_store._get_pool()
    async with pool.acquire() as conn:
        assert (await conn.fetchval("SELECT current_setting('app.current_tenant_id', true)")) in ("", None)
        assert await conn.fetchval("SELECT count(*) FROM document_vectors") == 0

    hits, _ = await vector_store.search(tenant_id=b, query_vector=[0.05] * 384, limit=10)
    assert {h["payload"]["document_id"] for h in hits} == {"doc-b"}
