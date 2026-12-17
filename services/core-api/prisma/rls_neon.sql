-- ============================================================================
-- AgentSphere Neon PostgreSQL Row-Level Security (RLS) Setup
--
-- PREREQUISITE (Neon Console / Neon API — neondb_owner does NOT have CREATEROLE):
--   1. In Neon Console -> Roles, create role: `agentsphere_app`
--      (non-superuser, no BYPASSRLS, not a table owner).
--   2. Run `DATABASE_URL="$DIRECT_URL" npx prisma migrate deploy` as `neondb_owner`.
--   3. Execute this file as `neondb_owner` against the Neon DIRECT endpoint:
--        psql "$DIRECT_URL" -f services/core-api/prisma/rls_neon.sql
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Verify `agentsphere_app` exists and does NOT have SUPERUSER or BYPASSRLS
DO $$
DECLARE
  r RECORD;
BEGIN
  SELECT rolname, rolsuper, rolbypassrls INTO r
  FROM pg_catalog.pg_roles
  WHERE rolname = 'agentsphere_app';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Role agentsphere_app does not exist. Create it first in Neon Console -> Roles.';
  END IF;
  IF r.rolsuper THEN
    RAISE EXCEPTION 'Security violation: agentsphere_app must NOT be a superuser.';
  END IF;
  IF r.rolbypassrls THEN
    RAISE EXCEPTION 'Security violation: agentsphere_app must NOT have BYPASSRLS.';
  END IF;
END $$;

-- Least-privilege grants to application role (never table ownership, never DDL)
GRANT USAGE ON SCHEMA public TO agentsphere_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO agentsphere_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO agentsphere_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO agentsphere_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO agentsphere_app;

-- Enable & FORCE RLS on all 26 tenant-scoped tables
-- - `tenant_isolation_policy` strictly scopes `agentsphere_app` with NO bypass clause.
-- - `owner_admin_policy` allows only the migration/table owner (`CURRENT_USER`, e.g. neondb_owner)
--   to run migrations and bootstrap hydration via DIRECT_URL.
DO $$
DECLARE
  tbl TEXT;
  owner_role TEXT := current_user;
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
           organization_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid
         )
         WITH CHECK (
           organization_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid
         );',
        tbl
      );

      EXECUTE format('DROP POLICY IF EXISTS owner_admin_policy ON %I;', tbl);
      EXECUTE format(
        'CREATE POLICY owner_admin_policy ON %I
         FOR ALL
         TO %I
         USING (true)
         WITH CHECK (true);',
        tbl,
        owner_role
      );
    END IF;
  END LOOP;
END $$;
