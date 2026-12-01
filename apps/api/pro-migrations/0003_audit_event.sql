CREATE TABLE audit_event (
  id bigserial PRIMARY KEY,
  workspace_id integer REFERENCES workspace(id) ON DELETE CASCADE,
  actor_user_id text,
  action text NOT NULL,
  target_type text,
  target_id text,
  metadata jsonb,
  client text,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_event_workspace_idx ON audit_event (workspace_id, created_at DESC, id DESC);
CREATE INDEX audit_event_actor_idx ON audit_event (actor_user_id, created_at DESC);
