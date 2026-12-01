CREATE TABLE workspace_portal (
  id serial PRIMARY KEY,
  workspace_id integer NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT false,
  name text NOT NULL DEFAULT '',
  slug text NOT NULL UNIQUE,
  project_key text,
  target_column_id integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE portal_requester (
  id serial PRIMARY KEY,
  workspace_id integer NOT NULL,
  email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, email)
);

CREATE TABLE portal_code (
  id serial PRIMARY KEY,
  requester_id integer NOT NULL REFERENCES portal_requester(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  consumed_at timestamptz
);

CREATE TABLE portal_session (
  id serial PRIMARY KEY,
  requester_id integer NOT NULL REFERENCES portal_requester(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX portal_session_token_idx ON portal_session (token_hash);

CREATE TABLE portal_request (
  id serial PRIMARY KEY,
  issue_id integer NOT NULL UNIQUE REFERENCES issue(id) ON DELETE CASCADE,
  requester_id integer NOT NULL REFERENCES portal_requester(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX portal_request_requester_idx ON portal_request (requester_id);

-- The comments a team member chose to share with the requester. A side table rather
-- than a column on the core activity row, so upstream keeps a zero diff.
CREATE TABLE portal_visible_comment (
  comment_id integer PRIMARY KEY REFERENCES issue_activity(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
