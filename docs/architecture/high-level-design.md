# High-Level & Low-Level Design (HLD / LLD)

## 1. High-Level Design (HLD)
AgentSphere is organized into 4 logical tiers:
1. **Edge & Presentation Tier**: Nginx (`:8080`) terminates client traffic, enforces rate limits and security headers, and routes `/` to Next.js 15 (`:3000`) and `/api/` to Express Core API (`:4000`).
2. **Authoritative Business & Orchestration Tier**: Express Core API owns multi-tenant identity, RBAC, prompt/agent/workflow governance, bounded multi-step orchestration, human approvals, quota accounting, and audit trails. BullMQ Worker executes asynchronous tenant-scoped jobs.
3. **AI Processing & RAG Tier**: FastAPI Inference Gateway (`:8000`) owns provider abstraction (`BaseProvider`), circuit-breaking/fallback routing, SSE streaming, 4-format document extraction (PDF, DOCX, TXT, MD), chunking, embeddings, and hybrid Qdrant retrieval.
4. **Persistence & Broker Tier**: PostgreSQL 16 (`pgvector/pgvector:pg16`, 33 tables, 26-table `FORCE ROW LEVEL SECURITY`), Redis 7 (BullMQ + cache), and Qdrant v1.13.2 (tenant-filtered vector index). All three data stores reside strictly on the Docker `internal: true` network.

## 2. Low-Level Design (LLD) — Key Flows
### A. Transactional Multi-Tenant Persistence (`postgresPersistence.ts`)
- Every tenant-scoped write runs inside `withTenantTransaction(organizationId, tx => ...)` which executes `SELECT set_config('app.current_tenant_id', $1, true)` (`SET LOCAL`).
- Because `SET LOCAL` is scoped to the PostgreSQL transaction, connection pooling cannot leak tenant context across subsequent requests.
- Startup enforces fail-fast connectivity: if `DATA_BACKEND=prisma` and PostgreSQL is unreachable, `server.ts` exits with code 1 rather than silently falling back to memory.

### B. Bounded Multi-Step Orchestration (`orchestrator.ts`)
- Lifecycle: `CREATED -> VALIDATING -> QUEUED -> RUNNING -> [WAITING_FOR_APPROVAL -> RUNNING] -> COMPLETED | FAILED | CANCELLED | TIMED_OUT | LIMIT_EXCEEDED`.
- Pre-execution checks: idempotency key deduplication -> PostgreSQL `SELECT ... FOR UPDATE` quota reservation -> pinned `agentVersion` & `promptVersionId` resolution -> tenant-scoped RAG retrieval.
- Loop bounds checked before **both** model invocation and tool execution: `stepCount < maxSteps`, `totalTokens < maxTokensPerRun`, `elapsed < maxExecutionMs`.
- Sensitive tools pause execution, persist `ApprovalRequest` + `ApprovalEvent(CREATED)`, and resume under per-approval serialization lock (`approval:<id>`) tracking `executedToolKeys` so side effects never duplicate.
