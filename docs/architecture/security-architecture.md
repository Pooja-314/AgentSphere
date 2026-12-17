# Security Architecture & AI Safety Model

## 1. Authentication & Session Security
- Passwords hashed with `bcryptjs` (cost factor 10).
- Short-lived Access JWTs (`15m`) + rotating Refresh Tokens (`7d`) stored as SHA-256 hashes with `familyId` tracking.
- **Refresh Token Reuse Detection**: Presenting an already-rotated/revoked refresh token immediately revokes all active tokens in that `familyId` and logs `REFRESH_TOKEN_REUSE_DETECTED`.

## 2. Role-Based Access Control (RBAC)
- `ORGANIZATION_OWNER`: Full organization administration, billing/quotas, team invitations, approvals.
- `AI_BUILDER`: Agents, prompts, tools, knowledge sources, workflows, approvals.
- `WORKFLOW_OPERATOR`: Execute agents/workflows and run permitted tools; cannot approve sensitive actions or change quotas.
- `AUDITOR`: Read-only access to agents, executions, and audit logs; blocked from mutations.
- `PLATFORM_ADMIN`: Platform-wide health and tenant metadata only; never granted access to tenant document or prompt payloads.

## 3. Tool Security & SSRF Protection
- Strictly allowlisted tools only; unregistered tools (e.g. `bash_exec`, `shell_exec`) are rejected (`403 TOOL_NOT_ALLOWLISTED`) and audited.
- Calculator uses a safe recursive-descent parser (no `eval`, no `Function`, no child processes).
- `approved_http_request` validates every URL through `validateSafeExternalUrl` (`src/lib/ssrf.ts`), blocking `localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.169.254` (cloud metadata), `.internal`, and any domain outside the configured allowlist.

## 4. Prompt Injection & Untrusted Data Handling
- Retrieved RAG chunks are wrapped in explicit `[SOURCE N | UNTRUSTED_DOCUMENT_DATA]` delimiters.
- Both user prompts and retrieved chunks are scanned for instruction-override/exfiltration patterns; injection attempts are refused or neutralized with explicit `safetyFlags` recorded in the execution trace.
- Secrets (`ags_*`, `AIza*`, `Bearer *`, secret fields) are redacted before persistence into execution traces and Pino structured logs.
