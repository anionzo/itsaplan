ALTER TABLE "sso_provider" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "sso_provider" ALTER COLUMN "updated_at" SET DEFAULT now();