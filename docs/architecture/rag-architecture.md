# RAG Pipeline, Agent Orchestration & Provider Gateway Architecture

## 1. Document Ingestion & Hybrid RAG Pipeline
```mermaid
flowchart LR
  Upload[Upload PDF / DOCX / TXT / MD] --> Validate[Ext + MIME + Magic Bytes + Size + SHA-256]
  Validate --> Extract[PyMuPDF / python-docx / UTF-8 Text Extraction]
  Extract --> Normalize[Control-Char & Whitespace Normalization]
  Normalize --> Chunk[Configurable Size & Overlap Chunker + Metadata]
  Chunk --> Embed[384-dim Embedding Interface]
  Embed --> Qdrant[(Qdrant Vector Store - tenant_id payload)]
  Qdrant --> Hybrid[Hybrid Vector 65% + Keyword 35% Re-Ranker]
  Hybrid --> Cite[Untrusted-Data Context + Source Citations + Trace]
```

## 2. Human-in-the-Loop Agent Approval Sequence
```mermaid
sequenceDiagram
  participant Op as Workflow Operator
  participant API as Express Core API
  participant PG as PostgreSQL (RLS)
  participant GW as FastAPI Gateway
  participant Owner as Organization Owner

  Op->>API: POST /api/v1/executions (sensitive action)
  API->>PG: Reserve Quota (SELECT ... FOR UPDATE)
  API->>GW: POST /v1/generate (with RAG context + tools)
  GW-->>API: Propose synthetic_ticket_create (requiresApproval=true)
  API->>PG: Persist WAITING_FOR_APPROVAL + ApprovalRequest(PENDING)
  API-->>Op: 201 WAITING_FOR_APPROVAL
  Owner->>API: POST /api/v1/approvals/:id/approve
  API->>PG: Lock approval, record APPROVED, execute idempotent tool once
  API->>GW: Resume with tool output -> synthesize final response
  API->>PG: Persist COMPLETED + TokenUsage
  API-->>Owner: 200 COMPLETED
```

## 3. Provider Fallback & Circuit Breaker
```mermaid
flowchart TD
  Req[GenerateRequest] --> CB{Circuit Breaker Open?}
  CB -- No --> Primary[Primary Provider e.g. Gemini]
  Primary -- Success --> Reset[Reset Failure Counter -> Return]
  Primary -- Retryable Error --> Retry{Attempts < Max & Idempotent?}
  Retry -- Yes --> Backoff[Exponential Backoff] --> Primary
  Retry -- No --> Trip[Increment Failures / Trip 30s CB if >=3] --> FB{Fallback Configured?}
  CB -- Yes --> FB
  FB -- Yes --> Mock[Deterministic Offline Mock Provider] --> Tag[Set fallback_used=true]
  FB -- No --> Err[Normalized ProviderError JSON]
```
