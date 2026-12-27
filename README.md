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
├── docs/               # Architecture, ADR, ERD, Threat Model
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

4. **Apply database migrations & seed demo data**
   ```bash
   bun run db:migrate
   bun run db:seed
   ```
   Demo login: `demo@homestock.local` / `Demo1234!`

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

## Documentation

- [System Architecture](docs/architecture/SYSTEM-ARCHITECTURE.md)
- [Architecture Decision Records (ADR)](docs/architecture/ADR.md)
- [Entity Relationship Diagram (ERD)](docs/database/ERD.md)
- [Threat Model](docs/security/THREAT-MODEL.md)
