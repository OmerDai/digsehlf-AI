-- Admin tools and member privacy:
--   suspending members, hiding titles, a log of admin actions,
--   two-step login (authenticator app codes), and private profiles.

ALTER TABLE users
  ADD COLUMN suspended_at      TIMESTAMPTZ,
  ADD COLUMN suspended_reason  TEXT,
  ADD COLUMN profile_private   BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN totp_secret       TEXT,          -- base32; set while setting up, kept once confirmed
  ADD COLUMN totp_enabled_at   TIMESTAMPTZ,
  ADD COLUMN totp_backup_codes TEXT[] NOT NULL DEFAULT '{}', -- SHA-256 hashes of one-time backup codes
  ADD COLUMN totp_last_step    BIGINT;        -- the last code's time step, so a code can't be used twice

-- Hidden titles stay in the database (members keep their history) but nobody else sees them.
ALTER TABLE items ADD COLUMN hidden_at TIMESTAMPTZ;
CREATE INDEX items_hidden_idx ON items (hidden_at) WHERE hidden_at IS NOT NULL;

-- Every admin action that changes members or the catalog, newest first.
CREATE TABLE admin_log (
  id           SERIAL PRIMARY KEY,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  admin_id     INT REFERENCES users(id) ON DELETE SET NULL,
  admin_name   TEXT NOT NULL,             -- kept even if the admin's account is deleted
  action       TEXT NOT NULL,
  target_type  TEXT,                      -- user | item | review
  target_id    INT,
  target_label TEXT,
  details      JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX admin_log_created_idx ON admin_log (created_at DESC);

-- A login that passed the password and is waiting for its two-step code (5 minutes).
CREATE TABLE login_challenges (
  token_hash TEXT PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempts   INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL
);
