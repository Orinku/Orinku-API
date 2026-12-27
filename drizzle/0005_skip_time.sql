CREATE TABLE IF NOT EXISTS "skip_time" (
	"mal_id" integer NOT NULL,
	"episode" numeric(7, 2) NOT NULL,
	"kind" text NOT NULL,
	"start_time" double precision NOT NULL,
	"end_time" double precision NOT NULL,
	"episode_length" double precision,
	"provider" text NOT NULL,
	"votes" integer NOT NULL,
	"submitted_at" date,
	CONSTRAINT "skip_time_mal_id_episode_kind_pk" PRIMARY KEY("mal_id","episode","kind")
);
