import uuid
from typing import Any
from app.schemas import ChunkRecord


def chunk_text(
    text: str,
    *,
    tenant_id: str,
    knowledge_source_id: str,
    document_id: str,
    filename: str,
    content_hash: str,
    chunk_size: int = 500,
    chunk_overlap: int = 80,
    extra_metadata: dict[str, Any] | None = None,
) -> list[ChunkRecord]:
    """Splits normalized document text into overlapping chunks while preserving metadata."""
    if not text.strip():
        return []

    overlap = min(chunk_overlap, max(0, chunk_size // 2))
    step = max(1, chunk_size - overlap)
    chunks: list[ChunkRecord] = []
    idx = 0
    pos = 0
    text_len = len(text)

    while pos < text_len:
        end = min(pos + chunk_size, text_len)
        # Prefer breaking at a sentence or whitespace boundary when not at end
        if end < text_len:
            boundary = text.rfind("\n", pos + step // 2, end)
            if boundary == -1:
                boundary = text.rfind(". ", pos + step // 2, end)
            if boundary == -1:
                boundary = text.rfind(" ", pos + step // 2, end)
            if boundary != -1 and boundary > pos:
                end = boundary + 1

        chunk_content = text[pos:end].strip()
        if chunk_content:
            chunk_uuid = str(
                uuid.uuid5(
                    uuid.NAMESPACE_URL,
                    f"{tenant_id}:{document_id}:{idx}:{content_hash[:12]}",
                )
            )
            token_est = max(1, len(chunk_content.split()) * 4 // 3)
            meta = {
                **(extra_metadata or {}),
                "tenant_id": tenant_id,
                "knowledge_source_id": knowledge_source_id,
                "document_id": document_id,
                "filename": filename,
                "chunk_index": idx,
                "char_start": pos,
                "char_end": end,
                "content_hash": content_hash,
            }
            chunks.append(
                ChunkRecord(
                    chunk_id=chunk_uuid,
                    chunk_index=idx,
                    content=chunk_content,
                    token_estimate=token_est,
                    metadata=meta,
                )
            )
            idx += 1

        if end >= text_len:
            break
        pos = max(pos + 1, end - overlap)

    return chunks
