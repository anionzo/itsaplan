CREATE TABLE "workspace_email_domain" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" integer NOT NULL,
	"domain" text NOT NULL,
	"verified_at" timestamp with time zone,
	"verification_token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_email_domain_workspace_id_domain_unique" UNIQUE("workspace_id","domain")
);
--> statement-breakpoint
ALTER TABLE "workspace_email_domain" ADD CONSTRAINT "workspace_email_domain_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
