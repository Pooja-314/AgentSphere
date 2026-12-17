# Architecture Decision Records (ADRs)

## ADR-001: Polyglot Express Core API + FastAPI Inference Gateway
- **Decision**: Use Node.js/Express + TypeScript + Prisma for authoritative SaaS business logic and Python 3.13 + FastAPI for AI provider routing, document extraction, and RAG retrieval.
- **Rationale**: Combines TypeScript full-stack ergonomics and Prisma schema governance with Python's native document-parsing and ML ecosystem, connected via HMAC-authenticated internal REST calls.

## ADR-002: Multi-Tenant Relational Design with Composite Foreign Keys & RLS
- **Decision**: Enforce tenant isolation at three layers: application middleware (`requireTenant`), composite `(id, organization_id)` foreign keys in `schema.prisma`, and PostgreSQL Row-Level Security (`rls_policies.sql`).
- **Rationale**: Defense-in-depth prevents accidental cross-tenant leakage even if an individual query omits a `WHERE organization_id = ...` clause.

## ADR-003: Dedicated Qdrant Vector Store with Mandatory Tenant Payload Filtering
- **Decision**: Store chunk embeddings in Qdrant (with an isolated in-memory fallback for zero-cost offline tests), always attaching and filtering `tenant_id` in Qdrant `must` filters and verifying `tenant_id` on returned payloads.
- **Rationale**: Keeps vector indexing decoupled from transactional OLTP writes while guaranteeing repeatable re-indexing from PostgreSQL.

## ADR-004: Persisted, Bounded Agent Orchestration with Human Approval Pause/Resume
- **Decision**: Persist execution state, steps, events, `pendingToolCall`, and `executedToolKeys` so sensitive actions pause in `WAITING_FOR_APPROVAL` and resume without repeating already-executed side effects.
- **Rationale**: Prevents duplicate ticket/external side effects under concurrent approval clicks or retries while guaranteeing bounded execution (`maxSteps`, `maxTokensPerRun`, `maxExecutionMs`).

## ADR-005: Zero-Cost Offline-First Provider Abstraction
- **Decision**: Implement `BaseProvider` with `MockProvider` (default offline deterministic provider) and `GeminiProvider` (optional, env-configured, never called in offline mode) behind `ProviderRouter` (retries, circuit breaker, fallback).
- **Rationale**: Guarantees 100% zero-cost reproducibility and CI determinism without sacrificing real provider integration readiness.

## ADR-006: Security & Secret Management Model
- **Decision**: Encrypt tenant provider secrets with AES-256-GCM, hash refresh tokens and scoped API keys with SHA-256, rotate refresh tokens with family-wide reuse revocation, and enforce strict tool allowlists + SSRF IP/domain blocking.
- **Rationale**: Protects sensitive credentials even in the event of database read compromise and prevents LLM-driven lateral movement.
