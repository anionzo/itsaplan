ALTER TABLE slp_session
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
