# AgentSphere — Enterprise Multi-Tenant AI Agent, Knowledge & Workflow Platform

AgentSphere is a full-stack, multi-tenant AI SaaS platform enabling organizations to independently build, govern, execute, and audit intelligent AI agents with strict tenant isolation, versioned prompts, allowlisted tools, RAG knowledge pipelines, human-in-the-loop approvals, and transactional usage quotas.

Built to run **100% locally at zero cost** with an offline deterministic AI provider, optional Google Gemini API integration, PostgreSQL 16 + RLS, Redis/BullMQ, Qdrant vector storage, and Docker Compose.

## Architecture Overview

```mermaid
flowchart TD
  UI[Next.js 15 Enterprise Frontend] --> NGINX[Nginx Reverse Proxy]
  NGINX --> API[Express Core API :4000]
  API --> PG[(PostgreSQL 16 + RLS)]
  API --> REDIS[(Redis + BullMQ)]
  REDIS --> WORKER[BullMQ Worker Service]
  API --> GW[FastAPI Inference & RAG Gateway :8000]
  WORKER --> GW
  GW --> QDRANT[(Qdrant Vector Store)]
  GW --> ROUTER[Provider Router: Timeout / Retry / Circuit Breaker / Fallback]
  ROUTER --> GEMINI[Google Gemini Adapter - Optional]
  ROUTER --> MOCK[Deterministic Offline Mock Provider]
```

## Quick Start (Zero-Cost Local Deployment)

### Option A: Docker Compose (Full 8-Service Stack)
```bash
cp .env.example .env
docker compose up --build -d
```
- Web Application (via Nginx): `http://localhost:8080`
- Direct Frontend: `http://localhost:3000`
- Core API & Swagger UI: `http://localhost:4000/api/v1/docs`
- OpenAPI 3.1 JSON: `http://localhost:4000/api/v1/openapi.json`

### Option B: Standalone Local Dev (Zero External Services Needed)
```bash
# Terminal 1: FastAPI Inference & RAG Gateway
cd services/inference-gateway
uvicorn app.main:app --port 8000

# Terminal 2: Express Core API
npm --prefix services/core-api run dev

# Terminal 3: Next.js Frontend
npm --prefix services/frontend run dev
```

## Seeded Synthetic Demo Accounts (Password: `DemoPass123!`)
| Role | Email | Organization |
| --- | --- | --- |
| Organization Owner | `owner@acme.demo` | Acme AI Corp (Tenant A) |
| AI Builder | `builder@acme.demo` | Acme AI Corp (Tenant A) |
| Workflow Operator | `operator@acme.demo` | Acme AI Corp (Tenant A) |
| Compliance Auditor | `auditor@acme.demo` | Acme AI Corp (Tenant A) |
| Platform Administrator | `admin@agentsphere.demo` | Platform-wide (metadata only) |
| Isolated Tenant B Owner | `owner@globex.demo` | Globex Research (Tenant B) |

## Verification Commands
```bash
# Core API typecheck, tests & build
npm --prefix services/core-api run typecheck
npm --prefix services/core-api test
npm --prefix services/core-api run build

# FastAPI Inference & RAG tests
pytest services/inference-gateway/tests -v

# Prompt regression evaluation suite
python evals/run_evals.py

# Incident simulations (Assessment 15)
npm --prefix services/core-api run incidents:run

# Next.js frontend lint, typecheck, unit tests & production build
npm --prefix services/frontend run lint
npm --prefix services/frontend run typecheck
npm --prefix services/frontend test
npm --prefix services/frontend run build
```

## Documentation Index
- [System Architecture](docs/architecture/system-architecture.md)
- [Database Design & RLS](docs/architecture/database-design.md)
- [Security & Tenant Isolation](docs/architecture/security-architecture.md)
- [Mermaid Architecture Diagrams](docs/diagrams/system-context.mmd)
- [15 Mandatory Assessments Evidence](docs/assessments/assessments-summary.md)
- [5 Incident Simulation RCAs](docs/incidents/incident-reports.md)
- [Architecture Decision Records (ADRs)](docs/decisions/ADRs.md)
- [Deployment & Zero-Cost Runbook](docs/deployment/local-setup.md)
- [Testing & Security Verification Report](docs/testing/test-results.md)
