CREATE TABLE IF NOT EXISTS "dub_info" (
	"mal_id" integer PRIMARY KEY NOT NULL,
	"kind" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "schedule_claim" (
	"anilist_id" integer NOT NULL,
	"type" text NOT NULL,
	"episode" integer NOT NULL,
	"source" text NOT NULL,
	"airing_at" timestamp with time zone,
	"known_airing_at" timestamp with time zone,
	"first_airing_at" timestamp with time zone,
	"delayed" boolean DEFAULT false NOT NULL,
	"time_known" boolean DEFAULT true NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "schedule_claim_anilist_id_type_episode_source_pk" PRIMARY KEY("anilist_id","type","episode","source")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "schedule_entry" (
	"anilist_id" integer NOT NULL,
	"type" text NOT NULL,
	"episode" integer NOT NULL,
	"airing_at" timestamp with time zone,
	"date_known" boolean NOT NULL,
	"original_at" timestamp with time zone,
	"delayed" boolean DEFAULT false NOT NULL,
	"confirmed" boolean DEFAULT false NOT NULL,
	"time_known" boolean DEFAULT true NOT NULL,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_entry_anilist_id_type_episode_pk" PRIMARY KEY("anilist_id","type","episode")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "schedule_claim_live_idx" ON "schedule_claim" USING btree ("source","type") WHERE withdrawn_at IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "schedule_claim_known_idx" ON "schedule_claim" USING btree ("known_airing_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "schedule_entry_airing_idx" ON "schedule_entry" USING btree ("airing_at");