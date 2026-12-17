# AgentSphere — Live Runtime Verification Report

**Repository:** `https://github.com/Pooja-314/AgentSphere`
**Verified Commit:** `0694cb61de8c533ad2ce516c78e027363f71f23d` (`0694cb6`)
**Verification Date:** 2026-12-17
**Environment:** Docker Engine `29.10.1`, Docker Compose `v5.8.1`, Windows host (`CORE_API_PORT=4090`, `FRONTEND_PORT=3090`, `NGINX_PORT=8090` via `docker-compose.yml` + `docker-compose.test.yml`)
**Mode:** Live runtime verification with zero application code changes, zero database resets, and zero volume deletions.

---

## 1. Container Health Table (8 / 8 Healthy)

Command executed:
```powershell
$env:CORE_API_PORT="4090"; $env:FRONTEND_PORT="3090"; $env:NGINX_PORT="8090"
docker-compose -f docker-compose.yml -f docker-compose.test.yml up -d
docker-compose -f docker-compose.yml -f docker-compose.test.yml ps
```

| Service Container | Status | Exposed / Internal Ports | Role |
| --- | --- | --- | --- |
| `agentsphere-postgres-1` | **Up (healthy)** | `127.0.0.1:5449->5432/tcp` (test override) | PostgreSQL 16 (`pgvector/pgvector:pg16`), 34 tables |
| `agentsphere-redis-1` | **Up (healthy)** | `127.0.0.1:6399->6379/tcp` (test override) | Redis 7 cache & BullMQ broker |
| `agentsphere-qdrant-1` | **Up (healthy)** | `127.0.0.1:6349->6333/tcp` (test override) | Qdrant v1.13.2 vector store |
| `agentsphere-inference-gateway-1` | **Up (healthy)** | Internal `8000/tcp` | FastAPI model gateway & RAG pipeline |
| `agentsphere-core-api-1` | **Up (healthy)** | `0.0.0.0:4090->4000/tcp` | Express Core API + Orchestration Engine |
| `agentsphere-worker-1` | **Up (healthy)** | Internal BullMQ worker | Retry-safe background job processor |
| `agentsphere-frontend-1` | **Up (healthy)** | `0.0.0.0:3090->3000/tcp` | Next.js 15 enterprise dashboard |
| `agentsphere-nginx-1` | **Up (healthy)** | `0.0.0.0:8090->80/tcp` | Edge reverse proxy & rate limiter |

---

## 2. Infrastructure & Endpoint Verification

| Component / Endpoint | Probe Executed | Observed Output | Status |
| --- | --- | --- | --- |
| PostgreSQL 16 | `psql -U agentsphere -d agentsphere -c "SELECT current_database(), count(*) FROM information_schema.tables WHERE table_schema='public';"` | `agentsphere \| 34` (33 domain tables + `_prisma_migrations`) | **PASS** |
| Redis 7 | `redis-cli -a <password> PING` | `PONG` | **PASS** |
| Qdrant v1.13.2 | `GET http://127.0.0.1:6349/readyz` | `all shards are ready` | **PASS** |
| FastAPI Gateway | Internal `GET http://localhost:8000/ready` | `{"status":"ready","providers":[{"provider":"mock","status":"healthy"}, {"provider":"gemini","status":"unconfigured"}]}` | **PASS** |
| Express Core API (via Nginx) | `GET http://localhost:8090/api/v1/ready` | `{"status":"ready","dependencies":{"database":{"status":"ok","backend":"postgresql"},"redis":{"status":"ok"},"inferenceGateway":{"status":"ok"}}}` | **PASS** |
| Nginx Reverse Proxy | `GET http://localhost:8090/nginx-health` | `ok` | **PASS** |
| Next.js Frontend (via Nginx) | `GET http://localhost:8090/login` | HTTP `200` | **PASS** |
| OpenAPI 3.1 Spec (via Nginx) | `GET http://localhost:8090/api/v1/openapi.json` | HTTP `200` | **PASS** |

---

## 3. Live Functional, Security & E2E Test Results

### A. Live API Verification via Nginx (`http://localhost:8090/api/v1`)
| Test Case | Result | Observed Evidence |
| --- | --- | --- |
| Multi-role authentication (`owner@acme.demo`, `auditor@acme.demo`, `owner@globex.demo`) | **PASS** | HTTP `200`, `200`, `200` |
| RBAC enforcement (`auditor@acme.demo` attempting `POST /agents`) | **PASS** | HTTP `403 FORBIDDEN` |
| Document ingestion (`POST /knowledge/documents`) | **PASS** | HTTP `201`, `ingestionStatus=INDEXED`, `chunks=1` (`live_verify_1797474143.md`) |
| RAG retrieval & citation generation (`POST /knowledge/retrieve`) | **PASS** | HTTP `200`, `hits=1`, `top_cite=live_verify_1797474143.md` |
| Cross-tenant isolation (Acme querying Globex knowledge source) | **PASS** | HTTP `403 TENANT_ISOLATION_VIOLATION` |
| Provider outage fallback (`Acme SRE Triage Agent`, `simulateFailure=outage`) | **PASS** | HTTP `201`, `status=COMPLETED`, `provider=mock`, `fallbackUsed=True` |
| Quota enforcement (`dailyExecutionLimit` set to current usage, then restored) | **PASS** | HTTP `429 QUOTA_EXCEEDED` |

### B. Playwright E2E Browser Suite (`E2E_BASE_URL=http://localhost:8090`)
- **First Run Observation (Bonus Expiration Verification)**: On the initial run, an old `PENDING` approval persisted in PostgreSQL from 7 hours earlier (before host restart) was still stored in `approval_requests`. Clicking it triggered live expiration enforcement (`Error: Approval request has expired and cannot be executed.`), proving both cross-restart PostgreSQL durability and real backend expiration enforcement.
- **Live Verification Run**: `npm --prefix services/frontend run test:e2e` → **`1 passed (6.1s)`** covering Login, Dashboard, Agent Creation, Knowledge RAG Search & Citation (`acme_support_policy.md`), Calculator Tool Execution (`1600`), Sensitive Action Pause (`WAITING_FOR_APPROVAL`) → Approval Center → Approve & Resume, Prompt Version Comparison, Cross-Tenant `403`, Provider Outage Fallback, and Readiness (`postgresql: ok`).
- **Fresh Screenshots Captured** (`services/frontend/test-results/`, timestamp `2026-12-17 07:53`):
  - `journey-01-dashboard.png` (44,342 bytes)
  - `journey-02-knowledge-rag.png` (43,545 bytes)
  - `journey-04-approvals.png` (22,743 bytes)

---

## 4. PostgreSQL Persistence Verification (Zero Database Resets)

Row counts queried directly from `agentsphere-postgres-1` before and after live tests:

| Table | Before Live Tests | After Live Tests | Verified Persistence |
| --- | --- | --- | --- |
| `organizations` | 3 | 3 | Seeded + previously persisted orgs intact |
| `agents` | 8 | 9 | +1 E2E created agent persisted |
| `documents` | 2 | 3 | +1 live ingested document persisted |
| `executions` | 10 | 14 | +4 live executions persisted |
| `approval_requests` | 4 | 5 | +1 live approval request persisted |
| `approval_events` | 6 | 8 | +2 immutable approval events persisted |
| `token_usage` | 16 | 22 | +6 token usage records persisted |
| `audit_logs` | 18 | 31 | +13 security/RBAC/quota/approval audit events persisted |

---

## 5. Remaining Runtime Limitations
- **External Gemini API**: Intentionally unconfigured (`OFFLINE_DEMO_MODE=true`) under the zero-cost requirement; deterministic offline mock provider and automatic outage fallback are live and verified.
- **Host Port Mapping**: On this workstation, ports `3000`/`4000`/`5432` are occupied by other local projects, so AgentSphere was verified using `docker-compose.test.yml` with `NGINX_PORT=8090`, `FRONTEND_PORT=3090`, and `CORE_API_PORT=4090`.
- **Expired Approvals UI Behavior**: Expired pending approvals transition to `EXPIRED` when actioned; a background expiration sweeper job can be added in a future release to auto-mark expired requests before user click.
