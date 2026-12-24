CREATE TABLE IF NOT EXISTS "anime" (
	"orinku_id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "anime_orinku_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"anilist_id" integer NOT NULL,
	"slug" text NOT NULL,
	"payload" jsonb NOT NULL,
	"search_text" text NOT NULL,
	"status" text,
	"season_year" integer,
	"season" text,
	"format" text,
	"popularity" integer,
	"trending" integer,
	"mean_score" integer,
	"average_score" integer,
	"favourites" integer,
	"start_key" integer,
	"media_updated_at" bigint,
	"genres" text[] DEFAULT '{}'::text[] NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_adult" boolean DEFAULT false NOT NULL,
	"next_airing_at" timestamp with time zone,
	"source_version" text NOT NULL,
	"hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "anime_anilist_id_unique" UNIQUE("anilist_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "anime_anilink" (
	"orinku_id" integer PRIMARY KEY NOT NULL,
	"anilist_id" integer NOT NULL,
	"mappings" jsonb NOT NULL,
	"episodes" jsonb NOT NULL,
	"artworks" jsonb NOT NULL,
	"trailers" jsonb NOT NULL,
	"source_version" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "anime_anilink_anilist_id_unique" UNIQUE("anilist_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "anime_detail_page" (
	"anilist_id" integer NOT NULL,
	"kind" text NOT NULL,
	"page" integer NOT NULL,
	"items" jsonb NOT NULL,
	"total" integer,
	"version" text NOT NULL,
	CONSTRAINT "anime_detail_page_anilist_id_kind_page_pk" PRIMARY KEY("anilist_id","kind","page")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "anime_anilink" ADD CONSTRAINT "anime_anilink_orinku_id_anime_orinku_id_fk" FOREIGN KEY ("orinku_id") REFERENCES "public"."anime"("orinku_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "anime_slug_idx" ON "anime" USING btree ("slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "anime_popularity_idx" ON "anime" USING btree ("popularity");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "anime_trending_idx" ON "anime" USING btree ("trending");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "anime_status_idx" ON "anime" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "anime_year_idx" ON "anime" USING btree ("season_year");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "anime_airing_idx" ON "anime" USING btree ("next_airing_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "anime_genres_idx" ON "anime" USING gin ("genres");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "anime_tags_idx" ON "anime" USING gin ("tags");