CREATE TABLE "user_credentials" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"login_email" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_credentials_login_email_unique" UNIQUE("login_email"),
	CONSTRAINT "user_credentials_login_email_lower" CHECK ("user_credentials"."login_email" = lower("user_credentials"."login_email"))
);
--> statement-breakpoint
ALTER TABLE "user_accounts" ALTER COLUMN "keycloak_sub" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "user_accounts" ADD COLUMN "global_role" text DEFAULT 'nett_consultant' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_credentials" ADD CONSTRAINT "user_credentials_user_id_user_accounts_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_accounts" ADD CONSTRAINT "user_accounts_global_role" CHECK ("user_accounts"."global_role" in ('nett_admin', 'nett_consultant'));