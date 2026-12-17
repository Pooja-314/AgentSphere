import hashlib
import math
import re
from app.config import settings

EMBEDDING_DIM = 384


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
            except Exception:
                self._st_model = None

    def embed(self, text: str) -> list[float]:
        if self._st_model is not None:
            vec = self._st_model.encode(text, normalize_embeddings=True)
            return [float(x) for x in vec.tolist()]
        return self._deterministic_embed(text)

    def embed_batch(self, texts: list[str]) -> list[list[float]]:
        if self._st_model is not None:
            vecs = self._st_model.encode(texts, normalize_embeddings=True)
            return [[float(x) for x in v.tolist()] for v in vecs]
        return [self._deterministic_embed(t) for t in texts]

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
