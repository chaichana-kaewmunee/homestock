# HomeStock — System Architecture

## 1. Overview

HomeStock is a production-oriented household inventory and expiration tracking platform built as a **Modular Monolith** using Bun Workspaces.

### Architecture Components

| Package | Path | Responsibility |
|---|---|---|
| `@homestock/api` | `apps/api` | Elysia REST API, WebSocket gateway, background notification worker, PostgreSQL persistence via Drizzle ORM |
| `@homestock/web` | `apps/web` | React 19 + Vite + Tailwind CSS v4 SPA with session-aware API client and WebSocket reconnection |
| `@homestock/shared` | `packages/shared` | Shared Zod schemas, API contracts, enums, constants, error codes, and pure domain helpers |

> **Isolation Rule**: `apps/web` MUST NEVER import database schemas, Drizzle helpers, or server-only modules from `apps/api`.

## 2. Backend Dependency Direction

Every backend module under `apps/api/src/modules/<module>/` maintains strict inward dependency flow:

```text
routes.ts (HTTP / Validation / Auth Guard / Serialization)
   ↓
service.ts (Application Use Cases / Transactions / Authorization / Audit)
   ↓
domain.ts (Pure business rules, optional if logic is small)
   ↓
repository.ts (Parameterized Drizzle ORM queries)
   ↓
db/client.ts & db/schema/* (PostgreSQL infrastructure)
```

Controllers/route handlers contain zero business logic. Authorization is enforced centrally via `AuthorizationService` before mutating or returning household-scoped resources.

## 3. Modules

1. `auth` — Registration, login (Argon2id), server-side sessions (SHA-256 token hash), logout, logout-all, CSRF/origin checks, rate limiting.
2. `users` — Profile reading/updating, password change (with session rotation).
3. `households` — Household CRUD, member listing, role changes, member removal, owner protection invariants.
4. `invitations` — Cryptographically random single-use invitations, email binding, atomic transaction accept, revoke, rate limiting.
5. `categories` — Household-scoped category management (Owner/Admin write, all members read).
6. `inventory` — Household inventory CRUD, archive/restore, expiry status calculation in household timezone, atomic quantity adjust/consume.
7. `inventory-movements` — Immutable ledger of every quantity change inside the same DB transaction as inventory updates.
8. `notification-preferences` — Per-user, per-household notification toggles.
9. `notifications` — Notification center, read/mark-read, idempotent alert creation, retryable `notification_jobs` queue with lock expiration and stuck-job recovery.
10. `shopping-list` — Household shopping list items, status toggles, linking to inventory items.
11. `dashboard` — Aggregated counts (total, expiring soon, expired, low stock, pending shopping items) and recent activity.
12. `audit-logs` — Append-only security & membership audit logs with secret redaction.

## 4. Real-time Architecture (WebSocket)

- Endpoint: `GET /ws` (authenticated via session cookie during HTTP upgrade).
- Origin header validated against `CORS_ORIGINS` / `WEB_ORIGIN`.
- Client sends `{ "action": "subscribe", "householdId": "<uuid>" }` (size-limited). Server verifies active membership in PostgreSQL before adding socket to household channel.
- Standard event envelope:
  ```json
  {
    "event": "inventory.item.updated",
    "eventId": "uuid",
    "householdId": "uuid",
    "occurredAt": "ISO-8601",
    "payload": {}
  }
  ```
- Events are emitted **only after** the database transaction commits.
- **MVP Delivery Limitation**: In-process pub/sub is used for MVP (single API instance). Clients must refetch REST state after WebSocket reconnect. For multi-instance guaranteed delivery in future phases, introduce a PostgreSQL Transactional Outbox + Redis/LISTEN-NOTIFY fan-out.

## 5. Multi-tenant Isolation

Tenant isolation is enforced at **two layers**:
1. **Application Layer**: Every household-scoped route requires verified session + active `household_members` record + permission check in `AuthorizationService`.
2. **Database Layer**: Composite unique keys `(household_id, id)` and composite foreign keys prevent cross-household references between `inventory_items`, `categories`, `inventory_movements`, `shopping_list_items`, and `notifications`.
