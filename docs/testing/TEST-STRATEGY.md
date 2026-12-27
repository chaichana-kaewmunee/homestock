# HomeStock — Testing Strategy

## 1. Test Layers & Tooling

| Layer | Location | Tool | Database |
|---|---|---|---|
| Unit Tests | `apps/api/test/unit/` | Bun Test | None (pure logic) |
| Security Tests | `apps/api/test/security/` | Bun Test | None + live Bun loopback TCP check |
| DB Integration Tests | `apps/api/test/integration/db-integrity.test.ts` | Bun Test + Drizzle | **Real PostgreSQL 16** (never mocked) |
| Concurrency & Worker Tests | `apps/api/test/integration/concurrency.test.ts` | Bun Test + `Promise.allSettled` | **Real PostgreSQL 16** |
| API Multi-Tenant Tests | `apps/api/test/api/multi-tenant-api.test.ts` | Bun Test + Elysia `app.handle` | **Real PostgreSQL 16** |
| Frontend Component Tests | `apps/web/src/test/` | Vitest + React Testing Library | — |
| Browser E2E Tests | `e2e/homestock.spec.ts` | Playwright (`@playwright/test` + Chromium) | **Real API + Vite + PostgreSQL 16** |

## 2. Running Tests

```bash
# Start isolated PostgreSQL 16 test database (port 55432, tmpfs)
docker compose --profile test up -d --wait postgres-test

# Apply migrations to test DB
DATABASE_URL="postgresql://homestock:homestock_test_password@localhost:55432/homestock_test" bun run db:migrate

# Backend unit, security, DB integrity, concurrency & multi-tenant API tests
TEST_DATABASE_URL="postgresql://homestock:homestock_test_password@localhost:55432/homestock_test" NODE_ENV=test bun --filter @homestock/api test

# Frontend Vitest + React Testing Library tests
bun --filter @homestock/web test

# Full Playwright E2E suite (isolated ports 3101 & 5174, reuseExistingServer: false)
TEST_DATABASE_URL="postgresql://homestock:homestock_test_password@localhost:55432/homestock_test" bun run test:e2e
```

## 3. CI Gate

`.github/workflows/ci.yml` runs with `permissions: contents: read`, provisions a live `postgres:16-alpine` service container, runs `bun run typecheck`, applies migrations from an empty database, executes all Backend + Frontend + Backup/Restore + Production Build + Playwright Chromium E2E + `bun audit` gates with zero `continue-on-error`.
