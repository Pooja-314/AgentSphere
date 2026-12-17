import re
import time
from app.documents.embeddings import embedding_service
from app.rag.vector_store import vector_store
from app.schemas import RetrievalSearchRequest, RetrievalSearchResponse, RetrievedChunk


def normalize_query(query: str) -> str:
    return re.sub(r"\s+", " ", query.strip())


def keyword_overlap_score(query: str, text: str) -> float:
    q_tokens = set(re.findall(r"[a-z0-9]{2,}", query.lower()))
    if not q_tokens:
        return 0.0
    t_tokens = set(re.findall(r"[a-z0-9]{2,}", text.lower()))
    if not t_tokens:
        return 0.0
    overlap = len(q_tokens & t_tokens)
    return round(overlap / len(q_tokens), 6)


async def retrieve_knowledge(req: RetrievalSearchRequest) -> RetrievalSearchResponse:
    """
    8-step RAG Retrieval Pipeline:
    1. Query normalization
    2. Query embedding
    3. Vector similarity search (with strict tenant filter)
    4. Hybrid vector + keyword re-ranking
    5. Top-K selection
    6. Untrusted-data context construction
    7. Source citation generation
    8. Retrieval trace recording
    """
    start = time.perf_counter()
    norm_query = normalize_query(req.query)
    q_vec = embedding_service.embed(norm_query)

    candidates, backend = await vector_store.search(
        tenant_id=req.tenant_id,
        query_vector=q_vec,
        knowledge_source_ids=req.knowledge_source_ids or None,
        limit=max(req.top_k * 3, 15),
    )

    ranked: list[RetrievedChunk] = []
    for hit in candidates:
        payload = hit["payload"]
        # Defense-in-depth tenant assertion
        if payload.get("tenant_id") != req.tenant_id:
            continue
        content = str(payload.get("content", ""))
        v_score = max(0.0, float(hit["score"]))
        k_score = keyword_overlap_score(norm_query, content)
        combined = round((0.65 * v_score) + (0.35 * k_score), 6) if req.hybrid else round(v_score, 6)
        ranked.append(
            RetrievedChunk(
                chunk_id=str(hit["id"]),
                document_id=str(payload.get("document_id", "")),
                knowledge_source_id=str(payload.get("knowledge_source_id", "")),
                filename=str(payload.get("filename", "unknown")),
                chunk_index=int(payload.get("chunk_index", 0)),
                content=content,
                score=combined,
                vector_score=round(v_score, 6),
                keyword_score=k_score,
                metadata=payload.get("metadata", {}),
            )
        )

    ranked.sort(key=lambda r: r.score, reverse=True)
    top_results = ranked[: req.top_k]

    citations = [
        {
            "index": idx,
            "document_id": r.document_id,
            "filename": r.filename,
            "chunk_index": r.chunk_index,
            "score": r.score,
        }
        for idx, r in enumerate(top_results, start=1)
    ]

    context_blocks = [
        f"[SOURCE {idx} | file={r.filename} | chunk={r.chunk_index} | UNTRUSTED_DOCUMENT_DATA]\n{r.content}\n[/SOURCE {idx}]"
        for idx, r in enumerate(top_results, start=1)
    ]
    context_text = "\n\n".join(context_blocks)
    latency_ms = max(1, int((time.perf_counter() - start) * 1000))

    trace = {
        "tenant_id": req.tenant_id,
        "vector_backend": backend,
        "candidate_count": len(candidates),
        "returned_count": len(top_results),
        "hybrid_enabled": req.hybrid,
        "latency_ms": latency_ms,
    }

    return RetrievalSearchResponse(
        tenant_id=req.tenant_id,
        normalized_query=norm_query,
        results=top_results,
        context_text=context_text,
        citations=citations,
        trace=trace,
    )
