# AgentSphere — Neon PostgreSQL Compatibility & Render Deployment Audit

**Repository:** `https://github.com/Pooja-314/AgentSphere`
**Audited Commit:** `0694cb61de8c533ad2ce516c78e027363f71f23d`
**Audit Date:** 2026-12-17
**Mode:** Read-only compatibility audit (no Neon connection attempted, no application code or migrations modified, no credentials exposed, no commits).

---

## 1. Executive Compatibility Verdict

**Verdict: COMPATIBLE WITH NEON POSTGRESQL — WITH 3 IMPORTANT CONFIGURATION / RLS ADJUSTMENTS REQUIRED BEFORE PRODUCTION ROLLOUT**

- **Schema & Migrations (`schema.prisma`, `20261216000000_init/migration.sql`)**: **100% compatible** with Neon PostgreSQL 16 (standard SQL types, enums, composite FKs, indexes; zero `pgvector` table columns required).
- **Transaction-Scoped Tenant Context (`SET LOCAL`)**: **100% compatible** with Neon's PgBouncer transaction pooling (`set_config('app.current_tenant_id', $1, true)` inside `prisma.$transaction`).
- **Critical Gaps Found for Neon + Render**:
  1. `schema.prisma` does not declare `directUrl = env("DIRECT_URL")` (required if running `prisma migrate deploy` while `DATABASE_URL` points to Neon's `-pooler` PgBouncer endpoint).
  2. `rls_policies.sql` assumes a PostgreSQL superuser (`CREATE ROLE` + `FORCE ROW LEVEL SECURITY` scoped only `TO agentsphere_app`). On Neon, `neondb_owner` is **not** a superuser and lacks `CREATEROLE` — running `rls_policies.sql` unmodified on Neon will fail on `CREATE ROLE` and would block `neondb_owner` startup hydration under `FORCE ROW LEVEL SECURITY`.
  3. `services/core-api/src/config/env.ts` reads `CORE_API_PORT` (default `4000`), not Render's injected `PORT` variable — `CORE_API_PORT` must be explicitly configured on Render.

---

## 2. Required PostgreSQL Extensions

| Extension | Where Referenced | Required for Schema Migration? | Neon Compatibility |
| --- | --- | --- | --- |
| `uuid-ossp` | `services/core-api/prisma/rls_policies.sql` (line 8) | **No** (UUIDs are generated in Node.js via `uuidv4()` / Prisma `@default(uuid())`) | Supported & installable by `neondb_owner` |
| `pgcrypto` | `services/core-api/prisma/rls_policies.sql` (line 9) | **No** (AES-256-GCM & SHA-256 run in Node.js `crypto`) | Supported & installable by `neondb_owner` |
| `pgvector` | Local `docker-compose.yml` image only (`pgvector/pgvector:pg16`) | **No** (0 `vector` columns in `schema.prisma`; vectors live in Qdrant) | Optional / not required on Neon |

---

## 3. Required Database & Runtime Environment Variables

### Core API (`services/core-api`)
| Variable | Expected By | Neon / Render Value |
| --- | --- | --- |
| `DATABASE_URL` | `prisma/schema.prisma`, `src/config/env.ts` | Neon **pooled** connection string (`-pooler` host) with `?sslmode=require&pgbouncer=true&connection_limit=5&pool_timeout=20` |
| `DIRECT_URL` *(migration-only unless added to `schema.prisma`)* | Release/migration step | Neon **direct** (non-pooler) connection string with `?sslmode=require` |
| `DATA_BACKEND` | `src/config/env.ts` | `prisma` (fails fast on startup if Neon is unreachable; never silently falls back to memory) |
| `NODE_ENV` | `src/config/env.ts` | `production` |
| `CORE_API_PORT` | `src/config/env.ts` (line 6) | `10000` (must match Render's expected web service port) |
| `OFFLINE_DEMO_MODE` | `src/config/env.ts` | `true` (zero-cost deterministic mock provider; set `false` only if supplying `GEMINI_API_KEY`) |
| `JWT_ACCESS_SECRET` | `src/lib/jwt.ts` | 64-char random hex secret (Render Secret Env Var) |
| `JWT_REFRESH_SECRET` | `src/lib/jwt.ts` | 64-char random hex secret (Render Secret Env Var) |
| `ENCRYPTION_KEY` | `src/lib/crypto.ts` | 64-char hex (32-byte AES-256-GCM key) |
| `SERVICE_AUTH_TOKEN` | `src/lib/gatewayClient.ts` | Shared random secret matching FastAPI `SERVICE_AUTH_TOKEN` |
| `INFERENCE_GATEWAY_URL` | `src/lib/gatewayClient.ts` | Render internal/public URL of FastAPI Inference Gateway |
| `REDIS_URL` | `src/queues/workerQueue.ts` | Optional on zero-cost tier (Core API gracefully uses inline execution fallback when unset) |

---

## 4. Connection Pooling & Pooled vs. Direct URLs

- **Runtime (`DATABASE_URL` → Neon Pooled URL)**:
  - Neon's `-pooler` endpoint runs PgBouncer in **transaction pooling mode**.
  - Prisma requires `?sslmode=require&pgbouncer=true` on PgBouncer transaction-pooled URLs to disable prepared statement collisions (`ERROR: prepared statement "s0" already exists`).
  - Recommended query parameters for Render Free/Starter tier:
    ```text
    postgresql://<user>:<password>@<endpoint>-pooler.<region>.aws.neon.tech/neondb?sslmode=require&pgbouncer=true&connection_limit=5&pool_timeout=20
    ```
  - `pool_timeout=20` accommodates Neon Free Tier compute auto-suspend wake-up latency (~0.5–2s).
- **Migrations (`DIRECT_URL` → Neon Direct URL)**:
  - `prisma migrate deploy` acquires PostgreSQL session advisory locks (`pg_advisory_lock`), which **fail or hang through PgBouncer transaction pooling**.
  - Because `schema.prisma` currently only specifies `url = env("DATABASE_URL")`, you have two options:
    1. **Zero-code-change option**: Pass the direct URL explicitly during migration: `DATABASE_URL="$DIRECT_URL" npx prisma migrate deploy`.
    2. **Clean long-term option** *(requires 1-line schema edit)*: Add `directUrl = env("DIRECT_URL")` to `datasource db` in `services/core-api/prisma/schema.prisma`.

---

## 5. PostgreSQL RLS Compatibility Findings on Neon

| Aspect | Local Docker PostgreSQL | Neon PostgreSQL | Action Required |
| --- | --- | --- | --- |
| **Role Creation (`CREATE ROLE agentsphere_app`)** | Works (local `agentsphere` is `SUPERUSER`) | **FAILS** (`neondb_owner` is NOT a superuser and has `NOCREATEROLE`) | Create `agentsphere_app` in **Neon Console → Roles** (or Neon API), then run `GRANT` + `CREATE POLICY` SQL only. |
| **`FORCE ROW LEVEL SECURITY` with `neondb_owner`** | Bypassed by local `agentsphere` superuser during `syncOrHydrateStore()` | **BLOCKS `neondb_owner`**! Because `neondb_owner` is not a superuser, `FORCE RLS` enforces policies on `neondb_owner` too, and the policy only lists `TO agentsphere_app` → `syncOrHydrateStore()` & `seed.ts` would read `0` rows and fail `INSERT`s. | Use `ENABLE ROW LEVEL SECURITY` (without `FORCE`) if `neondb_owner` runs migrations/hydration and `agentsphere_app` runs tenant queries, **OR** update the RLS policy to allow `app.bypass_rls = 'on'` for `neondb_owner` inside hydration/seeding transactions. |
| **Transaction Context (`withTenantTransaction`)** | `SELECT set_config('app.current_tenant_id', $1, true)` | **Fully compatible** with Neon PgBouncer transaction pooling (automatically resets at commit/rollback; zero cross-tenant pool leak). | No change needed. |
| **Row-Locked Quotas (`SELECT ... FOR UPDATE`)** | Works in `prisma.$transaction` | **Fully compatible** with Neon transaction pooling. | No change needed. |
| **Composite Tenant FKs (`(id, organization_id)`)** | Enforced by PostgreSQL | **Fully compatible** on Neon. | No change needed. |

---

## 6. Production Migration & Seeding Procedure for Empty Neon DB

### Step 1: Apply Migrations (using Neon Direct URL, NOT `-pooler`)
```bash
DATABASE_URL="<NEON_DIRECT_URL>?sslmode=require" \
  npx --prefix services/core-api prisma migrate deploy --schema services/core-api/prisma/schema.prisma
```
- Safe for an empty Neon database (`20261216000000_init/migration.sql` creates all 33 tables, enums, composite FKs, and indexes cleanly).
- Never use `prisma migrate dev` or `prisma db push --force-reset` in production.

### Step 2: Synthetic Demo Seeding Safety
- **Automatic First-Boot Seeding (`syncOrHydrateStore`)**: On startup, `src/store/postgresPersistence.ts` checks `await prisma.organization.count()`. If `0` (empty Neon DB), it idempotently seeds `model_providers` (`mock`, `gemini`), `Acme AI Corp`, `Globex Research`, 6 demo users, tools, prompts, knowledge docs, workflows, quotas, and simulated invoices.
- **Manual Seed (`prisma/seed.ts`)**: Also idempotent (`upsert`), safe to re-run, though `syncOrHydrateStore()` seeds the fuller two-tenant demo dataset.
- **Note**: Expect ~3–8 seconds on the very first cold boot against an empty Neon DB due to sequential initial seed upserts over WAN latency.

---

## 7. Local-Only Assumptions & Deployment Risks

1. **Port Variable Mismatch on Render (High Priority)**: `env.ts` binds to `process.env.CORE_API_PORT || 4000`, ignoring Render's auto-injected `PORT` (`10000`). **Mitigation**: Explicitly set `CORE_API_PORT=10000` in Render's Core API environment variables (or update `env.ts` to read `PORT || CORE_API_PORT`).
2. **Hardcoded Localhost Fallback URLs**: `INFERENCE_GATEWAY_URL` defaults to `http://localhost:8000` and `NEXT_PUBLIC_API_URL` defaults to `http://localhost:4000/api/v1`. Both must be explicitly set to your Render service URLs.
3. **CORS Origin**: `app.ts` uses `cors({ origin: true, credentials: true })`, which works for cross-origin Render frontend → backend calls, though restricting `origin` to the exact Render frontend URL is recommended for hardened production.
4. **Neon Compute Auto-Suspend**: Neon Free Tier pauses after 5 minutes idle. First request after sleep may add ~1–2s latency; `pool_timeout=20` handles this safely.
5. **Single-Replica Hydrated Store**: Core API hydrates from PostgreSQL on startup and writes through on mutations. Keep Render Core API at **1 instance** (`scaling: 1`) so in-process read state stays consistent with PostgreSQL.
6. **Optional Redis / Qdrant on Zero-Cost Hybrid Stack**: If not provisioning managed Redis or Qdrant yet, leaving `REDIS_URL` and `QDRANT_URL` unset is safe — Core API falls back to inline job execution and FastAPI falls back to its tenant-isolated in-memory vector store (note: vectors will not survive FastAPI container restarts until Qdrant Cloud free tier or a persistent Qdrant instance is attached).

---

## 8. Recommended Render Service Configuration

### Service 1: `agentsphere-inference-gateway` (Web Service — Python / Docker)
- **Root Directory**: `services/inference-gateway`
- **Runtime**: Docker (`services/inference-gateway/Dockerfile`)
- **Health Check Path**: `/health`
- **Environment Variables**:
  - `APP_ENV=production`
  - `OFFLINE_DEMO_MODE=true`
  - `DEFAULT_MODEL_PROVIDER=mock`
  - `SERVICE_AUTH_TOKEN=<shared-32byte-hex>`
  - `QDRANT_URL=` *(optional: Qdrant Cloud Free Tier URL + `QDRANT_API_KEY`)*
  - `GEMINI_API_KEY=` *(optional)*

### Service 2: `agentsphere-core-api` (Web Service — Node / Docker)
- **Root Directory**: `services/core-api`
- **Runtime**: Docker (`services/core-api/Dockerfile`)
- **Health Check Path**: `/api/v1/health`
- **Environment Variables**:
  - `NODE_ENV=production`
  - `CORE_API_PORT=10000`
  - `DATA_BACKEND=prisma`
  - `DATABASE_URL=<NEON_POOLED_URL>?sslmode=require&pgbouncer=true&connection_limit=5&pool_timeout=20`
  - `OFFLINE_DEMO_MODE=true`
  - `INFERENCE_GATEWAY_URL=https://<agentsphere-inference-gateway>.onrender.com`
  - `SERVICE_AUTH_TOKEN=<same-shared-32byte-hex>`
  - `JWT_ACCESS_SECRET=<random-64-hex>`
  - `JWT_REFRESH_SECRET=<random-64-hex>`
  - `ENCRYPTION_KEY=<random-64-hex>`
  - `REDIS_URL=` *(optional: Upstash/Render Redis URL)*

### Service 3: `agentsphere-frontend` (Web Service — Next.js / Docker)
- **Root Directory**: `services/frontend`
- **Runtime**: Docker (`services/frontend/Dockerfile`)
- **Build Arg / Env**:
  - `NEXT_PUBLIC_API_URL=https://<agentsphere-core-api>.onrender.com/api/v1`
  - `HOSTNAME=0.0.0.0`
  - `PORT=3000`
