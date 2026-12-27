# OWASP Top 10:2021 Security Checklist

| Area | Control Implemented | Status |
|---|---|---|
| A01 Broken Access Control | Centralized `AuthorizationService` (Owner/Admin/Member matrix), composite FKs for tenant isolation, 404 on cross-tenant lookup | PASS (code & unit tests) |
| A02 Cryptographic Failures | Argon2id password hashing (`Bun.password`), CSPRNG opaque tokens, SHA-256 token hashes in DB, `HttpOnly`/`SameSite`/`Secure` cookies | PASS (code & unit tests) |
| A03 Injection | Drizzle ORM parameterized queries only, strict `sortBy` allowlist, Zod validation on all inputs | PASS (code & unit tests) |
| A04 Insecure Design | Threat model documented, atomic single-use invitation accept, row-locked quantity adjustments | PASS (code & design) |
| A05 Security Misconfiguration | Fail-fast production env validation, CORS allowlist, security headers (`nosniff`, `DENY`, `Referrer-Policy`, `HSTS`) | PASS (code) |
| A06 Vulnerable Components | Locked dependencies via `bun.lock`; live `bun audit` not yet executed in CI | NOT TESTED |
| A07 Auth & Session Failures | Session rotation on login & password change, logout-all revocation, rate limiting, disabled-user check | PASS (code & unit tests) |
| A08 Software & Data Integrity | Immutable `inventory_movements` ledger, append-only `audit_logs`, Drizzle SQL migrations | PASS (code & generated SQL) |
| A09 Logging & Monitoring | Structured JSON logger & audit logs with recursive secret redaction, `X-Request-Id` | PASS (code & unit tests) |
| A10 SSRF | API makes zero outbound user-supplied HTTP requests | NOT APPLICABLE |
