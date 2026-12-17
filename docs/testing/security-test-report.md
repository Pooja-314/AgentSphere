# Security & Row-Level Security (RLS) Verification Report

## 1. PostgreSQL Row-Level Security (Non-Superuser Verification)
- **Database Role Tested**: `agentsphere_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`), verified live via `SELECT rolsuper FROM pg_roles WHERE rolname = current_user` -> `false`.
- **Policy Enforcement**: `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` applied to all 26 tenant-scoped tables via `services/core-api/prisma/rls_policies.sql`.
- **Verified Behaviors** (`services/core-api/tests/postgres_rls_and_persistence.test.ts`):
  1. Querying `agents` without `app.current_tenant_id` returns **0 rows** (fail-closed connection-pool default).
  2. Setting `SET LOCAL app.current_tenant_id = '<Acme>'` returns only Acme rows; Globex (Tenant B) rows are **100% invisible**.
  3. After transaction commit, `SET LOCAL` automatically clears -> subsequent pooled query returns **0 rows** (zero cross-request tenant leakage).
  4. Attempting cross-tenant `INSERT INTO knowledge_sources` targeting Globex while scoped to Acme is rejected by PostgreSQL with `row-level security policy` violation.
  5. Attempting cross-tenant composite FK link (`agent_versions` linking Acme agent with Globex org) is rejected by PostgreSQL constraint `agent_versions_agent_id_organization_id_fkey`.

## 2. Application & AI Security Controls Verified
- **Auth & Sessions**: bcrypt hashing, Access JWT expiration, Refresh Token Rotation with family-wide revocation on replay attack (`401`).
- **RBAC**: `AUDITOR` blocked from mutations (`403`); `WORKFLOW_OPERATOR` blocked from approving sensitive actions (`403`).
- **SSRF & Tool Allowlist**: `169.254.169.254` blocked (`403 SSRF_BLOCKED`), non-allowlisted domains blocked (`403 DOMAIN_NOT_ALLOWLISTED`), unregistered shell tools (`bash_exec`, `shell_exec`) blocked (`403 TOOL_NOT_ALLOWLISTED`).
- **API Keys**: Scoped enforcement (`403` when missing scope) + permanent org binding (`403` on cross-tenant header spoof).
- **Secrets**: AES-256-GCM encryption at rest; automatic redaction of tokens/keys in logs and execution traces.
- **AI Safety**: User prompt injection refused (`PROMPT_INJECTION_REFUSED`), untrusted document injection neutralized (`UNTRUSTED_DOCUMENT_INJECTION_NEUTRALIZED`), runaway loops bounded (`LIMIT_EXCEEDED`).
