# Backup & Restore Procedure

## Backup (PostgreSQL 16)

```bash
pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" > homestock_$(date +%Y%m%d_%H%M%S).dump
```

## Restore Verification (Mandatory)

A backup is **not** considered verified until it has been restored to an isolated temporary database and queried:

```bash
createdb homestock_restore_test
pg_restore --no-owner --no-acl --dbname="postgresql://homestock:homestock_dev_password@localhost:5432/homestock_restore_test" homestock_YYYYMMDD_HHMMSS.dump
psql "postgresql://homestock:homestock_dev_password@localhost:5432/homestock_restore_test" -c "SELECT count(*) FROM households;"
dropdb homestock_restore_test
```

## Status

- Live PostgreSQL backup/restore execution is **NOT TESTED** in this environment because Docker daemon access was blocked by the sandbox and `psql` is not installed locally.
