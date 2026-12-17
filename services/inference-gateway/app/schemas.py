from typing import Any, Literal
from pydantic import BaseModel, Field


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant", "tool"]
    content: str = Field(..., max_length=100_000)


class ToolSpec(BaseModel):
    name: str
    description: str
    input_schema: dict[str, Any] = Field(default_factory=dict)


class UsageMetrics(BaseModel):
    input_tokens: int
    output_tokens: int
    total_tokens: int
    estimated_cost_usd: float
    is_estimated: bool = False


class ToolCallProposal(BaseModel):
    tool_name: str
    arguments: dict[str, Any]


class GenerateRequest(BaseModel):
    request_id: str | None = None
    tenant_id: str
    provider: str = "mock"
    fallback_provider: str | None = "mock"
    model: str | None = None
    system_prompt: str = ""
    messages: list[ChatMessage] = Field(..., min_length=1)
    tools: list[ToolSpec] = Field(default_factory=list)
    retrieved_context: list[dict[str, Any]] = Field(default_factory=list)
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    max_output_tokens: int = Field(default=1024, ge=16, le=8192)
    timeout_seconds: float | None = Field(default=None, ge=0.5, le=120.0)
    idempotent: bool = True
    simulate_failure: Literal["none", "timeout", "outage", "malformed"] = "none"


class GenerateResponse(BaseModel):
    request_id: str
    provider: str
    model: str
    fallback_used: bool = False
    fallback_reason: str | None = None
    content: str
    tool_calls: list[ToolCallProposal] = Field(default_factory=list)
    citations: list[dict[str, Any]] = Field(default_factory=list)
    safety_flags: list[str] = Field(default_factory=list)
    usage: UsageMetrics
    latency_ms: int


class ProviderHealth(BaseModel):
    provider: str
    status: Literal["healthy", "degraded", "unconfigured", "unavailable"]
    offline_capable: bool
    models: list[str]
    details: str


class IngestDocumentRequest(BaseModel):
    tenant_id: str
    knowledge_source_id: str
    document_id: str
    filename: str
    mime_type: str
    content_base64: str | None = None
    raw_text: str | None = None
    chunk_size: int = Field(default=500, ge=100, le=4000)
    chunk_overlap: int = Field(default=80, ge=0, le=1000)
    metadata: dict[str, Any] = Field(default_factory=dict)


class ChunkRecord(BaseModel):
    chunk_id: str
    chunk_index: int
    content: str
    token_estimate: int
    metadata: dict[str, Any]


class IngestDocumentResponse(BaseModel):
    document_id: str
    tenant_id: str
    content_hash: str
    extracted_chars: int
    chunk_count: int
    chunks: list[ChunkRecord]
    vector_backend: str
    status: str = "INDEXED"


class RetrievalSearchRequest(BaseModel):
    tenant_id: str
    query: str = Field(..., min_length=1, max_length=4000)
    knowledge_source_ids: list[str] = Field(default_factory=list)
    top_k: int = Field(default=5, ge=1, le=20)
    hybrid: bool = True


class RetrievedChunk(BaseModel):
    chunk_id: str
    document_id: str
    knowledge_source_id: str
    filename: str
    chunk_index: int
    content: str
    score: float
    vector_score: float
    keyword_score: float
    metadata: dict[str, Any]


class RetrievalSearchResponse(BaseModel):
    tenant_id: str
    normalized_query: str
    results: list[RetrievedChunk]
    context_text: str
    citations: list[dict[str, Any]]
    trace: dict[str, Any]
