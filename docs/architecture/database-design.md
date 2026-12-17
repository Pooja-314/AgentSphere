# Database Architecture & Multi-Tenant Data Model

## 1. Schema Summary (`services/core-api/prisma/schema.prisma`)
33 normalized PostgreSQL tables with UUID primary keys, timestamps, explicit enums, soft deletion where justified (`users`, `organizations`, `agents`, `prompts`, `knowledge_sources`, `documents`, `workflow_definitions`), and query indexes:

- **Identity & Tenancy**: `users`, `organizations`, `organization_members`, `invitations`, `refresh_tokens`
- **Agents & Prompt Governance**: `agents`, `agent_versions`, `prompts`, `prompt_versions`, `release_records`
- **Tool Security & Secrets**: `tool_registry`, `tool_permissions`, `encrypted_secrets`
- **Knowledge & RAG**: `knowledge_sources`, `documents`, `document_chunks`, `ingestion_jobs`
- **Workflows**: `workflow_definitions`, `workflow_versions`, `workflow_steps`
- **Orchestration & Approvals**: `executions`, `execution_steps`, `execution_events`, `approval_requests`, `approval_events`
- **Providers, Quotas & Billing**: `model_providers`, `provider_configurations`, `token_usage`, `usage_quotas`, `subscriptions`, `billing_records`
- **Security & Audit**: `api_keys`, `audit_logs`

## 2. Tenant Isolation & Concurrency Controls
1. **Composite Tenant-Aware Foreign Keys**: Core tenant entities declare `@@unique([id, organizationId])` so child tables (e.g., `AgentVersion`, `Document`, `ExecutionStep`, `ApprovalRequest`) reference `(parentId, organizationId)`—making cross-tenant foreign-key linking structurally impossible at the database layer.
2. **PostgreSQL Row-Level Security (RLS)**: `services/core-api/prisma/rls_policies.sql` enables RLS on all 26 tenant-scoped tables, enforcing `organization_id = current_setting('app.current_tenant_id', true)::uuid` inside `withTenantTransaction`.
3. **Concurrency-Safe Accounting & Approvals**: Quota reservations (`quota:<orgId>`) and human approvals (`approval:<id>`) execute under serialized locks/transactions so concurrent requests cannot bypass daily execution/spend limits or double-execute approved side effects.
