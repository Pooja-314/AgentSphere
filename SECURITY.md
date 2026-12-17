# Security Policy — AgentSphere

## Defense-in-Depth Controls
- **Authentication**: bcrypt password hashing, short-lived Access JWTs, Refresh Token Rotation with automatic token-family revocation on reuse detection.
- **Multi-Tenant Isolation**: Server-side membership verification on every tenant route, composite `(id, organization_id)` foreign keys in PostgreSQL, PostgreSQL Row-Level Security (RLS) policies (`services/core-api/prisma/rls_neon.sql`), and RLS-forced pgvector table `document_vectors` with transaction-local tenant context on every vector query.
- **Secret Management**: Tenant provider API keys are encrypted at rest with AES-256-GCM (`src/lib/crypto.ts`). API keys are SHA-256 hashed and scoped (`executions:run`, `knowledge:read`, `agents:read`).
- **Tool Security**: Strict allowlist registry, server-side RBAC + agent permission verification, JSON schema validation, safe recursive-descent arithmetic parser (zero `eval`/`Function`), and SSRF blocking for private IP ranges (`127.0.0.0/8`, `10.0.0.0/8`, `169.254.169.254`, `localhost`, `.internal`).
- **AI Safety**: Untrusted data framing for retrieved documents, prompt-injection detection & refusal, bounded step/token/duration execution limits, and human approval pause/resume gates for high-risk actions.
