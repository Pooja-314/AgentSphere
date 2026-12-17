"""
pgvector integration tests against a real PostgreSQL with migrations applied.

Run with:
  TEST_VECTOR_DATABASE_URL=postgresql://agentsphere_app:...@host/db   (runtime role, RLS enforced)
  TEST_VECTOR_OWNER_URL=postgresql://<owner>:...@host/db               (creates/deletes test orgs only)
Skipped when either is unset.
"""

import os

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.documents.embeddings import embedding_service
from app.main import app
from app.rag.vector_store import cosine_similarity


APP_URL = os.getenv("TEST_VECTOR_DATABASE_URL", "")
OWNER_URL = os.getenv("TEST_VECTOR_OWNER_URL", "")
pytestmark = [
    pytest.mark.anyio,
    pytest.mark.skipif(not (APP_URL and OWNER_URL), reason="TEST_VECTOR_* URLs not set"),
]
AUTH = {"X-Service-Token": settings.service_auth_token}


async def ingest(client, tenant, doc, text, ks="ks-1", chunk_size=500):
    r = await client.post(
        "/v1/documents/ingest",
        headers=AUTH,
        json={
            "tenant_id": tenant,
            "knowledge_source_id": ks,
            "document_id": doc,
            "filename": f"{doc}.txt",
            "mime_type": "text/plain",
            "raw_text": text,
            "chunk_size": chunk_size,
            "chunk_overlap": 0,
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["vector_backend"] == "pgvector"
    return r.json()


async def search(client, tenant, query, **extra):
    r = await client.post(
        "/v1/retrieval/search", headers=AUTH, json={"tenant_id": tenant, "query": query, **extra}
    )
    assert r.status_code == 200, r.text
    return r.json()


async def test_cross_tenant_isolation_and_citations(orgs):
    a, b = orgs
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        await ingest(c, a, "doc-a", "Acme refund policy: refunds are processed within 14 days.")
        await ingest(c, b, "doc-b-secret", "Globex confidential refund policy: secret project ZETA.")

        res_a = await search(c, a, "refund policy secret project")
        assert res_a["trace"]["vector_backend"] == "pgvector"
        assert res_a["results"] and all(r["document_id"] == "doc-a" for r in res_a["results"])
        assert "ZETA" not in res_a["context_text"]
        assert res_a["citations"][0]["filename"] == "doc-a.txt"

        res_b = await search(c, b, "secret project")
        assert {r["document_id"] for r in res_b["results"]} == {"doc-b-secret"}


async def test_similarity_ranking_matches_cosine(orgs):
    a, _ = orgs
    texts = {
        "doc-db": "PostgreSQL row level security isolates tenants in the database.",
        "doc-cook": "Bake the bread at 220 degrees until the crust is golden.",
        "doc-net": "Configure the nginx reverse proxy and TLS certificates.",
    }
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        for doc, text in texts.items():
            await ingest(c, a, doc, text)
        query = "row level security for database tenants"
        res = await search(c, a, query, hybrid=False, top_k=3)

    results = res["results"]
    assert [r["document_id"] for r in results][0] == "doc-db"
    scores = [r["vector_score"] for r in results]
    assert scores == sorted(scores, reverse=True)
    q = embedding_service.embed(query)
    for r in results:
        expected = max(0.0, cosine_similarity(q, embedding_service.embed(r["content"])))
        assert r["vector_score"] == pytest.approx(expected, abs=1e-4)


async def test_reingest_replaces_and_delete_removes(orgs):
    a, _ = orgs
    long_text = " ".join(f"sentence {i} about onboarding." for i in range(80))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        first = await ingest(c, a, "doc-x", long_text, chunk_size=200)
        assert first["chunk_count"] > 1
        await ingest(c, a, "doc-x", "short onboarding note", chunk_size=200)
        await ingest(c, a, "doc-y", "unrelated onboarding guide")

        res = await search(c, a, "onboarding", top_k=20)
        assert sum(r["document_id"] == "doc-x" for r in res["results"]) == 1

        d = await c.delete("/v1/documents/doc-x", headers=AUTH, params={"tenant_id": a})
        assert d.status_code == 200 and d.json()["deleted_vectors"] == 1
        res = await search(c, a, "onboarding", top_k=20)
        assert {r["document_id"] for r in res["results"]} == {"doc-y"}


async def test_knowledge_source_filter(orgs):
    a, _ = orgs
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        await ingest(c, a, "doc-1", "billing invoices and payments", ks="ks-billing")
        await ingest(c, a, "doc-2", "billing escalation runbook", ks="ks-support")
        res = await search(c, a, "billing", knowledge_source_ids=["ks-support"])
    assert {r["knowledge_source_id"] for r in res["results"]} == {"ks-support"}


async def test_invalid_tenant_rejected(orgs):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        r = await c.post("/v1/retrieval/search", headers=AUTH, json={"tenant_id": "tenant-a", "query": "x"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "INVALID_TENANT_ID"
