CREATE TABLE workflow (
  id serial PRIMARY KEY,
  project_id integer NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  layout jsonb NOT NULL DEFAULT '{}',
  position double precision NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workflow_project_idx ON workflow (project_id);
--> statement-breakpoint

CREATE TABLE workflow_step (
  id serial PRIMARY KEY,
  workflow_id integer NOT NULL REFERENCES workflow(id) ON DELETE CASCADE,
  -- Set null rather than cascade: a deleted agent must not take the step and its
  -- chain links with it, or a run could end 'done' at the wrong step instead of
  -- failing the way R3 requires.
  agent_id integer REFERENCES ai_agent(id) ON DELETE SET NULL,
  name text NOT NULL,
  prompt text NOT NULL DEFAULT '',
  position double precision NOT NULL,
  next_step_id integer REFERENCES workflow_step(id) ON DELETE SET NULL,
  send_back_step_id integer REFERENCES workflow_step(id) ON DELETE SET NULL
);
CREATE INDEX workflow_step_workflow_idx ON workflow_step (workflow_id);
--> statement-breakpoint

CREATE TABLE workflow_run (
  id serial PRIMARY KEY,
  workflow_id integer NOT NULL REFERENCES workflow(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  status text NOT NULL DEFAULT 'running',
  trigger text NOT NULL DEFAULT 'manual',
  issue_id integer REFERENCES issue(id) ON DELETE SET NULL,
  started_by text,
  fail_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (workflow_id, seq)
);
CREATE INDEX workflow_run_workflow_status_idx ON workflow_run (workflow_id, status);
--> statement-breakpoint

CREATE TABLE workflow_run_step (
  id serial PRIMARY KEY,
  run_id integer NOT NULL REFERENCES workflow_run(id) ON DELETE CASCADE,
  step_id integer NOT NULL REFERENCES workflow_step(id) ON DELETE CASCADE,
  agent_run_id integer REFERENCES agent_run(id) ON DELETE SET NULL,
  round integer NOT NULL DEFAULT 1,
  state text NOT NULL DEFAULT 'running',
  input text NOT NULL DEFAULT '',
  output text,
  sendback_notes text,
  input_tokens bigint,
  output_tokens bigint,
  started_at timestamptz NOT NULL DEFAULT now(),
  took_ms integer
);
CREATE INDEX workflow_run_step_run_idx ON workflow_run_step (run_id);
CREATE INDEX workflow_run_step_agent_run_idx ON workflow_run_step (agent_run_id);
--> statement-breakpoint

-- Every workflow table moves the one scope the run dock watches. The project is
-- resolved through the workflow for the definition tables, and through the run
-- for the run tables; a row whose workflow is already gone moves nothing, as its
-- delete came with the workflow's own. Outside the core lock order: no core
-- scope is touched here.
CREATE FUNCTION rev_workflow() RETURNS trigger AS $$
DECLARE
  p integer;
  w integer;
BEGIN
  IF TG_TABLE_NAME = 'workflow' THEN
    IF TG_OP = 'DELETE' THEN p := OLD.project_id; ELSE p := NEW.project_id; END IF;
  ELSIF TG_TABLE_NAME = 'workflow_step' THEN
    IF TG_OP = 'DELETE' THEN w := OLD.workflow_id; ELSE w := NEW.workflow_id; END IF;
    SELECT project_id INTO p FROM workflow WHERE id = w;
  ELSE
    IF TG_TABLE_NAME = 'workflow_run' THEN
      IF TG_OP = 'DELETE' THEN w := OLD.workflow_id; ELSE w := NEW.workflow_id; END IF;
    ELSE
      IF TG_OP = 'DELETE' THEN
        SELECT workflow_id INTO w FROM workflow_run WHERE id = OLD.run_id;
      ELSE
        SELECT workflow_id INTO w FROM workflow_run WHERE id = NEW.run_id;
      END IF;
    END IF;
    IF w IS NULL THEN RETURN NULL; END IF;
    SELECT project_id INTO p FROM workflow WHERE id = w;
  END IF;
  IF p IS NULL THEN RETURN NULL; END IF;
  PERFORM bump_rev('workflows:' || p, p);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER workflow_rev AFTER INSERT OR UPDATE OR DELETE ON workflow
  FOR EACH ROW EXECUTE FUNCTION rev_workflow();
--> statement-breakpoint
CREATE TRIGGER workflow_step_rev AFTER INSERT OR UPDATE OR DELETE ON workflow_step
  FOR EACH ROW EXECUTE FUNCTION rev_workflow();
--> statement-breakpoint
CREATE TRIGGER workflow_run_rev AFTER INSERT OR UPDATE OR DELETE ON workflow_run
  FOR EACH ROW EXECUTE FUNCTION rev_workflow();
--> statement-breakpoint
CREATE TRIGGER workflow_run_step_rev AFTER INSERT OR UPDATE OR DELETE ON workflow_run_step
  FOR EACH ROW EXECUTE FUNCTION rev_workflow();
