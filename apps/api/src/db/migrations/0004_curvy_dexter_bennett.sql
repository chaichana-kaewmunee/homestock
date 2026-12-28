CREATE INDEX "inventory_items_household_category_idx" ON "inventory_items" USING btree ("household_id","category_id");--> statement-breakpoint
CREATE INDEX "notifications_created_at_idx" ON "notifications" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "sessions_revoked_at_idx" ON "sessions" USING btree ("revoked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "categories_household_lower_name_unique" ON "categories" USING btree ("household_id", lower("name"));
