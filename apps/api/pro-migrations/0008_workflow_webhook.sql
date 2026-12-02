-- M4: the inbound webhook trigger, cancel/resume bookkeeping and the outbound
-- finish notification. `webhook_secret` arms the public webhook route; null
-- means the workflow answers none. `trigger_payload` keeps what the webhook
-- delivered so a resume at the first step composes the same input again.
-- `finish_notified` is the watermark of the finish-event emission: the engine
-- tick claims finished unnotified runs and sends agent_workflow_run.finished
-- once per run, whatever path wrote the terminal state. Runs already finished
-- before this migration are backfilled as notified: they must not emit now.
ALTER TABLE workflow ADD COLUMN webhook_secret text;
--> statement-breakpoint

ALTER TABLE workflow_run ADD COLUMN trigger_payload text;
--> statement-breakpoint
ALTER TABLE workflow_run ADD COLUMN canceled_by text;
--> statement-breakpoint
ALTER TABLE workflow_run ADD COLUMN finish_notified boolean NOT NULL DEFAULT false;
--> statement-breakpoint
UPDATE workflow_run SET finish_notified = true WHERE status <> 'running';
--> statement-breakpoint
CREATE INDEX workflow_run_finish_notify_idx ON workflow_run (finish_notified) WHERE NOT finish_notified;
