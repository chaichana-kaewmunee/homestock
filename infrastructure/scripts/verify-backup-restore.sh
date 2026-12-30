#!/usr/bin/env bash
set -euo pipefail

# HomeStock — Automated PostgreSQL Backup & Restore Verification
# Verifies: pg_dump -> pg_restore into fresh temp DB -> row counts -> FK/CHECK constraints -> cleanup

SOURCE_DB_URL="${SOURCE_DB_URL:-postgresql://homestock:homestock_test_password@localhost:5432/homestock_test}"
ADMIN_DB_URL="${ADMIN_DB_URL:-postgresql://homestock:homestock_test_password@localhost:5432/postgres}"
RESTORE_DB_NAME="homestock_restore_verify_$(date +%s)"
RESTORE_DB_URL="$(echo "$SOURCE_DB_URL" | sed -E "s|/[^/?]+(\?.*)?$|/${RESTORE_DB_NAME}\1|")"
DUMP_FILE="$(mktemp /tmp/homestock_backup.XXXXXX)"

cleanup() {
  rm -f "$DUMP_FILE"
  psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${RESTORE_DB_NAME}\";" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "1) Creating custom-format backup from source DB..."
pg_dump --format=custom --no-owner --no-acl "$SOURCE_DB_URL" -f "$DUMP_FILE"
test -s "$DUMP_FILE"
echo "   Backup created: $(wc -c < "$DUMP_FILE") bytes"

echo "2) Verifying backup archive table of contents..."
pg_restore --list "$DUMP_FILE" >/dev/null
echo "   Backup archive TOC verified."

echo "3) Creating fresh temporary restore database: ${RESTORE_DB_NAME}"
psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${RESTORE_DB_NAME}\";"

echo "4) Restoring backup into fresh database..."
pg_restore --no-owner --no-acl --exit-on-error --dbname="$RESTORE_DB_URL" "$DUMP_FILE"
echo "   Restore completed successfully."

echo "5) Comparing table counts & row counts..."
TABLES=(
  users sessions households household_members invitations
  categories inventory_items inventory_movements
  notifications notification_reads notification_preferences notification_jobs
  shopping_list_items audit_logs idempotency_keys password_reset_tokens
  email_verification_tokens
)

src_table_total=$(psql "$SOURCE_DB_URL" -t -A -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public';")
dst_table_total=$(psql "$RESTORE_DB_URL" -t -A -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public';")
echo "   public table count: source=${src_table_total} restored=${dst_table_total}"
if [ "$src_table_total" != "$dst_table_total" ]; then
  echo "ERROR: Public table count mismatch!" >&2
  exit 1
fi

for tbl in "${TABLES[@]}"; do
  src_count=$(psql "$SOURCE_DB_URL" -t -A -c "SELECT count(*) FROM public.\"${tbl}\";")
  dst_count=$(psql "$RESTORE_DB_URL" -t -A -c "SELECT count(*) FROM public.\"${tbl}\";")
  echo "   ${tbl}: source=${src_count} restored=${dst_count}"
  if [ "$src_count" != "$dst_count" ]; then
    echo "ERROR: Row count mismatch for table ${tbl}!" >&2
    exit 1
  fi
done

echo "6) Verifying FK and CHECK constraints match..."
src_fk=$(psql "$SOURCE_DB_URL" -t -A -c "SELECT count(*) FROM pg_constraint WHERE contype IN ('f','c','u');")
dst_fk=$(psql "$RESTORE_DB_URL" -t -A -c "SELECT count(*) FROM pg_constraint WHERE contype IN ('f','c','u');")
echo "   constraints (f/c/u): source=${src_fk} restored=${dst_fk}"
if [ "$src_fk" != "$dst_fk" ]; then
  echo "ERROR: Constraint count mismatch!" >&2
  exit 1
fi

echo "BACKUP & RESTORE VERIFICATION PASSED!"
