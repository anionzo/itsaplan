-- M2 automatic triggers: a workflow carries its own cron and the issue events
-- that arm it. `cron_next_run_at` is both the due marker and the claim: the cron
-- poll advances it in the same transaction that starts the run, so several api
-- replicas never fire the same tick twice.
ALTER TABLE workflow ADD COLUMN cron text;
--> statement-breakpoint
ALTER TABLE workflow ADD COLUMN cron_next_run_at timestamptz;
--> statement-breakpoint
ALTER TABLE workflow ADD COLUMN trigger_events text[] NOT NULL DEFAULT '{}';
--> statement-breakpoint
CREATE INDEX workflow_cron_due_idx ON workflow (cron_next_run_at) WHERE cron IS NOT NULL;
