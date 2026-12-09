-- Authentication: email tokens, refresh sessions, login lockout.
-- Only the 'auth' context (the auth service) can touch these tables.

ALTER TABLE users
  ADD COLUMN failed_logins int NOT NULL DEFAULT 0,
  ADD COLUMN locked_until  timestamptz,
  ADD COLUMN password_changed_at timestamptz NOT NULL DEFAULT now();

-- Single-use tokens sent by email. Only a SHA-256 hash of the token is stored.
CREATE TABLE email_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_tokens_user_idx ON email_tokens (user_id, purpose);

-- Refresh sessions. Rotated on every refresh; a reused (already rotated) token revokes the whole family.
CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id    uuid NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  replaced_by  uuid REFERENCES sessions(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_family_idx ON sessions (family_id);

ALTER TABLE email_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions     ENABLE ROW LEVEL SECURITY;
CREATE POLICY email_tokens_auth ON email_tokens USING (app_role() = 'auth') WITH CHECK (app_role() = 'auth');
CREATE POLICY sessions_auth     ON sessions     USING (app_role() = 'auth') WITH CHECK (app_role() = 'auth');

GRANT SELECT, INSERT, UPDATE, DELETE ON email_tokens, sessions TO surveylab_app;
