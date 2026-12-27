# Architecture Decision Records (ADR)

## ADR-001: Modular Monolith with Bun Workspaces
- **Status**: Accepted
- **Context**: HomeStock MVP requires strong transactional consistency across inventory, movements, audit logs, and notifications without microservices operational overhead.
- **Decision**: Use a single Bun Workspace containing `apps/api`, `apps/web`, and `packages/shared`. Enforce module boundaries via directory layout and unidirectional imports.
- **Consequences**: Simple deployment and ACID transactions across modules; requires discipline to prevent circular dependencies.

## ADR-002: Server-Side Sessions with PostgreSQL Hash Storage
- **Status**: Accepted
- **Context**: JWTs complicate immediate revocation, logout-all, and session fixation prevention.
- **Decision**: Generate 32-byte cryptographically random opaque tokens via `crypto.getRandomValues`, store only SHA-256 hex hashes in PostgreSQL `sessions` table, and deliver the raw token solely in an `HttpOnly`, `SameSite=Lax` (configurable), `Secure` (production) cookie.
- **Consequences**: Instant revocation and session rotation on login/privilege changes; one indexed DB lookup per authenticated request.

## ADR-003: Argon2id Password Hashing via Bun Native API
- **Status**: Accepted
- **Context**: Passwords must resist GPU/ASIC brute-force attacks.
- **Decision**: Use `Bun.password.hash(password, { algorithm: "argon2id" })` and `Bun.password.verify`.
- **Consequences**: Zero native addon build issues on Windows/Linux/Docker with industry-standard password hashing.

## ADR-004: Composite Foreign Keys for Tenant Isolation
- **Status**: Accepted
- **Context**: Single-column FKs (`category_id -> categories.id`) cannot prevent an inventory item in Household A from referencing a category in Household B.
- **Decision**: Add `UNIQUE (household_id, id)` on parent household-scoped tables (`categories`, `inventory_items`, `notifications`) and reference `(household_id, <fk_id>)` in child tables.
- **Consequences**: Cross-household data corruption is mathematically impossible at the database level.

## ADR-005: Date-Only Expiry Storage (`DATE`) with Household Timezone
- **Status**: Accepted
- **Context**: Converting expiration dates to UTC timestamps causes off-by-one-day bugs across timezones (e.g., `Asia/Bangkok` UTC+7).
- **Decision**: Store `purchase_date` and `expiry_date` as PostgreSQL `DATE` (`YYYY-MM-DD`). Compute "today" using `Intl.DateTimeFormat("en-CA", { timeZone: household.timezone })` before calculating `daysUntilExpiry`.
- **Consequences**: Expiry status (`expired`, `expiring_soon`, `normal`, `no_expiry`) is accurate for every household timezone.

## ADR-006: `@elysiajs/openapi` over deprecated `@elysiajs/swagger`
- **Status**: Accepted
- **Context**: Official Elysia documentation notes `@elysiajs/swagger` is deprecated and replaced by `@elysiajs/openapi`.
- **Decision**: Use `@elysiajs/openapi` for live OpenAPI 3.1 generation and interactive documentation at `/openapi` (also aliased/documented in README).
- **Consequences**: Actively maintained Elysia 1.4.x compatibility.

## ADR-007: In-Process WebSocket Pub/Sub for MVP
- **Status**: Accepted
- **Context**: MVP targets single-node deployment with PostgreSQL as the sole stateful dependency.
- **Decision**: Manage household WebSocket subscriptions in-memory inside the API process and publish only after DB commit. Clients automatically reconnect with exponential backoff and refetch API state.
- **Consequences**: Zero Redis operational cost for MVP; documented upgrade path to Transactional Outbox + Redis pub/sub for horizontal scaling.
