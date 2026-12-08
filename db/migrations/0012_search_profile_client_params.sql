ALTER TABLE "search_profiles" ADD COLUMN "segments" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "search_profiles" ADD COLUMN "cnae_codes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "search_profiles" ADD COLUMN "cities" text[] DEFAULT '{}'::text[] NOT NULL;