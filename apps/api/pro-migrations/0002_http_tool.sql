CREATE TABLE "http_tool" (
	"id" serial PRIMARY KEY NOT NULL,
	"agent_tool_id" integer NOT NULL,
	"label" text NOT NULL,
	"description" text NOT NULL DEFAULT '',
	"method" text NOT NULL,
	"path" text NOT NULL,
	"static_headers" jsonb NOT NULL DEFAULT '{}',
	"params" jsonb NOT NULL DEFAULT '[]',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "http_tool_agent_tool_id_unique" UNIQUE("agent_tool_id")
);
--> statement-breakpoint
ALTER TABLE "http_tool" ADD CONSTRAINT "http_tool_agent_tool_id_agent_tool_id_fk" FOREIGN KEY ("agent_tool_id") REFERENCES "public"."agent_tool"("id") ON DELETE cascade ON UPDATE no action;
