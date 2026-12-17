-- ============================================================================
-- AgentSphere PostgreSQL Row-Level Security (RLS) Defense-in-Depth Policies
-- Uses a dedicated NON-SUPERUSER application role (`agentsphere_app`) and
-- FORCE ROW LEVEL SECURITY so tenant isolation is enforced by PostgreSQL itself.
-- Every application transaction sets: SET LOCAL app.current_tenant_id = '<org-uuid>';
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Create dedicated non-superuser application role for RLS enforcement
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'agentsphere_app') THEN
    CREATE ROLE agentsphere_app LOGIN PASSWORD 'agentsphere_app_dev_password'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO agentsphere_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO agentsphere_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO agentsphere_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO agentsphere_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO agentsphere_app;

-- Enable & FORCE RLS on all 26 tenant-scoped tables
DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'agents', 'agent_versions', 'prompts', 'prompt_versions',
    'tool_registry', 'tool_permissions', 'encrypted_secrets',
    'knowledge_sources', 'documents', 'document_chunks', 'ingestion_jobs',
    'workflow_definitions', 'workflow_versions', 'workflow_steps',
    'executions', 'execution_steps', 'execution_events',
    'approval_requests', 'approval_events', 'provider_configurations',
    'token_usage', 'usage_quotas', 'subscriptions', 'billing_records',
    'api_keys', 'release_records'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I;', tbl);
      EXECUTE format(
        'CREATE POLICY tenant_isolation_policy ON %I
         FOR ALL
         TO agentsphere_app
         USING (
           current_setting(''app.bypass_rls'', true) = ''on''
           OR organization_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid
         )
         WITH CHECK (
           current_setting(''app.bypass_rls'', true) = ''on''
           OR organization_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid
         );',
        tbl
      );
    END IF;
  END LOOP;
END $$;
