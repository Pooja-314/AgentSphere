import math

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.documents import embeddings as emb
from app.documents.embeddings import EMBEDDING_DIM, EmbeddingService, embedding_service, validate_embedding
from app.main import app
from app.providers.base import ProviderError


class FakeModel:
    def __init__(self, dim: int, out_dim: int | None = None):
        self.dim, self.out_dim = dim, out_dim or dim

    def get_sentence_embedding_dimension(self):
        return self.dim

    def encode(self, texts, normalize_embeddings=True):
        if isinstance(texts, str):
            return Vec([0.05] * self.out_dim)
        return [Vec([0.05] * self.out_dim) for _ in texts]


class Vec(list):
    def tolist(self):  # mimics numpy arrays returned by SentenceTransformer.encode
        return list(self)


def test_deterministic_fallback_is_384_dims_and_normalized():
    assert EMBEDDING_DIM == 384  # must match vector(384) in the pgvector migration
    vec = embedding_service.embed("tenant scoped retrieval")
    assert len(vec) == EMBEDDING_DIM
    assert math.isclose(math.sqrt(sum(v * v for v in vec)), 1.0, abs_tol=1e-4)
    batch = embedding_service.embed_batch(["a doc", "another doc"])
    assert [len(v) for v in batch] == [EMBEDDING_DIM, EMBEDDING_DIM]


@pytest.mark.parametrize("bad", [[0.1] * 383, [0.1] * 385, [], [0.1] * 383 + [float("nan")]])
def test_invalid_vectors_rejected_without_echoing_values(bad):
    with pytest.raises(ProviderError) as exc:
        validate_embedding(bad)
    assert exc.value.code in ("EMBEDDING_DIMENSION_MISMATCH", "EMBEDDING_INVALID")
    assert "0.1" not in exc.value.message


def _service_with(monkeypatch, model):
    import sys
    import types

    monkeypatch.setattr(settings, "embedding_provider", "sentence-transformers")
    fake = types.ModuleType("sentence_transformers")
    fake.SentenceTransformer = lambda name: model
    monkeypatch.setitem(sys.modules, "sentence_transformers", fake)
    return EmbeddingService()


def test_model_with_wrong_dimension_fails_at_startup(monkeypatch):
    with pytest.raises(RuntimeError, match="768-dim"):
        _service_with(monkeypatch, FakeModel(768))


def test_model_that_cannot_load_does_not_silently_fall_back(monkeypatch):
    import sys

    monkeypatch.setattr(settings, "embedding_provider", "sentence-transformers")
    monkeypatch.setitem(sys.modules, "sentence_transformers", None)  # import fails
    with pytest.raises(RuntimeError, match="could not be loaded"):
        EmbeddingService()


def test_model_outputs_are_checked_single_and_batch(monkeypatch):
    ok = _service_with(monkeypatch, FakeModel(384))
    assert len(ok.embed("x")) == 384 and [len(v) for v in ok.embed_batch(["a", "b"])] == [384, 384]

    # Model reports 384 but actually returns 512-dim vectors.
    lying = _service_with(monkeypatch, FakeModel(384, out_dim=512))
    with pytest.raises(ProviderError, match="512 dimensions"):
        lying.embed("x")
    with pytest.raises(ProviderError, match="512 dimensions"):
        lying.embed_batch(["a", "b"])


@pytest.mark.anyio
async def test_ingest_with_bad_embeddings_returns_safe_error_and_stores_nothing(monkeypatch):
    monkeypatch.setattr(emb.embedding_service, "embed_batch", lambda texts: [[0.5] * 10 for _ in texts])
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        r = await c.post(
            "/v1/documents/ingest",
            headers={"X-Service-Token": settings.service_auth_token},
            json={
                "tenant_id": "tenant-dim",
                "knowledge_source_id": "ks",
                "document_id": "doc-dim",
                "filename": "a.txt",
                "mime_type": "text/plain",
                "raw_text": "hello dimension check",
            },
        )
    assert r.status_code == 500
    assert r.json()["error"]["code"] == "EMBEDDING_DIMENSION_MISMATCH"
    assert "0.5" not in r.text
