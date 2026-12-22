CREATE TABLE IF NOT EXISTS "anilink_doc" (
	"source" text NOT NULL,
	"source_key" text NOT NULL,
	"anilist_id" integer NOT NULL,
	"data" jsonb NOT NULL,
	"version" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "anilink_doc_source_source_key_pk" PRIMARY KEY("source","source_key")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "anilink_doc_anilist_idx" ON "anilink_doc" USING btree ("anilist_id");