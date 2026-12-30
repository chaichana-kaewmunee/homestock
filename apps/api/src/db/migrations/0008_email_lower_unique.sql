-- SA-13: Enforce case-insensitive email uniqueness and normalized lowercase storage.
-- Safety: fails loudly (without deleting or mutating data) if existing rows violate uniqueness.
DO $$
BEGIN
  IF EXISTS (
    SELECT lower(btrim(email))
    FROM "users"
    GROUP BY lower(btrim(email))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot apply 0008_email_lower_unique: duplicate case-insensitive emails exist in users table';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "users" WHERE email <> lower(btrim(email))
  ) THEN
    RAISE EXCEPTION 'Cannot apply 0008_email_lower_unique: non-normalized email values exist in users table';
  END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_email_lower_unique" ON "users" USING btree (lower("email"));--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "users" ADD CONSTRAINT "users_email_normalized_chk" CHECK ("users"."email" = lower(btrim("users"."email")));
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
