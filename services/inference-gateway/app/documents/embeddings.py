import hashlib
import math
import re
from app.config import settings
from app.providers.base import ProviderError

# Must equal the column type vector(384) in document_vectors (Prisma migration
# 20261217000000_pgvector_document_vectors). Changing model/dimension requires a new migration
# altering the column and re-embedding every document; mixed dimensions cannot be stored.
EMBEDDING_DIM = 384


def validate_embedding(vec: list[float]) -> list[float]:
    """Rejects vectors that would be incompatible with vector(EMBEDDING_DIM). Never echoes values."""
    if len(vec) != EMBEDDING_DIM:
        raise ProviderError(
            f"Embedding has {len(vec)} dimensions; expected {EMBEDDING_DIM}.",
            code="EMBEDDING_DIMENSION_MISMATCH",
            retryable=False,
            status_code=500,
        )
    if not all(math.isfinite(x) for x in vec):
        raise ProviderError(
            "Embedding contains non-finite values.",
            code="EMBEDDING_INVALID",
            retryable=False,
            status_code=500,
        )
    return vec


class EmbeddingService:
    """
    Embedding interface supporting local SentenceTransformers when configured,
    and a zero-cost deterministic 384-dim feature-hashing embedder for offline mode.
    """

    def __init__(self) -> None:
        self._st_model = None
        if settings.embedding_provider == "sentence-transformers":
            try:
                from sentence_transformers import SentenceTransformer  # type: ignore

                self._st_model = SentenceTransformer(settings.embedding_model)
            except Exception as exc:
                # A silent fallback would mix deterministic vectors with model vectors in one index.
                raise RuntimeError(
                    f"EMBEDDING_PROVIDER=sentence-transformers but model "
                    f"'{settings.embedding_model}' could not be loaded ({type(exc).__name__})."
                ) from exc
            dim = self._st_model.get_sentence_embedding_dimension()
            if dim != EMBEDDING_DIM:
                raise RuntimeError(
                    f"Embedding model '{settings.embedding_model}' produces {dim}-dim vectors; "
                    f"document_vectors requires {EMBEDDING_DIM}. See EMBEDDING_DIM in embeddings.py."
                )

    def embed(self, text: str) -> list[float]:
        if self._st_model is not None:
            vec = self._st_model.encode(text, normalize_embeddings=True)
            return validate_embedding([float(x) for x in vec.tolist()])
        return validate_embedding(self._deterministic_embed(text))

    def embed_batch(self, texts: list[str]) -> list[list[float]]:
        if self._st_model is not None:
            vecs = self._st_model.encode(texts, normalize_embeddings=True)
            out = [validate_embedding([float(x) for x in v.tolist()]) for v in vecs]
        else:
            out = [validate_embedding(self._deterministic_embed(t)) for t in texts]
        if len(out) != len(texts):
            raise ProviderError(
                f"Embedding batch returned {len(out)} vectors for {len(texts)} inputs.",
                code="EMBEDDING_INVALID",
                retryable=False,
                status_code=500,
            )
        return out

    @staticmethod
    def _deterministic_embed(text: str) -> list[float]:
        vec = [0.0] * EMBEDDING_DIM
        tokens = re.findall(r"[a-z0-9]{2,}", text.lower())
        if not tokens:
            return vec

        # Add unigrams, bigrams, and character trigrams for strong lexical + semantic similarity
        features: list[str] = list(tokens)
        for i in range(len(tokens) - 1):
            features.append(f"{tokens[i]}_{tokens[i + 1]}")
        for tok in tokens:
            if len(tok) >= 4:
                for j in range(len(tok) - 2):
                    features.append(f"#{tok[j:j + 3]}")

        for feat in features:
            digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
            idx = int.from_bytes(digest[:4], "big") % EMBEDDING_DIM
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[idx] += sign

        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0:
            vec = [round(v / norm, 6) for v in vec]
        return vec


embedding_service = EmbeddingService()
