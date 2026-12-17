# AgentSphere — Render Environment Variables & Manual Neon Setup Guide

This guide defines the exact environment variables and manual setup steps for hybrid cloud deployment on **Render** + **Neon PostgreSQL** + **Upstash Redis** + **Qdrant Cloud Free Tier**.

---

## 1. Manual Neon PostgreSQL Setup Procedure

1. **Create Neon PostgreSQL 16 Project** (default DB `neondb`, owner `neondb_owner`).
2. **Create Non-Owner Application Role in Neon Console**:
   - Neon's `neondb_owner` does not have `CREATEROLE` privileges.
   - Open **Neon Console → Roles → Add Role**: create `agentsphere_app` with a strong password (non-superuser, no `BYPASSRLS`, does not own tables).
3. **Collect Both Connection Strings**:
   - `DIRECT_URL` (`neondb_owner`, direct non-pooler host): `postgresql://neondb_owner:<pw>@<host>/neondb?sslmode=require`
   - `DATABASE_URL` (`agentsphere_app`, `-pooler` PgBouncer host): `postgresql://agentsphere_app:<pw>@<host>-pooler/neondb?sslmode=require&pgbouncer=true&connection_limit=5&pool_timeout=20`
4. **Apply Prisma Migrations (uses `DIRECT_URL` automatically)**:
   ```bash
   DATABASE_URL="<NEON_APP_POOLED_URL>" \
   DIRECT_URL="<NEON_OWNER_DIRECT_URL>" \
   npx --prefix services/core-api prisma migrate deploy --schema services/core-api/prisma/schema.prisma
   ```
5. **Apply Neon RLS Policies as `neondb_owner`**:
   ```bash
   psql "<NEON_OWNER_DIRECT_URL>" -f services/core-api/prisma/rls_neon.sql
   ```

---

## 2. Render Per-Service Environment Variables

### A. `agentsphere-inference-gateway` (Docker Web Service)
| Variable | Required | Value / Notes |
| --- | --- | --- |
| `PORT` | Auto by Render | Dockerfile binds `--port ${PORT:-8000}` |
| `APP_ENV` | Yes | `production` |
| `OFFLINE_DEMO_MODE` | Yes | `true` (zero-cost deterministic mock provider) |
| `DEFAULT_MODEL_PROVIDER` | Yes | `mock` |
| `REQUIRE_QDRANT` | Yes | `true` (disables silent in-memory vector fallback; fails cleanly with `503 QDRANT_UNAVAILABLE` if misconfigured) |
| `QDRANT_URL` | Yes (Secret) | Qdrant Cloud Free Tier cluster URL (`https://...:6333`) |
| `QDRANT_API_KEY` | Yes (Secret) | Qdrant Cloud API key |
| `SERVICE_AUTH_TOKEN` | Yes (Secret) | Shared 32-byte hex secret |
| `GEMINI_API_KEY` | Optional (Secret) | Leave blank for zero-cost offline mode |

### B. `agentsphere-core-api` (Docker Web Service)
| Variable | Required | Value / Notes |
| --- | --- | --- |
| `PORT` | Auto by Render | Express reads `process.env.PORT \|\| process.env.CORE_API_PORT \|\| 4000` |
| `NODE_ENV` | Yes | `production` |
| `DATA_BACKEND` | Yes | `prisma` |
| `DATABASE_URL` | Yes (Secret) | Neon **pooled** URL as **`agentsphere_app`** (`?sslmode=require&pgbouncer=true&connection_limit=5&pool_timeout=20`) |
| `DIRECT_URL` | Yes (Secret) | Neon **direct** URL as **`neondb_owner`** (migrations only) |
| `REDIS_URL` | Yes (Secret) | Upstash Redis Free Tier TLS URL (`rediss://...`) |
| `INFERENCE_GATEWAY_URL` | Yes | `https://<agentsphere-inference-gateway>.onrender.com` |
| `SERVICE_AUTH_TOKEN` | Yes (Secret) | Shared 32-byte hex secret |
| `JWT_ACCESS_SECRET` | Yes (Secret) | 64-char random hex |
| `JWT_REFRESH_SECRET` | Yes (Secret) | 64-char random hex |
| `ENCRYPTION_KEY` | Yes (Secret) | 64-char hex (32-byte AES-256-GCM key) |

### C. `agentsphere-worker` (BullMQ Worker — Docker Web Service w/ `/health` or Starter Worker)
| Variable | Required | Value / Notes |
| --- | --- | --- |
| `PORT` | Auto by Render | Worker health server binds `process.env.PORT \|\| 4001` (`GET /health`) |
| `NODE_ENV` | Yes | `production` |
| `DATABASE_URL` | Yes (Secret) | Neon pooled URL as `agentsphere_app` |
| `DIRECT_URL` | Yes (Secret) | Neon direct URL as `neondb_owner` |
| `REDIS_URL` | Yes (Secret) | Same Upstash Redis TLS URL (`rediss://...`) |
| `INFERENCE_GATEWAY_URL` | Yes | `https://<agentsphere-inference-gateway>.onrender.com` |
| `SERVICE_AUTH_TOKEN` | Yes (Secret) | Shared 32-byte hex secret |

### D. `agentsphere-frontend` (Docker Web Service)
| Variable | Required | Value / Notes |
| --- | --- | --- |
| `PORT` | Auto by Render | Next.js standalone reads `PORT` |
| `HOSTNAME` | Yes | `0.0.0.0` |
| `NEXT_PUBLIC_API_URL` | Yes | `https://<agentsphere-core-api>.onrender.com/api/v1` |
