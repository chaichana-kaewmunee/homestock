# HomeStock — Testing Strategy

## 1. Test Layers & Tooling

| Layer | Location | Tool | Database |
|---|---|---|---|
| Unit Tests | `apps/api/test/unit/` | Bun Test | None (pure logic) |
| Security Tests | `apps/api/test/security/` | Bun Test | None (RBAC, crypto, CSRF, WS, injection) |
| DB Integration Tests | `apps/api/test/integration/db-integrity.test.ts` | Bun Test + Drizzle | **Real PostgreSQL 16** (never mocked) |
| Concurrency Tests | `apps/api/test/integration/concurrency.test.ts` | Bun Test + `Promise.allSettled` | **Real PostgreSQL 16** |
| API Multi-Tenant Tests | `apps/api/test/api/multi-tenant-api.test.ts` | Bun Test + Elysia `app.handle` | **Real PostgreSQL 16** |
| Frontend Component Tests | *(planned)* | Vitest + React Testing Library | — |
| Browser E2E Tests | *(planned)* | Playwright | Real stack |

## 2. Running Tests

```bash
# All tests with coverage (skips DB suites cleanly if PostgreSQL is offline)
bun --filter @homestock/api test --coverage

# Unit & Security only (no DB required)
bun --filter @homestock/api test:unit
bun --filter @homestock/api test:security

# Full DB integration, concurrency, and multi-tenant API suites (requires PostgreSQL)
docker compose up -d
bun run db:migrate
TEST_DATABASE_URL=postgresql://homestock:homestock_dev_password@localhost:5432/homestock_test bun --filter @homestock/api test --coverage
```

## 3. CI Gate

`.github/workflows/ci.yml` provisions a live `postgres:16-alpine` service container, runs `bun run typecheck`, applies migrations from an empty database, executes all Unit/Security/Integration/Concurrency/API tests with coverage, and verifies the production build.
