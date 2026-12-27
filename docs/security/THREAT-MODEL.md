# HomeStock — Threat Model

## 1. Assets Protected
- User credentials (Argon2id hashes)
- Session tokens (cookie-based, SHA-256 hashed at rest)
- Invitation tokens (single-use, SHA-256 hashed at rest)
- Household inventory, shopping lists, categories, notifications
- Immutable audit & inventory movement logs

## 2. Trust Boundaries
1. **Browser ↔ API**: Untrusted client input; all payloads validated via Zod; session cookie verified server-side; CSRF Origin + custom header policy enforced.
2. **API ↔ WebSocket Client**: Authenticated upgrade; Origin checked; household subscription verified against PostgreSQL membership.
3. **API ↔ PostgreSQL**: Parameterized queries via Drizzle ORM; composite foreign keys prevent cross-household linking.
4. **Notification Worker ↔ PostgreSQL**: Row-level locking (`FOR UPDATE SKIP LOCKED`) prevents duplicate concurrent execution.

## 3. Threats & Mitigations (STRIDE)

| Threat | Category | Mitigation |
|---|---|---|
| Credential stuffing / brute force | Spoofing | Per-IP + per-email rate limiting on auth endpoints; Argon2id hashing; generic error messages. |
| Session fixation / theft | Spoofing | New opaque session created on login & password change; `HttpOnly`, `SameSite=Lax`, `Secure` (prod); SHA-256 hash stored in DB. |
| CSRF state-changing request | Tampering | SameSite cookie + Origin validation + `X-Requested-With` / CSRF token validation on non-safe methods. |
| Cross-household IDOR | Information Disclosure / Tampering | Centralized `AuthorizationService` checks membership & role on every request; composite FKs enforce DB isolation; returns `404`/`403` appropriately. |
| Privilege escalation (Member→Owner or Admin modifying Owner) | Elevation of Privilege | Explicit role matrix in `AuthorizationService`; DB transaction guards against removing/demoting the last Owner. |
| Concurrent negative inventory | Tampering | Conditional atomic update / `FOR UPDATE` row lock inside DB transaction + `CHECK (quantity >= 0)` constraint. |
| Concurrent duplicate invitation accept | Tampering | Atomic `UPDATE ... WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()` inside transaction. |
| Duplicate notification storm | Denial of Service / Tampering | Idempotency key with `UNIQUE` constraint + `FOR UPDATE SKIP LOCKED` job claiming. |
| Secret leakage in logs | Information Disclosure | Redaction helper strips `password`, `token`, `cookie`, `authorization`, `secret` before audit/structured logs. |
| SQL Injection | Tampering | Drizzle parameterized queries only; strict sorting allowlist (`sortBy`). |
| Cross-household WebSocket eavesdropping | Information Disclosure | Membership verified server-side on subscribe; client `householdId` never trusted without DB check. |
