#!/usr/bin/env bash
set -euo pipefail
umask 077

# HomeStock — Scheduled Encrypted PostgreSQL Backup Script (Gate B)
# Required env:
#   SOURCE_DB_URL     - PostgreSQL connection string
#   BACKUP_PUBLIC_KEY - age recipient public key (required unless BACKUP_ALLOW_UNENCRYPTED=true)
# Optional env:
#   BACKUP_DIR               - Local directory to write backups (default: /backups)
#   BACKUP_RETENTION_DAYS    - Local retention in days (default: 14)
#   BACKUP_ALLOW_UNENCRYPTED - Set "true" only for disposable local testing

: "${SOURCE_DB_URL:?SOURCE_DB_URL is required}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RAW_DUMP="${BACKUP_DIR}/homestock-${TIMESTAMP}.dump"
ENC_DUMP="${RAW_DUMP}.age"

if [[ -z "${BACKUP_PUBLIC_KEY:-}" && "${BACKUP_ALLOW_UNENCRYPTED:-false}" != "true" ]]; then
  echo "ERROR: BACKUP_PUBLIC_KEY is required (set BACKUP_ALLOW_UNENCRYPTED=true only for local testing)" >&2
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

cleanup() {
  local status=$?
  if [[ -n "${BACKUP_PUBLIC_KEY:-}" && -f "${RAW_DUMP}" ]]; then
    rm -f "${RAW_DUMP}"
  fi
  if [[ "${status}" -ne 0 && -f "${ENC_DUMP}" ]]; then
    rm -f "${ENC_DUMP}"
  fi
}
trap cleanup EXIT

echo "[$(date -u +%FT%TZ)] Creating custom-format pg_dump..."
pg_dump --format=custom --no-owner --no-privileges --file="${RAW_DUMP}" "${SOURCE_DB_URL}"

echo "[$(date -u +%FT%TZ)] Verifying archive TOC integrity..."
pg_restore --list "${RAW_DUMP}" > /dev/null

FINAL_FILE="${RAW_DUMP}"
if [[ -n "${BACKUP_PUBLIC_KEY:-}" ]]; then
  echo "[$(date -u +%FT%TZ)] Encrypting backup with age..."
  age -r "${BACKUP_PUBLIC_KEY}" -o "${ENC_DUMP}" "${RAW_DUMP}"
  rm -f "${RAW_DUMP}"
  FINAL_FILE="${ENC_DUMP}"
fi

SIZE_BYTES="$(wc -c < "${FINAL_FILE}")"
if [[ "${SIZE_BYTES}" -le 0 ]]; then
  echo "ERROR: backup artifact is empty: ${FINAL_FILE}" >&2
  exit 1
fi

echo "[$(date -u +%FT%TZ)] Pruning backups older than ${BACKUP_RETENTION_DAYS} days..."
find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'homestock-*.dump*' -mtime +"${BACKUP_RETENTION_DAYS}" -delete

echo "[$(date -u +%FT%TZ)] Backup complete: ${FINAL_FILE} (${SIZE_BYTES} bytes)"
