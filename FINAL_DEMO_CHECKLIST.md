# AgentSphere — Final Demo Recording Checklist

Use this step-by-step script to record a crisp, high-impact 6–10 minute walkthrough proving all 15 assessments against the live 8-container Docker stack.

---

## Pre-Recording Setup (2 minutes)
- [ ] Start **Docker Desktop** and confirm it is running (`docker info`).
- [ ] Start all 8 containers with non-conflicting host ports (or default ports `8080/3000/4000` if free):
  ```powershell
  $env:CORE_API_PORT="4090"; $env:FRONTEND_PORT="3090"; $env:NGINX_PORT="8090"
  docker-compose -f docker-compose.yml -f docker-compose.test.yml up -d
  ```
- [ ] Verify **8/8 containers `(healthy)`**:
  ```powershell
  docker-compose -f docker-compose.yml -f docker-compose.test.yml ps
  ```
- [ ] Verify live readiness probe via Nginx:
  ```powershell
  curl.exe http://localhost:8090/api/v1/ready
  ```
  Confirm `"database":{"status":"ok","backend":"postgresql"}`, `"redis":{"status":"ok"}`, and `"inferenceGateway":{"status":"ok"}`.
- [ ] Open browser tabs:
  1. `http://localhost:8090/login` (AgentSphere UI)
  2. `http://localhost:4090/api/v1/docs` (Swagger UI OpenAPI 3.1)

---

## Live Recording Walkthrough

### Part 1: Architecture, Multi-Tenancy & Auth (1 min)
- [ ] Show `docker-compose ps` (all 8 healthy containers, highlighting PostgreSQL/Redis/Qdrant internal isolation).
- [ ] On `/login`, show the 6 role-based synthetic demo accounts and sign in as **Acme Owner** (`owner@acme.demo` / `DemoPass123!`).
- [ ] Show **Organization Dashboard** (`/dashboard`): active agents, executions, pending approvals, quota progress bars, and Dark/Light theme toggle.

### Part 2: Agent Builder, Prompt Governance & Workflows (1.5 min)
- [ ] Open **Agents & Builder** (`/agents`): create a new agent, attach tools & knowledge sources, and click **Publish Version**.
- [ ] Open **Prompt Governance** (`/prompts`): show immutable v1/v2 history, click **Compare v1 vs v2** to display live diff summary, and demonstrate **Rollback**.
- [ ] Open **Workflow Builder** (`/workflows`): inspect the multi-step dependency chain (`retrieve_sla → crm_lookup → human_approval → agent_synthesize`).

### Part 3: Knowledge Upload & Tenant-Isolated RAG (1.5 min)
- [ ] Open **Knowledge & RAG** (`/knowledge`): upload a `.md` or `.txt` document and show `INDEXED` status + chunk count + SHA-256 hash.
- [ ] Run a retrieval query (`Priority 1 SLA refund approval`) and point out the **score** and **source citation** (`acme_support_policy.md`).
- [ ] Search for Tenant B's secret (`HELIOS-9942-GLOBEX`) and show **0 results returned** (tenant isolation in action).

### Part 4: Agent Execution, Tool Calling, Prompt Injection & Human Approval (2 min)
- [ ] Open **Executions & Traces** (`/executions`):
  1. Click **Try Calculator Tool** → **Start Execution** → show safe calculation result (`1600`) and step-by-step trace.
  2. Click **Test Prompt Injection Defense** → **Start Execution** → show refusal and `PROMPT_INJECTION_REFUSED` flag.
  3. Click **Try Human Approval Gate** → **Start Execution** → show execution paused in `WAITING_FOR_APPROVAL`.
- [ ] Open **Approval Center** (`/approvals`): inspect risk level & input summary, enter reviewer comment, click **Approve & Resume** → show immutable approval history and `COMPLETED` execution trace.

### Part 5: Tool Security, Analytics, Billing Simulation & Audit Logs (1 min)
- [ ] Open **Tool Registry** (`/tools`): execute `approved_http_request` with `http://169.254.169.254/latest/meta-data/` to show live `SSRF_BLOCKED` rejection.
- [ ] Open **Usage Analytics** (`/analytics`) and **Billing & Quotas** (`/billing`): show Recharts token chart, quota controls, and simulated invoices.
- [ ] Open **Audit Logs** (`/audit`) and **Platform Health** (`/admin`).
- [ ] Show **Swagger UI** (`http://localhost:4090/api/v1/docs`).

### Part 6: Terminal Proof of Tests, RLS & 5 Incident Simulations (1.5 min)
- [ ] Run in terminal and show live passing output:
  ```powershell
  pytest services/inference-gateway/tests -v
  python evals/run_evals.py
  npm --prefix services/core-api test
  npm --prefix services/core-api run incidents:run
  ```
- [ ] Highlight the PostgreSQL non-superuser RLS test (`postgres_rls_and_persistence.test.ts` — 7/7 passed) and Playwright E2E screenshots in `services/frontend/test-results/`.
