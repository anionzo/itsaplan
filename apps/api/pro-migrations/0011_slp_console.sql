CREATE TABLE slp_console_config (
  team_id integer PRIMARY KEY,
  console_origin text,
  password_sync_enabled boolean NOT NULL DEFAULT false,
  embed_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE slp_console_profile (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id integer NOT NULL,
  server_id text NOT NULL,
  label text,
  profile_ciphertext text NOT NULL,
  profile_iv text NOT NULL,
  profile_auth_tag text NOT NULL,
  trust_fingerprint text NOT NULL,
  password_ciphertext text,
  password_iv text,
  password_auth_tag text,
  trusted_by text,
  trusted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT slp_console_profile_team_server_key UNIQUE (team_id, server_id)
);

CREATE TABLE slp_console_bootstrap (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id integer NOT NULL,
  user_id text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX slp_console_bootstrap_team_idx ON slp_console_bootstrap (team_id, created_at);
