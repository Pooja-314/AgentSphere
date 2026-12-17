# Complete Database ER Diagram & Service Ownership

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : has
  USERS ||--o{ ORGANIZATION_MEMBERS : belongs_to
  USERS ||--o{ REFRESH_TOKENS : owns
  ORGANIZATIONS ||--o{ INVITATIONS : sends
  ORGANIZATIONS ||--o{ AGENTS : owns
  AGENTS ||--o{ AGENT_VERSIONS : snapshots
  ORGANIZATIONS ||--o{ PROMPTS : owns
  PROMPTS ||--o{ PROMPT_VERSIONS : versions
  ORGANIZATIONS ||--o{ TOOL_REGISTRY : registers
  AGENTS ||--o{ TOOL_PERMISSIONS : granted
  TOOL_REGISTRY ||--o{ TOOL_PERMISSIONS : governs
  ORGANIZATIONS ||--o{ ENCRYPTED_SECRETS : encrypts
  ORGANIZATIONS ||--o{ KNOWLEDGE_SOURCES : owns
  KNOWLEDGE_SOURCES ||--o{ DOCUMENTS : contains
  DOCUMENTS ||--o{ DOCUMENT_CHUNKS : splits_into
  DOCUMENTS ||--o{ INGESTION_JOBS : tracks
  ORGANIZATIONS ||--o{ WORKFLOW_DEFINITIONS : defines
  WORKFLOW_DEFINITIONS ||--o{ WORKFLOW_VERSIONS : versions
  WORKFLOW_DEFINITIONS ||--o{ WORKFLOW_STEPS : sequences
  AGENTS ||--o{ EXECUTIONS : runs
  EXECUTIONS ||--o{ EXECUTION_STEPS : records
  EXECUTIONS ||--o{ EXECUTION_EVENTS : logs
  EXECUTIONS ||--o{ APPROVAL_REQUESTS : pauses_for
  APPROVAL_REQUESTS ||--o{ APPROVAL_EVENTS : audits
  MODEL_PROVIDERS ||--o{ PROVIDER_CONFIGURATIONS : configured_by
  ORGANIZATIONS ||--o{ TOKEN_USAGE : tracks
  ORGANIZATIONS ||--|| USAGE_QUOTAS : enforces
  ORGANIZATIONS ||--|| SUBSCRIPTIONS : simulates
  ORGANIZATIONS ||--o{ BILLING_RECORDS : invoices
  ORGANIZATIONS ||--o{ API_KEYS : issues
  ORGANIZATIONS ||--o{ AUDIT_LOGS : audits
  ORGANIZATIONS ||--o{ RELEASE_RECORDS : releases
```

## Entity Ownership Matrix
- **Core API (PostgreSQL)**: Authoritative owner of all 33 entities above.
- **Inference Gateway (Qdrant)**: Derived vector index (`agentsphere_chunks`) keyed by `(tenant_id, document_id, chunk_id)`; deterministically re-indexable from PostgreSQL at any time.
- **Worker (Redis/BullMQ)**: Ephemeral durable job queues (`agentsphere-ingestion`, `agentsphere-executions`) carrying `tenantId` + idempotent `jobId`.
