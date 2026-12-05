CREATE TABLE slp_hub (
  id uuid PRIMARY KEY,
  team_id integer NOT NULL REFERENCES team(id) ON DELETE CASCADE,
  name text NOT NULL,
  host text NOT NULL,
  os text NOT NULL,
  path text,
  toolkit_remote text,
  toolkit_commit text,
  installed_by_agent text,
  installed_by_provider text,
  updated_by_agent text,
  installed_at timestamptz,
  updated_at_source timestamptz,
  projects text[] NOT NULL DEFAULT '{}',
  owner_key_id text REFERENCES apikey(id) ON DELETE SET NULL,
  paseo_server_id text,
  paseo_app_base_url text,
  last_seen_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX slp_hub_team_seen_idx ON slp_hub (team_id, last_seen_at);
--> statement-breakpoint

CREATE TABLE slp_session (
  hub_id uuid NOT NULL REFERENCES slp_hub(id) ON DELETE CASCADE,
  team_id integer NOT NULL REFERENCES team(id) ON DELETE CASCADE,
  agent_id text NOT NULL,
  project_key text,
  role text,
  name text,
  provider text,
  model text,
  thinking text,
  parent_agent_id text,
  task_ref text,
  report_path text,
  cwd text,
  status_text text,
  paseo_workspace_id text,
  state text NOT NULL DEFAULT 'unknown',
  issue_id integer REFERENCES issue(id) ON DELETE SET NULL,
  issue_link_locked boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL,
  last_event_at timestamptz NOT NULL,
  archived_at timestamptz,
  UNIQUE (hub_id, agent_id)
);
CREATE INDEX slp_session_team_project_idx ON slp_session (team_id, project_key);
CREATE INDEX slp_session_hub_parent_idx ON slp_session (hub_id, parent_agent_id);
CREATE INDEX slp_session_team_name_idx ON slp_session (team_id, name);
CREATE INDEX slp_session_team_agent_idx ON slp_session (team_id, agent_id);
CREATE INDEX slp_session_team_issue_idx ON slp_session (team_id, issue_id);
--> statement-breakpoint

CREATE TABLE slp_session_event (
  id bigserial PRIMARY KEY,
  hub_id uuid NOT NULL REFERENCES slp_hub(id) ON DELETE CASCADE,
  agent_id text NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  ts timestamptz NOT NULL,
  dedup_key text NOT NULL UNIQUE
);
CREATE INDEX slp_session_event_hub_agent_ts_idx ON slp_session_event (hub_id, agent_id, ts);
