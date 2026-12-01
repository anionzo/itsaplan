CREATE TABLE "agent_budget" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" integer NOT NULL,
	"scope_type" text NOT NULL,
	"scope_id" text,
	"period" text NOT NULL,
	"cap_usd" numeric(12, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_budget" ADD CONSTRAINT "agent_budget_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_budget_scope_unique" ON "agent_budget" ("workspace_id", "scope_type", (coalesce("scope_id", '')), "period");
--> statement-breakpoint
CREATE TABLE "agent_spend" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"agent_id" integer NOT NULL,
	"user_id" text,
	"trigger" text,
	"run_id" integer,
	"trace_id" text NOT NULL,
	"input_tokens" bigint NOT NULL DEFAULT 0,
	"output_tokens" bigint NOT NULL DEFAULT 0,
	"cost_usd" numeric(12, 6) NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "agent_spend_trace_id_unique" UNIQUE("trace_id")
);
--> statement-breakpoint
ALTER TABLE "agent_spend" ADD CONSTRAINT "agent_spend_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "agent_spend_workspace_time" ON "agent_spend" ("workspace_id", "created_at");
--> statement-breakpoint
CREATE INDEX "agent_spend_team_time" ON "agent_spend" ("team_id", "created_at");
--> statement-breakpoint
CREATE INDEX "agent_spend_project_time" ON "agent_spend" ("project_id", "created_at");
--> statement-breakpoint
CREATE INDEX "agent_spend_user_time" ON "agent_spend" ("user_id", "created_at");
