# AgentSphere — Render Environment Variables & Neon Setup Guide

Deployment target: **Render (free web services)** + **Neon PostgreSQL with pgvector** + **Enzonic Valkey** (`agentsphere-redis`, TLS).
No Qdrant: vectors live in Neon table `document_vectors` (pgvector, RLS forced).

---

## 1. Neon (once, from a trusted machine — never from a Render service)

`agentsphere_app` (runtime, non-owner, no `BYPASSRLS`) and `neondb_owner` (migrations) already exist.

1. Apply migrations as the owner (creates the `vector` extension, `document_vectors`, HNSW index, RLS policies and grants):
   ```bash
   cd services/core-api
   DATABASE_URL="<NEON_APP_POOLED_URL>" DIRECT_URL="<NEON_OWNER_DIRECT_URL>" npx prisma migrate deploy
   ```
   If the database was created with `prisma db push`/manual SQL instead of migrations, baseline first:
   `npx prisma migrate resolve --applied 20261216000000_init` (only if the init tables already exist).
2. Re-apply the RLS script (one transaction, idempotent; 27 tenant tables incl. `document_vectors`).
   It revokes everything from `agentsphere_app`, then grants table by table: DML on the 27 RLS tables,
   SELECT/INSERT/UPDATE on 6 global tables, SELECT/INSERT on `audit_logs`, nothing on `_prisma_migrations`,
   no default privileges. It aborts (rolls back) if any policy contains a bypass clause.
   ```bash
   psql "<NEON_OWNER_DIRECT_URL>" -v ON_ERROR_STOP=1 -f services/core-api/prisma/rls_neon.sql
   ```
3. Verify (creates and deletes two throwaway organizations):
   ```bash
   cd services/inference-gateway
   TEST_VECTOR_DATABASE_URL="<NEON_APP_POOLED_URL>" TEST_VECTOR_OWNER_URL="<NEON_OWNER_DIRECT_URL>" \
     pytest tests/test_rls_security.py tests/test_pgvector_store.py -v
   ```

`DATABASE_URL` format (pooled host, runtime role):
`postgresql://agentsphere_app:<pw>@<endpoint>-pooler.<region>.aws.neon.tech/neondb?sslmode=require&pgbouncer=true&connection_limit=5&pool_timeout=20&connect_timeout=15`
`connect_timeout=15` gives a suspended Neon compute time to wake. The gateway strips the Prisma-only parameters automatically.

---

## 2. Render services (all `plan: free`)

Free web services can call out over the private network but cannot receive private traffic, so
`INFERENCE_GATEWAY_URL`, `CORS_ORIGINS` and `NEXT_PUBLIC_API_URL` are **public** URLs including
Render's generated suffix (e.g. `https://agentsphere-core-api-ab12.onrender.com`). Copy them from the dashboard after the first deploy.

`SERVICE_AUTH_TOKEN` is generated once by the Blueprint env group `agentsphere-internal-auth` and shared by gateway, core API and worker. The gateway refuses to start in production with a missing/default/short token.

### A. `agentsphere-inference-gateway`
| Variable | Source | Notes |
| --- | --- | --- |
| `APP_ENV` / `OFFLINE_DEMO_MODE` / `DEFAULT_MODEL_PROVIDER` / `DEFAULT_MODEL_ID` | Blueprint | `production` / `true` / `mock` / `agentsphere-mock-v1` |
| `REQUIRE_PGVECTOR` | Blueprint | `true`: no silent in-memory fallback (`503 VECTOR_STORE_UNAVAILABLE`) |
| `DATABASE_URL` | Dashboard (secret) | Neon pooled URL as **`agentsphere_app`** |
| `SERVICE_AUTH_TOKEN` | Env group | generated |
| `GEMINI_API_KEY` | Dashboard (optional) | blank = offline mock provider |

### B. `agentsphere-core-api`
| Variable | Source | Notes |
| --- | --- | --- |
| `NODE_ENV` / `DATA_BACKEND` / `OFFLINE_DEMO_MODE` | Blueprint | `production` / `prisma` / `true` |
| `DATABASE_URL` | Dashboard (secret) | Neon pooled URL as `agentsphere_app` (no `DIRECT_URL` at runtime) |
| `REDIS_URL` | Dashboard (secret) | Enzonic Valkey TLS URL `rediss://...` |
| `INFERENCE_GATEWAY_URL` | Dashboard | public gateway URL |
| `CORS_ORIGINS` | Dashboard | public frontend URL (comma-separated if several) |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Blueprint `generateValue` | |
| `ENCRYPTION_KEY` | Dashboard (secret) | 64 hex chars: `openssl rand -hex 32` |
| `SERVICE_AUTH_TOKEN` | Env group | |

### C. `agentsphere-worker` (free web service with `/health`; sleeps after 15 min idle)
| Variable | Source | Notes |
| --- | --- | --- |
| `NODE_ENV` | Blueprint | `production` |
| `DATABASE_URL` | Dashboard (secret) | same as core API |
| `REDIS_URL` | Dashboard (secret) | same Valkey URL |
| `INFERENCE_GATEWAY_URL` | Dashboard | public gateway URL |
| `SERVICE_AUTH_TOKEN` | Env group | |

### D. `agentsphere-frontend`
| Variable | Source | Notes |
| --- | --- | --- |
| `HOSTNAME` | Blueprint | `0.0.0.0` |
| `NEXT_PUBLIC_API_URL` | Dashboard | `https://<core-api-url>/api/v1`; baked in at build time (Render passes env vars as Docker build args) — redeploy the frontend after changing it |

`PORT` is set by Render for every service and honoured by all four images.

Valkey: BullMQ needs `maxmemory-policy noeviction`; check the Enzonic instance setting.
