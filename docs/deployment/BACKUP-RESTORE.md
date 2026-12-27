# Backup & Restore Procedure

## Automated Verification Script

Run against any non-production PostgreSQL 16 database:

```bash
SOURCE_DB_URL="postgresql://homestock:homestock_test_password@localhost:55432/homestock_test" \
ADMIN_DB_URL="postgresql://homestock:homestock_test_password@localhost:55432/postgres" \
bash infrastructure/scripts/verify-backup-restore.sh
```

## Latest Verified Result

- **Environment**: `homestock-postgres-test` (`postgres:16-alpine`)
- **Backup Size**: `47545 bytes` (`pg_dump --format=custom --no-owner --no-acl`)
- **Archive TOC Check**: `pg_restore --list` succeeded
- **Fresh DB Restore**: `pg_restore --exit-on-error` succeeded into isolated temp DB
- **Row Count Check**: All 13 tables matched (`audit_logs: source=34 restored=34`)
- **Constraints Check (`f`/`c`/`u`)**: `source=96 restored=96`
- **Status**: **PASS**
