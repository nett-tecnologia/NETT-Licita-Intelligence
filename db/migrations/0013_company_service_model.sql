CREATE TYPE "public"."service_model" AS ENUM('consulting', 'self_service');--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "service_model" "service_model" DEFAULT 'consulting' NOT NULL;
--> statement-breakpoint
-- Empresas existentes contrataram a plataforma diretamente (comportamento anterior preservado).
UPDATE "companies" SET "service_model" = 'self_service';
