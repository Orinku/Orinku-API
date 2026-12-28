CREATE TABLE IF NOT EXISTS "episode_count" (
	"anilist_id" integer NOT NULL,
	"kind" text NOT NULL,
	"aired" integer NOT NULL,
	"aired_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "episode_count_anilist_id_kind_pk" PRIMARY KEY("anilist_id","kind")
);
