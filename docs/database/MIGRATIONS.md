# Database Migrations Procedure

## Generating a Migration

```bash
bun run db:generate
```

Generated SQL migrations are placed in `apps/api/src/db/migrations/`. Always inspect the generated SQL before committing to verify:
- Composite foreign keys and `CHECK` constraints are intact.
- Destructive column/table drops are explicitly reviewed.
- New columns have safe defaults or are nullable for zero-downtime rollout.

## Applying Migrations

```bash
bun run db:migrate
```

## Rollback Strategy

Drizzle ORM uses forward-only SQL migrations. To roll back a schema change safely:
1. Take a PostgreSQL backup (`pg_dump`) prior to applying production migrations.
2. Prefer **expand-and-contract** schema changes (add nullable column -> backfill -> switch app -> drop old column in a later release).
3. If an immediate rollback is required, deploy the previous application image and apply a new compensating forward migration (or restore from the pre-migration backup on catastrophic failure).
