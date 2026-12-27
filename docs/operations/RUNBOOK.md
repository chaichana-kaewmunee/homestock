# HomeStock — Staging Deployment, Monitoring & Recovery Runbook (Gates B & C)

## 1. Gate B — Staging / Production Deployment Checklist

### Required Environment Variables
| Variable | Staging / Production Value | Notes |
|---|---|---|
| `NODE_ENV` | `production` | Enables fail-fast secret validation, HSTS, hides error stacks |
| `DATABASE_URL` | `postgresql://homestock_app:<SECRET>@<DB_HOST>:5432/homestock?sslmode=require` | Must use DML-only role from `infrastructure/sql/create-app-role.sql` |
| `SESSION_SECRET` | Random 64-byte hex (`openssl rand -hex 32`) | Must be `>= 32` chars; never reuse dev/test secrets |
| `WEB_ORIGIN` | `https://homestock.example.com` | Exact HTTPS origin (used by CSRF & WS Origin checks) |
| `CORS_ORIGINS` | `https://homestock.example.com` | Comma-separated allowlist |
| `COOKIE_SECURE` | `true` | Cannot be `false` in production |
| `COOKIE_SAME_SITE` | `lax` (or `strict`) | `HttpOnly` always enforced |
| `ENABLE_OPENAPI` | `false` | Disabled automatically in production |
| `TRUST_PROXY` | `true` (ONLY behind controlled reverse proxy) | Keep `false` if exposed directly |
| `TRUST_PROXY_HOPS` | Exact proxy hop count (`1` for Nginx only, `2` for CDN → Nginx) | Prevents `X-Forwarded-For` spoofing |

### Least-Privilege Database Setup
```bash
# 1. Run migrations using migration owner credentials (NOT homestock_app)
bun run db:migrate

# 2. Create/update least-privilege DML-only role (audit_logs & inventory_movements are append-only)
psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 -f infrastructure/sql/create-app-role.sql
```

### Reverse Proxy & TLS Verification
Use [nginx.prod.conf](file:///c:/Projects/homestock/infrastructure/docker/nginx.prod.conf) and verify after deploy:
```bash
curl -fsS -I https://homestock.example.com/health
curl -s -o /dev/null -w "%{http_code}\n" https://homestock.example.com/openapi   # Expect: 404
curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  -H "Content-Type: application/json" \
  -H "Content-Length: 2097152" \
  -H "Origin: https://homestock.example.com" \
  -d '{}' https://homestock.example.com/api/auth/login                          # Expect: 413
```

---

## 2. Gate C — Monitoring, Alerting & SLO Thresholds

| Signal | Probe / Metric | Alert Threshold | Severity |
|---|---|---|---|
| **API Liveness** | `GET /health` | Non-200 for `>= 2` consecutive checks (30s) | Critical |
| **API + DB Readiness** | `GET /ready` | Non-200 or `database !== "connected"` | Critical |
| **Error Rate (5xx)** | Reverse proxy / structured JSON logs | `5xx > 1%` over 5 minutes | High |
| **Latency** | Reverse proxy / `k6` | `p95 > 500ms` or `p99 > 1000ms` | Medium |
| **Notification Worker** | `GET /ready` → `worker.failed` / `worker.pending` | `failed > 0` or `pending > 100` for 15 minutes | Medium |
| **PostgreSQL Storage** | DB volume utilization | `> 80%` used | High |
| **Certificate Expiry** | TLS monitor | `< 14` days remaining | High |

### Load Testing (`k6`)
```bash
k6 run \
  -e BASE_URL=https://staging.homestock.example.com \
  -e TEST_EMAIL=loadtest@example.com \
  -e TEST_PASSWORD='<TEST_PASSWORD>' \
  infrastructure/scripts/k6-load-test.js
```

---

## 3. Encrypted Backup & Recovery Procedure

### Daily Automated Backup (Cron / Cloud Job)
```bash
TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
pg_dump --format=custom --no-owner --no-privileges "$SOURCE_DB_URL" \
  | age -r "$BACKUP_PUBLIC_KEY" -o "/backups/homestock-${TIMESTAMP}.dump.age"
```

### Restore & Recovery (RTO target: < 30 min)
1. Provision a clean PostgreSQL 16 database (`homestock_recovery`).
2. Decrypt backup artifact:
   ```bash
   age -d -i "$BACKUP_PRIVATE_KEY" "/backups/homestock-${TIMESTAMP}.dump.age" > /tmp/restore.dump
   ```
3. Restore with `pg_restore`:
   ```bash
   pg_restore --no-owner --no-privileges --clean --if-exists -d "$RECOVERY_DB_URL" /tmp/restore.dump
   rm -f /tmp/restore.dump
   ```
4. Verify table row counts, composite FKs, and CHECK constraints using `infrastructure/scripts/verify-backup-restore.sh` before switching `DATABASE_URL` and restarting API containers.
5. Note: When scaling beyond **1 API instance**, replace `InMemoryRateLimiter` and `HouseholdWsHub` with a shared **Redis** backend prior to adding replicas.
