import base64
import importlib.util
import json
import logging
import time
import uuid
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from app.auth import verify_service_token
from app.config import settings
from app.documents.chunker import chunk_text
from app.documents.embeddings import embedding_service
from app.documents.extractor import extract_text, normalize_text
from app.documents.validator import DocumentValidationError, validate_document
from app.providers.base import ProviderError
from app.providers.router import provider_router
from app.rag.retriever import retrieve_knowledge
from app.rag.vector_store import vector_store
from app.schemas import (
    GenerateRequest,
    GenerateResponse,
    IngestDocumentRequest,
    IngestDocumentResponse,
    RetrievalSearchRequest,
    RetrievalSearchResponse,
)

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("agentsphere.inference-gateway")

app = FastAPI(
    title="AgentSphere Inference & RAG Gateway",
    version="1.0.0",
    description="AI Model Provider Abstraction, Document Processing Pipeline, and Tenant-Scoped RAG Service.",
)


@app.on_event("shutdown")
async def close_vector_store() -> None:
    await vector_store.close()


@app.middleware("http")
async def correlation_logging_middleware(request: Request, call_next):
    corr_id = request.headers.get("x-correlation-id") or str(uuid.uuid4())
    start = time.perf_counter()
    response = await call_next(request)
    duration_ms = int((time.perf_counter() - start) * 1000)
    response.headers["x-correlation-id"] = corr_id
    logger.info(
        json.dumps(
            {
                "service": "inference-gateway",
                "correlation_id": corr_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": duration_ms,
            }
        )
    )
    return response


@app.exception_handler(ProviderError)
async def provider_error_handler(_request: Request, exc: ProviderError):
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "success": False,
            "error": {
                "code": exc.code,
                "message": exc.message,
                "retryable": exc.retryable,
            },
        },
    )


@app.exception_handler(DocumentValidationError)
async def doc_validation_error_handler(_request: Request, exc: DocumentValidationError):
    return JSONResponse(
        status_code=400,
        content={
            "success": False,
            "error": {"code": exc.code, "message": exc.message},
        },
    )


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "service": "inference-gateway",
        "offline_demo_mode": settings.offline_demo_mode,
    }


@app.get("/ready")
async def ready():
    providers = await provider_router.health_all()
    vector_db = await vector_store.ping()
    healthy = any(p.status == "healthy" for p in providers) and vector_db != "unavailable"
    return {
        "status": "ready" if healthy else "degraded",
        "providers": [p.model_dump() for p in providers],
        "vector_store": vector_db,
    }


@app.get("/v1/providers/health", dependencies=[Depends(verify_service_token)])
async def providers_health():
    providers = await provider_router.health_all()
    return {"success": True, "data": [p.model_dump() for p in providers]}


@app.post(
    "/v1/generate",
    response_model=GenerateResponse,
    dependencies=[Depends(verify_service_token)],
)
async def generate(req: GenerateRequest, request: Request):
    request_id = req.request_id or request.headers.get("x-correlation-id") or str(uuid.uuid4())
    return await provider_router.generate(req, request_id)


@app.post("/v1/generate/stream", dependencies=[Depends(verify_service_token)])
async def generate_stream(req: GenerateRequest, request: Request):
    request_id = req.request_id or request.headers.get("x-correlation-id") or str(uuid.uuid4())

    async def event_stream():
        async for chunk in provider_router.stream(req, request_id):
            yield f"data: {json.dumps({'request_id': request_id, 'delta': chunk})}\n\n"
        yield f"data: {json.dumps({'request_id': request_id, 'done': True})}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@app.post(
    "/v1/documents/ingest",
    response_model=IngestDocumentResponse,
    dependencies=[Depends(verify_service_token)],
)
async def ingest_document(req: IngestDocumentRequest):
    if req.content_base64:
        try:
            content_bytes = base64.b64decode(req.content_base64)
        except Exception as exc:
            raise DocumentValidationError("Invalid base64 document payload.", "INVALID_BASE64") from exc
    elif req.raw_text is not None:
        content_bytes = req.raw_text.encode("utf-8")
    else:
        raise DocumentValidationError("Either content_base64 or raw_text is required.", "MISSING_CONTENT")

    content_hash = validate_document(req.filename, req.mime_type, content_bytes)
    extracted = (
        normalize_text(req.raw_text)
        if req.raw_text is not None and not req.content_base64
        else extract_text(req.filename, content_bytes)
    )
    if not extracted:
        raise DocumentValidationError("No extractable text found in document.", "EMPTY_TEXT")

    chunks = chunk_text(
        extracted,
        tenant_id=req.tenant_id,
        knowledge_source_id=req.knowledge_source_id,
        document_id=req.document_id,
        filename=req.filename,
        content_hash=content_hash,
        chunk_size=req.chunk_size,
        chunk_overlap=req.chunk_overlap,
        extra_metadata=req.metadata,
    )

    embeddings = embedding_service.embed_batch([c.content for c in chunks])
    points = [
        {
            "id": c.chunk_id,
            "vector": vec,
            "payload": {
                "tenant_id": req.tenant_id,
                "knowledge_source_id": req.knowledge_source_id,
                "document_id": req.document_id,
                "filename": req.filename,
                "chunk_index": c.chunk_index,
                "content": c.content,
                "metadata": c.metadata,
            },
        }
        for c, vec in zip(chunks, embeddings)
    ]
    backend = await vector_store.upsert_chunks(req.tenant_id, points)

    return IngestDocumentResponse(
        document_id=req.document_id,
        tenant_id=req.tenant_id,
        content_hash=content_hash,
        extracted_chars=len(extracted),
        chunk_count=len(chunks),
        chunks=chunks,
        vector_backend=backend,
        status="INDEXED",
    )


if importlib.util.find_spec("multipart") or importlib.util.find_spec("python_multipart"):
    @app.post(
        "/v1/documents/upload",
        response_model=IngestDocumentResponse,
        dependencies=[Depends(verify_service_token)],
    )
    async def upload_document_multipart(
        tenant_id: str = Form(...),
        knowledge_source_id: str = Form(...),
        document_id: str = Form(...),
        chunk_size: int = Form(500),
        chunk_overlap: int = Form(80),
        file: UploadFile = File(...),
    ):
        content_bytes = await file.read()
        req = IngestDocumentRequest(
            tenant_id=tenant_id,
            knowledge_source_id=knowledge_source_id,
            document_id=document_id,
            filename=file.filename or "upload.txt",
            mime_type=file.content_type or "text/plain",
            content_base64=base64.b64encode(content_bytes).decode("ascii"),
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
        )
        return await ingest_document(req)


@app.delete(
    "/v1/documents/{document_id}",
    dependencies=[Depends(verify_service_token)],
)
async def delete_document_vectors(document_id: str, tenant_id: str):
    if not tenant_id:
        raise HTTPException(status_code=400, detail="tenant_id query parameter is required.")
    deleted = await vector_store.delete_document_vectors(tenant_id, document_id)
    return {"success": True, "deleted_vectors": deleted, "document_id": document_id}


@app.post(
    "/v1/retrieval/search",
    response_model=RetrievalSearchResponse,
    dependencies=[Depends(verify_service_token)],
)
async def retrieval_search(req: RetrievalSearchRequest):
    return await retrieve_knowledge(req)
