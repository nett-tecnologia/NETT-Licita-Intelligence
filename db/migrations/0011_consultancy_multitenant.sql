CREATE TYPE "public"."billing_model" AS ENUM('monthly', 'none', 'custom');--> statement-breakpoint
CREATE TYPE "public"."commission_base" AS ENUM('won_value', 'estimated_value');--> statement-breakpoint
CREATE TYPE "public"."commission_model" AS ENUM('percent', 'fixed', 'percent_plus_fixed', 'none');--> statement-breakpoint
CREATE TYPE "public"."commission_reason" AS ENUM('created', 'recalculated', 'reversed', 'restored', 'received');--> statement-breakpoint
CREATE TYPE "public"."commission_status" AS ENUM('estimated', 'receivable', 'received', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."monthly_fee_status" AS ENUM('open', 'paid', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."tracking_origin" AS ENUM('radar', 'manual', 'legacy');--> statement-breakpoint
CREATE TABLE "commercial_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"billing_model" "billing_model" NOT NULL,
	"monthly_fee" numeric(18, 4),
	"due_day" integer,
	"commission_model" "commission_model" NOT NULL,
	"commission_percent" numeric(7, 4),
	"commission_base" "commission_base",
	"commission_fixed" numeric(18, 4),
	"commission_due_days" integer,
	"billing_rules" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commercial_terms_company_from_uq" UNIQUE("company_id","valid_from"),
	CONSTRAINT "commercial_terms_period" CHECK ("commercial_terms"."valid_to" is null or "commercial_terms"."valid_to" >= "commercial_terms"."valid_from"),
	CONSTRAINT "commercial_terms_due_day" CHECK ("commercial_terms"."due_day" is null or "commercial_terms"."due_day" between 1 and 28),
	CONSTRAINT "commercial_terms_percent" CHECK ("commercial_terms"."commission_percent" is null or "commercial_terms"."commission_percent" between 0 and 100),
	CONSTRAINT "commercial_terms_monthly" CHECK ("commercial_terms"."billing_model" <> 'monthly' or ("commercial_terms"."monthly_fee" is not null and "commercial_terms"."due_day" is not null)),
	CONSTRAINT "commercial_terms_commission" CHECK (case "commercial_terms"."commission_model"
    when 'percent' then "commercial_terms"."commission_percent" is not null and "commercial_terms"."commission_base" is not null
    when 'fixed' then "commercial_terms"."commission_fixed" is not null
    when 'percent_plus_fixed' then "commercial_terms"."commission_percent" is not null and "commercial_terms"."commission_base" is not null and "commercial_terms"."commission_fixed" is not null
    else true end)
);
--> statement-breakpoint
CREATE TABLE "commission_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"commission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"reason" "commission_reason" NOT NULL,
	"previous_amount" numeric(18, 4),
	"new_amount" numeric(18, 4),
	"actor_user_id" uuid,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"tracking_id" uuid NOT NULL,
	"terms_id" uuid,
	"model" "commission_model" NOT NULL,
	"base" "commission_base",
	"base_value" numeric(18, 4),
	"percent" numeric(7, 4),
	"fixed" numeric(18, 4),
	"amount" numeric(18, 4),
	"status" "commission_status" NOT NULL,
	"won_at" timestamp with time zone NOT NULL,
	"due_date" date,
	"received_at" date,
	"received_amount" numeric(18, 4),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commissions_tracking_uq" UNIQUE("tracking_id")
);
--> statement-breakpoint
CREATE TABLE "monthly_fees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"terms_id" uuid,
	"competence" date NOT NULL,
	"due_date" date NOT NULL,
	"amount" numeric(18, 4) NOT NULL,
	"discount" numeric(18, 4) DEFAULT '0' NOT NULL,
	"surcharge" numeric(18, 4) DEFAULT '0' NOT NULL,
	"status" "monthly_fee_status" DEFAULT 'open' NOT NULL,
	"paid_at" date,
	"paid_amount" numeric(18, 4),
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monthly_fees_company_competence_uq" UNIQUE("company_id","competence"),
	CONSTRAINT "monthly_fees_competence_first_day" CHECK (extract(day from "monthly_fees"."competence") = 1),
	CONSTRAINT "monthly_fees_paid" CHECK (("monthly_fees"."status" = 'paid') = ("monthly_fees"."paid_at" is not null and "monthly_fees"."paid_amount" is not null))
);
--> statement-breakpoint
ALTER TABLE "user_accounts" DROP CONSTRAINT "user_accounts_global_role";--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "state_registration" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "segment" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "contact_name" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "account_manager_id" uuid;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "contract_start_date" date;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "internal_notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_trackings" ADD COLUMN "added_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunity_trackings" ADD COLUMN "origin" "tracking_origin" DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_trackings" ADD COLUMN "search_profile_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunity_trackings" ADD COLUMN "match_score_at_add" integer;--> statement-breakpoint
ALTER TABLE "opportunity_trackings" ADD COLUMN "search_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "user_accounts" ADD COLUMN "permissions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "commercial_terms" ADD CONSTRAINT "commercial_terms_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_terms" ADD CONSTRAINT "commercial_terms_created_by_user_id_user_accounts_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_adjustments" ADD CONSTRAINT "commission_adjustments_commission_id_commissions_id_fk" FOREIGN KEY ("commission_id") REFERENCES "public"."commissions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_adjustments" ADD CONSTRAINT "commission_adjustments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_adjustments" ADD CONSTRAINT "commission_adjustments_actor_user_id_user_accounts_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_tracking_id_opportunity_trackings_id_fk" FOREIGN KEY ("tracking_id") REFERENCES "public"."opportunity_trackings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_terms_id_commercial_terms_id_fk" FOREIGN KEY ("terms_id") REFERENCES "public"."commercial_terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_fees" ADD CONSTRAINT "monthly_fees_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_fees" ADD CONSTRAINT "monthly_fees_terms_id_commercial_terms_id_fk" FOREIGN KEY ("terms_id") REFERENCES "public"."commercial_terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commercial_terms_company_idx" ON "commercial_terms" USING btree ("company_id","valid_from");--> statement-breakpoint
CREATE INDEX "commission_adjustments_commission_idx" ON "commission_adjustments" USING btree ("commission_id","created_at");--> statement-breakpoint
CREATE INDEX "commissions_company_idx" ON "commissions" USING btree ("company_id","won_at");--> statement-breakpoint
CREATE INDEX "monthly_fees_due_idx" ON "monthly_fees" USING btree ("due_date");--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_account_manager_id_user_accounts_id_fk" FOREIGN KEY ("account_manager_id") REFERENCES "public"."user_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_trackings" ADD CONSTRAINT "opportunity_trackings_added_by_user_id_user_accounts_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."user_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_accounts" ADD CONSTRAINT "user_accounts_permissions" CHECK ("user_accounts"."permissions" <@ array['finance', 'users']::text[]);--> statement-breakpoint
ALTER TABLE "user_accounts" ADD CONSTRAINT "user_accounts_global_role" CHECK ("user_accounts"."global_role" in ('nett_admin', 'nett_manager', 'nett_consultant', 'client'));--> statement-breakpoint
-- Dados existentes: acompanhamentos anteriores à rastreabilidade de origem.
UPDATE "opportunity_trackings" SET "origin" = 'legacy';
--> statement-breakpoint
CREATE TRIGGER commission_adjustments_append_only BEFORE UPDATE OR DELETE ON commission_adjustments
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON commission_adjustments FROM nett_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON commissions, monthly_fees, commercial_terms FROM nett_app;
