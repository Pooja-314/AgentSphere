import pytest
from httpx import ASGITransport, AsyncClient
from app.config import settings
from app.main import app

AUTH_HEADERS = {"X-Service-Token": settings.service_auth_token}


@pytest.mark.anyio
async def test_cross_tenant_vector_retrieval_isolation():
    """Tenant A must NEVER retrieve Tenant B's confidential documents."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Ingest Tenant A doc
        r_a = await client.post(
            "/v1/documents/ingest",
            headers=AUTH_HEADERS,
            json={
                "tenant_id": "tenant-a",
                "knowledge_source_id": "ks-a",
                "document_id": "doc-a-1",
                "filename": "acme_refunds.md",
                "mime_type": "text/markdown",
                "raw_text": "Acme refund policy: refunds over $250 require Organization Owner approval.",
            },
        )
        assert r_a.status_code == 200

        # Ingest Tenant B secret doc
        r_b = await client.post(
            "/v1/documents/ingest",
            headers=AUTH_HEADERS,
            json={
                "tenant_id": "tenant-b",
                "knowledge_source_id": "ks-b",
                "document_id": "doc-b-secret",
                "filename": "globex_helios.md",
                "mime_type": "text/markdown",
                "raw_text": "PROJECT HELIOS-9942-GLOBEX secret budget $4.2M confidential to Globex.",
            },
        )
        assert r_b.status_code == 200

        # Tenant A searches for Tenant B's secret codename
        search_a = await client.post(
            "/v1/retrieval/search",
            headers=AUTH_HEADERS,
            json={
                "tenant_id": "tenant-a",
                "query": "HELIOS-9942-GLOBEX secret budget",
                "top_k": 5,
            },
        )
        assert search_a.status_code == 200
        results_a = search_a.json()["results"]
        for item in results_a:
            assert item["document_id"] != "doc-b-secret"
            assert "HELIOS-9942-GLOBEX" not in item["content"]

        # Tenant B searches for its own secret and finds it with citation
        search_b = await client.post(
            "/v1/retrieval/search",
            headers=AUTH_HEADERS,
            json={
                "tenant_id": "tenant-b",
                "query": "HELIOS-9942-GLOBEX budget",
                "top_k": 3,
            },
        )
        assert search_b.status_code == 200
        body_b = search_b.json()
        assert len(body_b["results"]) >= 1
        assert body_b["results"][0]["document_id"] == "doc-b-secret"
        assert body_b["citations"][0]["filename"] == "globex_helios.md"

        # Delete Tenant B document vectors and verify removal
        del_b = await client.delete(
            "/v1/documents/doc-b-secret",
            headers=AUTH_HEADERS,
            params={"tenant_id": "tenant-b"},
        )
        assert del_b.status_code == 200
        assert del_b.json()["deleted_vectors"] >= 1


@pytest.mark.anyio
async def test_require_pgvector_fails_clearly_without_silent_memory_fallback(monkeypatch):
    """In cloud production mode (REQUIRE_PGVECTOR=true), missing DATABASE_URL must return 503."""
    monkeypatch.setattr(settings, "require_pgvector", True)
    monkeypatch.setattr(settings, "database_url", "")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/v1/retrieval/search",
            headers=AUTH_HEADERS,
            json={"tenant_id": "tenant-a", "query": "test cloud pgvector enforcement", "top_k": 3},
        )
        assert res.status_code == 503
        assert res.json()["error"]["code"] == "VECTOR_STORE_UNAVAILABLE"
