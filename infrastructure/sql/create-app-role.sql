-- HomeStock — Least-Privilege PostgreSQL Application Role Setup (Gate B)
-- Run ONCE as a database superuser / owner against the target database.
-- Replace '<STRONG_GENERATED_PASSWORD>' via your secret manager before running.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'homestock_app') THEN
    CREATE ROLE homestock_app WITH LOGIN PASSWORD '<STRONG_GENERATED_PASSWORD>'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

-- Allow connecting and using public schema only (no CREATE privilege)
GRANT CONNECT ON DATABASE homestock TO homestock_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO homestock_app;

-- DML-only permissions on existing tables
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO homestock_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO homestock_app;

-- Audit logs and inventory movements are strictly append-only for the app role
REVOKE UPDATE, DELETE ON TABLE audit_logs FROM homestock_app;
REVOKE UPDATE, DELETE ON TABLE inventory_movements FROM homestock_app;

-- Ensure future migrations run by the migration owner grant DML automatically.
-- Run this script AS the same migration owner role that executes `bun run db:migrate`.
-- Omitting FOR ROLE defaults automatically to the executing role (CURRENT_USER).
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO homestock_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO homestock_app;
