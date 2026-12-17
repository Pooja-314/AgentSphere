#!/bin/sh
# Local Docker only (docker-entrypoint-initdb.d, first start of an empty volume).
# Creates the runtime RLS role; password comes from the environment, never from this file.
# Grants and policies are applied later by services/core-api/prisma/rls_neon.sql.
# No `set -u`: the entrypoint sources this file when it is not executable (e.g. Windows checkout).
if [ -z "${AGENTSPHERE_APP_DB_PASSWORD:-}" ]; then
  echo "AGENTSPHERE_APP_DB_PASSWORD must be set" >&2
  exit 1
fi
psql -v ON_ERROR_STOP=1 -v app_pw="$AGENTSPHERE_APP_DB_PASSWORD" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
SELECT format('CREATE ROLE agentsphere_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT', :'app_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agentsphere_app') \gexec
GRANT CONNECT ON DATABASE :"DBNAME" TO agentsphere_app;
SQL
