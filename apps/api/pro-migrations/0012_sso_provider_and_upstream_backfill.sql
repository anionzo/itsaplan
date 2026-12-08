-- Fork migration moving sso_provider out of core packages/db/drizzle and
-- idempotently backfilling upstream 0212_multi_member_field & 0213_agent_run_thread
-- for existing fork databases whose __drizzle_migrations timestamp already passed them.

CREATE TABLE IF NOT EXISTS "sso_provider" (
	"id" text PRIMARY KEY NOT NULL,
	"issuer" text NOT NULL,
	"oidc_config" text,
	"saml_config" text,
	"user_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"organization_id" text,
	"domain" text NOT NULL,
	"domain_verified" boolean,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "sso_provider_provider_id_unique" UNIQUE("provider_id")
);
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sso_provider_user_id_user_id_fk') THEN
		ALTER TABLE "sso_provider" ADD CONSTRAINT "sso_provider_user_id_user_id_fk"
			FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE "sso_provider" ALTER COLUMN "created_at" SET DEFAULT now();
--> statement-breakpoint
ALTER TABLE "sso_provider" ALTER COLUMN "updated_at" SET DEFAULT now();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "issue_field_member" (
	"issue_id" integer NOT NULL,
	"field_id" integer NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "issue_field_member_issue_id_field_id_user_id_pk" PRIMARY KEY("issue_id","field_id","user_id")
);
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'issue_field_member_issue_id_issue_id_fk') THEN
		ALTER TABLE "issue_field_member" ADD CONSTRAINT "issue_field_member_issue_id_issue_id_fk"
			FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'issue_field_member_field_id_custom_field_id_fk') THEN
		ALTER TABLE "issue_field_member" ADD CONSTRAINT "issue_field_member_field_id_custom_field_id_fk"
			FOREIGN KEY ("field_id") REFERENCES "public"."custom_field"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'issue_field_member_user_id_user_id_fk') THEN
		ALTER TABLE "issue_field_member" ADD CONSTRAINT "issue_field_member_user_id_user_id_fk"
			FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE "custom_field" DROP CONSTRAINT IF EXISTS "custom_field_field_type_check";
--> statement-breakpoint
ALTER TABLE "custom_field" DROP CONSTRAINT IF EXISTS "custom_field_member_scope_check";
--> statement-breakpoint
ALTER TABLE "custom_field" ADD CONSTRAINT "custom_field_field_type_check" CHECK ("custom_field"."field_type" IN ('text', 'markdown', 'url', 'number', 'boolean', 'date', 'datetime', 'datetime_range', 'select', 'multi_select', 'member', 'multi_member'));
--> statement-breakpoint
ALTER TABLE "custom_field" ADD CONSTRAINT "custom_field_member_scope_check" CHECK (("custom_field"."field_type" IN ('member', 'multi_member')) = ("custom_field"."member_scope" IS NOT NULL) AND ("custom_field"."member_scope" IS NULL OR "custom_field"."member_scope" IN ('all', 'humans', 'agents')));
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_trigger
		WHERE tgname = 'issue_field_member_rev'
			AND tgrelid = 'public.issue_field_member'::regclass
			AND NOT tgisinternal
	) THEN
		CREATE TRIGGER issue_field_member_rev AFTER INSERT OR UPDATE OR DELETE ON issue_field_member
			FOR EACH ROW EXECUTE FUNCTION rev_issue_child('issue_id', 'board');
	END IF;
END
$$;
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_schema = 'public' AND table_name = 'agent_run' AND column_name = 'thread_id'
	) THEN
		ALTER TABLE "agent_run" ADD COLUMN "thread_id" text;
		UPDATE "agent_run" SET "thread_id" = CASE
			WHEN "issue_id" IS NOT NULL THEN 'issue:' || "issue_id" || ':' || "agent_id"
			WHEN "document_id" IS NOT NULL THEN 'document:' || "document_id" || ':' || "agent_id"
			WHEN "schedule_id" IS NOT NULL THEN 'schedule:' || "schedule_id"
			ELSE 'run:' || "id"
		END;
		ALTER TABLE "agent_run" ALTER COLUMN "thread_id" SET NOT NULL;
	END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE "agent_run" ADD COLUMN IF NOT EXISTS "continues_thread" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "agent_run" ADD COLUMN IF NOT EXISTS "session_id" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_run_thread_idx" ON "agent_run" USING btree ("thread_id","agent_id");
