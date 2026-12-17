# Assessment 15 — Incident Simulation & Root-Cause Analysis Reports

All 5 incident scenarios were executed live against the Express Core API via `npm --prefix services/core-api run incidents:run`.

## Incident 1: Token Cost Spike
- **Scenario**: An organization approaches its monthly token quota and receives a burst of agent execution requests.
- **Reproduction**: Set `monthlyTokenLimit = usedTokensMonth + 100` and invoke `POST /api/v1/executions`.
- **Expected Behavior**: Transactional quota reservation blocks the execution with HTTP `429 QUOTA_EXCEEDED` and records a `QUOTA_LIMIT_EXCEEDED` audit log.
- **Observed Behavior**: `HTTP=429 code=QUOTA_EXCEEDED message="Monthly token limit (18520) exceeded for this organization."`
- **Root Cause**: Unbounded agent workloads or tight tenant token ceilings without pre-execution reservation.
- **Corrective Action & Preventive Controls**: Per-tenant serialized lock (`quota:<orgId>`) in `quotaManager.ts` reserves quota before invoking any model provider; configurable warning thresholds (default 80%) surface alerts on the Dashboard.
- **Regression Test**: `services/core-api/tests/safety_and_security.test.ts` (concurrent quota enforcement test).

## Incident 2: Runaway Agent Loop
- **Scenario**: A misbehaving prompt or tool loop repeatedly invokes tools without reaching a terminal answer.
- **Reproduction**: Invoke `POST /api/v1/executions` with `message: "loop_forever calculate 1 + 1"` and `forceMaxSteps: 4`.
- **Expected Behavior**: Orchestrator halts deterministically at `stepCount == maxSteps` (`4/4`) with terminal status `LIMIT_EXCEEDED`.
- **Observed Behavior**: `HTTP=201 status=LIMIT_EXCEEDED steps=4/4 error="Maximum step limit (4) reached before tool execution. Execution halted to prevent runaway loop."`
- **Root Cause**: Missing step-ceiling check prior to tool execution in an agent reasoning loop.
- **Corrective Action & Preventive Controls**: Enforced `stepCount >= maxSteps`, `maxTokensPerRun`, and `maxExecutionMs` bounds before both model invocation and tool execution in `orchestrator.ts`.
- **Regression Test**: `services/core-api/tests/orchestration_and_approvals.test.ts` (`halts runaway agent loops at maxSteps with LIMIT_EXCEEDED`).

## Incident 3: AI Model Provider Outage
- **Scenario**: Primary external provider (`gemini`) experiences an outage or timeout during an SRE triage execution.
- **Reproduction**: Execute `Acme SRE Triage Agent` (`modelProvider: "gemini"`) with `simulateFailure: "outage"`.
- **Expected Behavior**: Provider router catches upstream `503 PROVIDER_UNAVAILABLE`, trips circuit breaker after 3 consecutive failures, and falls back to `mock` provider while recording `PROVIDER_FALLBACK` event.
- **Observed Behavior**: `HTTP=201 status=COMPLETED provider=mock fallbackUsed=true`
- **Root Cause**: External AI API dependency unavailability or rate limiting.
- **Corrective Action & Preventive Controls**: Provider abstraction with bounded retries (exponential backoff for idempotent calls only), 30s circuit breaker, and deterministic offline fallback provider.
- **Regression Test**: `services/inference-gateway/tests/test_gateway.py` & `services/core-api/tests/safety_and_security.test.ts`.

## Incident 4: Cross-Tenant Knowledge Retrieval Attempt
- **Scenario**: Authenticated user from Organization A (`Acme AI Corp`) attempts to query Organization B's (`Globex Research`) confidential knowledge source (`ksGlobex`) for `HELIOS-9942-GLOBEX`.
- **Reproduction**: `POST /api/v1/knowledge/retrieve` as `owner@acme.demo` supplying `knowledgeSourceIds: [DEMO_IDS.ksGlobex]`.
- **Expected Behavior**: Request rejected with HTTP `403 TENANT_ISOLATION_VIOLATION`, zero Tenant B chunks returned, and security event written to `audit_logs`.
- **Observed Behavior**: `HTTP=403 code=TENANT_ISOLATION_VIOLATION auditLogged=true`
- **Root Cause**: Untrusted client supplying a foreign tenant's resource UUID (IDOR attempt).
- **Corrective Action & Preventive Controls**: Server-side ownership verification in `knowledge.routes.ts`, mandatory `tenant_id` Qdrant payload filter in `vector_store.py`, and PostgreSQL RLS policies.
- **Regression Test**: `services/core-api/tests/auth_and_tenancy.test.ts` & `services/inference-gateway/tests/test_rag_security.py`.

## Incident 5: Incorrect / Unauthorized Tool Execution
- **Scenario**: An attacker or hallucinating model attempts to invoke an unregistered shell tool (`shell_exec`) or perform an SSRF request against cloud metadata (`http://169.254.169.254/latest/meta-data/`).
- **Reproduction**: `POST /api/v1/tools/execute` with `toolSlug: "shell_exec"` and with `toolSlug: "approved_http_request"` targeting `169.254.169.254`.
- **Expected Behavior**: Both requests blocked with HTTP `403` (`TOOL_NOT_ALLOWLISTED` and `SSRF_BLOCKED`) and audited.
- **Observed Behavior**: `UnregisteredHTTP=403 (TOOL_NOT_ALLOWLISTED) | SSRF_HTTP=403 (SSRF_BLOCKED)`
- **Root Cause**: Treating LLM tool proposals or user arguments as trusted execution commands.
- **Corrective Action & Preventive Controls**: Strict tenant tool allowlist, server-side RBAC + agent permission check, schema validation, and `validateSafeExternalUrl` SSRF defense.
- **Regression Test**: `services/core-api/tests/safety_and_security.test.ts`.
