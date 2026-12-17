# Contributing to AgentSphere

1. Never commit `.env` files, API keys, or real customer data. Use synthetic data exclusively.
2. All tenant-owned queries and endpoints must enforce server-side membership validation (`requireTenant`) and RBAC (`requireRoles`).
3. Never mutate published prompt versions; create a new version or use rollback.
4. Run all verification gates before opening a pull request:
   - `npm --prefix services/core-api run typecheck && npm --prefix services/core-api test`
   - `pytest services/inference-gateway/tests -v`
   - `python evals/run_evals.py`
   - `npm --prefix services/frontend run lint && npm --prefix services/frontend run build`
