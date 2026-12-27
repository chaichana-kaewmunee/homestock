# OWASP Top 10:2021 Security Checklist

| Area | Control Implemented | Status |
|---|---|---|
| A01 Broken Access Control | Centralized `AuthorizationService` (Owner/Admin/Member matrix), composite FKs for tenant isolation, `404` on cross-tenant lookup, `.for("update")` row lock preventing dual-owner write-skew (`AUD-BUG-01`), removed-member WebSocket eviction (`SEC-02`) | **PASS** (unit + PG16 + E2E) |
| A02 Cryptographic Failures | Argon2id password hashing (`Bun.password`), 32-byte CSPRNG tokens, SHA-256 token hashes in DB, `HttpOnly`/`SameSite`/`Secure` cookies | **PASS** (unit + API + E2E) |
| A03 Injection | Drizzle ORM parameterized queries only, strict `sortBy` allowlist, Zod v4 validation on all inputs, zero unsafe DOM sinks in React | **PASS** (unit + PG16 + static scan) |
| A04 Insecure Design | Threat model documented, atomic single-use invitation claim, row-locked quantity adjustments, `LEFT JOIN` per-member notification preferences (`AUD-BUG-02`) | **PASS** (PG16 concurrency + E2E) |
| A05 Security Misconfiguration | Fail-fast production env validation, CORS allowlist, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `HSTS`, non-root Dockerfiles (`USER bun`, `nginx-unprivileged`) | **PASS** (security tests + Dockerfiles) |
| A06 Vulnerable Components | Locked dependencies via `bun.lock`; `bun audit` verified **0 vulnerabilities** | **PASS** (`bun audit`) |
| A07 Auth & Session Failures | Session rotation on login & password change, logout-all revocation, real socket IP (`server.requestIP`) + validated `TRUST_PROXY_HOPS` rate limiting (`AUD-SEC-01`), CSRF Origin + `X-Requested-With` enforcement | **PASS** (security + API + E2E) |
| A08 Software & Data Integrity | Immutable `inventory_movements` ledger, append-only `audit_logs`, Drizzle SQL migrations, `pg_dump`/`pg_restore` verification | **PASS** (PG16 + CI) |
| A09 Logging & Monitoring | Structured JSON logger & audit logs with recursive secret redaction (`password`, `token`, `cookie`, `authorization`, `x-api-key`), `X-Request-Id` | **PASS** (security tests) |
| A10 SSRF | API makes zero outbound user-supplied HTTP requests | **NOT APPLICABLE** |
