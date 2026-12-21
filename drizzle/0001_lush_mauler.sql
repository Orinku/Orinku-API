ALTER TABLE "title_card" ADD COLUMN "slug" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "title_card_slug_idx" ON "title_card" USING btree ("slug");