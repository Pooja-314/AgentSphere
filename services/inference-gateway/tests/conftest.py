"""Shared fixtures for PostgreSQL integration tests (skipped unless TEST_VECTOR_* URLs are set)."""

import os
import uuid

import asyncpg
import pytest

from app.config import settings
from app.rag.vector_store import asyncpg_dsn, vector_store

APP_URL = os.getenv("TEST_VECTOR_DATABASE_URL", "")  # runtime role agentsphere_app
OWNER_URL = os.getenv("TEST_VECTOR_OWNER_URL", "")  # migration/owner role; creates test orgs only


@pytest.fixture
async def orgs(monkeypatch):
    monkeypatch.setattr(settings, "database_url", APP_URL)
    vector_store._pool = None  # each anyio test has its own event loop; asyncpg pools are loop-bound
    org_a, org_b = str(uuid.uuid4()), str(uuid.uuid4())
    owner = await asyncpg.connect(asyncpg_dsn(OWNER_URL))
    for org in (org_a, org_b):
        await owner.execute(
            "INSERT INTO organizations (id, name, slug, updated_at) VALUES ($1, $2, $2, now())",
            org,
            f"pgvector-test-{org}",
        )
    try:
        yield org_a, org_b
    finally:
        await vector_store.close()
        # FK ON DELETE CASCADE removes the test vectors too.
        await owner.execute("DELETE FROM organizations WHERE id = ANY($1::uuid[])", [org_a, org_b])
        assert await owner.fetchval(
            "SELECT count(*) FROM document_vectors WHERE organization_id = ANY($1::uuid[])", [org_a, org_b]
        ) == 0
        await owner.close()
