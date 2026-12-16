CREATE TABLE IF NOT EXISTS "sync_state" (
	"key" text PRIMARY KEY NOT NULL,
	"locked_until" timestamp with time zone,
	"last_started_at" timestamp with time zone,
	"last_finished_at" timestamp with time zone,
	"last_result" jsonb
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "title_card" (
	"anilist_id" integer PRIMARY KEY NOT NULL,
	"mal_id" integer,
	"title_romaji" text,
	"title_english" text,
	"title_native" text,
	"format" text,
	"status" text,
	"season" text,
	"season_year" integer,
	"start_key" integer,
	"episodes" integer,
	"duration" integer,
	"average_score" integer,
	"mean_score" integer,
	"popularity" integer DEFAULT 0 NOT NULL,
	"favourites" integer DEFAULT 0 NOT NULL,
	"trending" integer DEFAULT 0 NOT NULL,
	"genres" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_adult" boolean DEFAULT false NOT NULL,
	"description" text,
	"cover_url" text,
	"cover_color" text,
	"banner_url" text,
	"poster_url" text,
	"backdrop_url" text,
	"logo_url" text,
	"next_episode" integer,
	"next_airing_at" timestamp with time zone,
	"hash" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "title_card_popularity_idx" ON "title_card" USING btree ("popularity");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "title_card_trending_idx" ON "title_card" USING btree ("trending");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "title_card_score_idx" ON "title_card" USING btree ("average_score");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "title_card_status_idx" ON "title_card" USING btree ("status","season_year");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "title_card_airing_idx" ON "title_card" USING btree ("next_airing_at");