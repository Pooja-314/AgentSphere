-- ============================================================================
-- AgentSphere Row-Level Security (RLS) + least-privilege grants
-- Single source of truth for every environment (Neon, CI, local Docker).
--
-- PREREQUISITES:
--   1. Role `agentsphere_app` exists (Neon Console -> Roles; locally created by
--      infra/postgres/01-create-app-role.sh). It must be non-superuser, no BYPASSRLS,
--      and own no tables. This script never creates roles or sets passwords.
--   2. Migrations applied as the owner role:  npx prisma migrate deploy   (DIRECT_URL)
--   3. Run this file as the owner role (neondb_owner on Neon), direct endpoint:
--        psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f services/core-api/prisma/rls_neon.sql
--
-- Idempotent and atomic: everything runs in one transaction; any failed check rolls back.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Verify `agentsphere_app` exists, is not a superuser, cannot bypass RLS and owns no tables
DO $$
DECLARE
  r RECORD;
BEGIN
  SELECT rolname, rolsuper, rolbypassrls INTO r
  FROM pg_catalog.pg_roles
  WHERE rolname = 'agentsphere_app';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Role agentsphere_app does not exist. Create it first (Neon Console -> Roles).';
  END IF;
  IF r.rolsuper THEN
    RAISE EXCEPTION 'Security violation: agentsphere_app must NOT be a superuser.';
  END IF;
  IF r.rolbypassrls THEN
    RAISE EXCEPTION 'Security violation: agentsphere_app must NOT have BYPASSRLS.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE relnamespace = 'public'::regnamespace AND relowner = 'agentsphere_app'::regrole
  ) THEN
    RAISE EXCEPTION 'Security violation: agentsphere_app must NOT own objects in schema public.';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- Grants: start from zero, then grant table by table. Re-running this script also
-- removes any broader grant made by earlier versions (ALL TABLES, _prisma_migrations,
-- default privileges for future tables).
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO agentsphere_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM agentsphere_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM agentsphere_app;
-- No future-table grants: a new table gets runtime access only when added to this script.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM agentsphere_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM agentsphere_app;
-- `_prisma_migrations` intentionally gets nothing: migrations run only as the owner role.

-- Non-tenant (global) tables the Core API needs at runtime. They have no organization_id
-- (or a nullable one), so they are protected by application authorization, not RLS:
--   users, organization_members, invitations, refresh_tokens — login, membership & token rotation
--   organizations   — tenant directory, read at startup to hydrate each tenant inside its RLS context
--   model_providers — global provider catalog (upserted at bootstrap)
--   audit_logs      — append-only: INSERT + SELECT, no UPDATE/DELETE (tamper resistance)
-- The runtime never deletes these rows, so no DELETE is granted.
GRANT SELECT, INSERT, UPDATE ON
  users, organizations, organization_members, invitations, refresh_tokens, model_providers
  TO agentsphere_app;
GRANT SELECT, INSERT ON audit_logs TO agentsphere_app;

-- ----------------------------------------------------------------------------
-- Enable & FORCE RLS + strict tenant policy + DML grant on all 27 tenant-scoped tables
-- - `tenant_isolation_policy` scopes `agentsphere_app` to app.current_tenant_id. No bypass clause.
-- - `owner_admin_policy` allows only the migration/table owner (CURRENT_USER, e.g. neondb_owner).
-- ----------------------------------------------------------------------------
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
    'api_keys', 'release_records', 'document_vectors'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) THEN
      RAISE EXCEPTION 'Tenant table % is missing. Run prisma migrate deploy first.', tbl;
    END IF;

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

    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO agentsphere_app;', tbl);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- Post-conditions (abort + roll back on any violation)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF (
    SELECT count(*) FROM pg_catalog.pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
      AND relrowsecurity AND relforcerowsecurity
  ) < 27 THEN
    RAISE EXCEPTION 'Expected ENABLE + FORCE RLS on at least 27 tenant tables.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND (coalesce(qual, '') ILIKE '%bypass%' OR coalesce(with_check, '') ILIKE '%bypass%')
  ) THEN
    RAISE EXCEPTION 'Security violation: an RLS policy contains a bypass clause.';
  END IF;

  IF to_regclass('public._prisma_migrations') IS NOT NULL
     AND has_table_privilege('agentsphere_app', 'public._prisma_migrations',
                             'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
    RAISE EXCEPTION 'Security violation: agentsphere_app has privileges on _prisma_migrations.';
  END IF;
END $$;

COMMIT;
