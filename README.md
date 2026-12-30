# HomeStock — Household Inventory & Expiration Tracker

Production-oriented Modular Monolith built with **Bun Workspaces**, **Elysia**, **PostgreSQL + Drizzle ORM**, **React 19**, **Vite**, **Tailwind CSS v4**, and **WebSockets**.

## Workspace Structure

```text
homestock/
├── apps/
│   ├── api/            # Elysia REST API, WebSocket hub, notification worker, Drizzle schema
│   └── web/            # React 19 + Vite + Tailwind CSS v4 frontend
├── packages/
│   └── shared/         # Zod validation schemas, DTO types, enums, constants, expiry logic
├── infrastructure/
│   └── docker/         # API & Web Dockerfiles, test DB init SQL
├── .github/workflows/  # CI pipeline
└── docker-compose.yml  # Local PostgreSQL 16 service
```

## Quick Start

1. **Install dependencies**
   ```bash
   bun install
   ```

2. **Configure environment**
   ```bash
   cp .env.example .env
   ```

3. **Start PostgreSQL**
   ```bash
   docker compose up -d
   ```

4. **Apply database migrations & seed demo data (dev/test only)**
   ```bash
   bun run db:migrate
   NODE_ENV=development SEED_DEMO_PASSWORD=YourLocalDevPassword1! bun run db:seed
   ```
   Seed scripts strictly refuse to run outside `NODE_ENV=development|test` or against non-local database hosts (`SA-02`), and are excluded from the production Docker image.

   Production migrations (with advisory lock serialization — `SA-01`):
   ```bash
   # Run as the migration owner role before shifting traffic
   bun run db:migrate
   # Or with docker-compose.prod.yml:
   docker compose -f infrastructure/docker/docker-compose.prod.yml --profile migrate run --rm migrate
   ```

5. **Run API & Web in development**
   ```bash
   bun run dev:api   # http://localhost:3001 (OpenAPI docs at /openapi)
   bun run dev:web   # http://localhost:5173
   ```

## Scripts

| Command | Description |
|---|---|
| `bun run typecheck` | Strict TypeScript check across all workspaces |
| `bun run build` | Typecheck shared/api + Vite production build for web |
| `bun run test:unit` | Run unit tests |
| `bun run test:security` | Run RBAC, crypto, redaction, rate-limit, and WS isolation tests |
| `bun run db:generate` | Generate Drizzle SQL migrations |
| `bun run db:migrate` | Apply migrations to PostgreSQL |
| `bun run db:seed` | Seed sample household data (idempotent) |
