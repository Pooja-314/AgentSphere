# Local Setup, Docker Deployment & Operational Runbook

## 1. Docker Compose Local Deployment (Zero-Cost)
```bash
cp .env.example .env
docker compose up --build -d
```

### Database Migration & Synthetic Seed (PostgreSQL Mode)
```bash
docker compose exec core-api npx prisma migrate deploy   # also creates pgvector table document_vectors used by the gateway
# RLS policies + least-privilege grants for agentsphere_app (same script as Neon; idempotent)
docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < services/core-api/prisma/rls_neon.sql
docker compose exec core-api npm run prisma:seed
```

### Health & Readiness Checks
```bash
curl http://localhost:8080/nginx-health
curl http://localhost:4000/api/v1/health
curl http://localhost:4000/api/v1/ready
curl http://localhost:8000/health
```

### Shutdown
```bash
docker compose down
# To also wipe persistent volumes (destructive):
docker compose down -v
```

## 2. Backup & Restore (PostgreSQL)
```bash
# Backup
docker compose exec -T postgres pg_dump -U agentsphere agentsphere > backup.sql
# Restore
cat backup.sql | docker compose exec -T postgres psql -U agentsphere agentsphere
```

## 3. Zero-Cost & Free-Tier Deployment Limitations
- **Local First**: The entire 7-service stack (vectors live in PostgreSQL via pgvector; no separate vector DB) runs locally with zero paid accounts or API keys.
- **External AI Provider**: `GEMINI_API_KEY` is strictly optional; leaving `OFFLINE_DEMO_MODE=true` routes all traffic safely to the deterministic mock provider.
- **Cloud Hosting**: Production-like configuration (`docker-compose.prod.yml` and `.github/workflows/ci.yml` protected `production` environment) is ready for deployment to a self-hosted VM or free-tier container host. No live cloud deployment was provisioned because paid infrastructure / credit-card credentials are intentionally excluded under zero-cost rules.
- **Billing**: Subscriptions and invoices are simulation-only (`isSimulated: true`); no real payment gateway is integrated.
