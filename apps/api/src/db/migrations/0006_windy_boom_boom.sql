ALTER TABLE "inventory_items" ADD COLUMN "barcode" varchar(64);--> statement-breakpoint
ALTER TABLE "inventory_items" ADD COLUMN "unit_price" numeric(12, 2);--> statement-breakpoint
CREATE INDEX "inventory_items_household_barcode_idx" ON "inventory_items" USING btree ("household_id","barcode");--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_unit_price_non_neg_chk" CHECK ("inventory_items"."unit_price" IS NULL OR "inventory_items"."unit_price" >= 0);