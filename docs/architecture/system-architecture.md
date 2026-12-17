# AgentSphere System Architecture

## 1. Architectural Pattern & Service Boundaries
AgentSphere uses a modular, polyglot microservices architecture with strict single-writer ownership per data domain:

| Service | Runtime | Authoritative Responsibility |
| --- | --- | --- |
| **Frontend (`services/frontend`)** | Next.js 15, React 19, TypeScript, Tailwind CSS | Presentation, UX workflows, forms, analytics charts, theme management. Zero business-rule authority. |
| **Core API (`services/core-api`)** | Node.js 22, Express, TypeScript, Prisma, Zod | Authoritative business API: identity/JWT/RBAC, multi-tenancy, agents, prompts, tool registry, workflows, orchestration engine, approvals, quotas, billing simulation, audit logging. |
| **Worker (`services/core-api/src/worker.ts`)** | Node.js 22, BullMQ, Redis | Retry-safe, idempotent background jobs retaining tenant context for document ingestion and async executions. |
| **Inference & RAG Gateway (`services/inference-gateway`)** | Python 3.13, FastAPI, Pydantic, HTTPX | Model provider abstraction (Gemini + Deterministic Offline Mock), streaming, timeout/retry/circuit-breaker/fallback, document extraction/chunking, embeddings, and Qdrant vector retrieval. |
| **PostgreSQL 16 (`postgres`)** | `pgvector/pgvector:pg16` | System of record for all 33 relational entities with composite tenant-aware foreign keys and Row-Level Security (RLS). |
| **Qdrant (`qdrant`)** | Qdrant v1.13.2 | Dedicated vector storage for document chunk embeddings, strictly filtered by `tenant_id`. |
| **Redis (`redis`)** | Redis 7 Alpine | Caching and BullMQ durable job broker. |
| **Nginx (`nginx`)** | Nginx 1.27 Alpine | Edge reverse proxy, security headers, and request rate limiting. |

## 2. Why This Architecture Was Selected (and Alternatives Rejected)
- **Express + FastAPI Split**: Express excels at enterprise SaaS CRUD, RBAC, Prisma ORM transactions, and BullMQ orchestration; Python/FastAPI excels at document parsing (PyMuPDF, python-docx), embeddings, and AI provider gateways. A pure-Node monolith was rejected because Python has superior document/ML tooling; a pure-Python monolith was rejected to preserve full-stack TypeScript sharing and Prisma's type-safe schema governance.
- **No Duplicated Authoritative Records**: PostgreSQL owns all business records (`documents`, `document_chunks`, `executions`, `approvals`). Qdrant stores only derived vector representations keyed by `(tenant_id, document_id, chunk_id)` that can be deterministically re-indexed from PostgreSQL at any time.
- **Service-to-Service Auth**: Core API and Worker authenticate to FastAPI via HMAC-compared `X-Service-Token` headers.
