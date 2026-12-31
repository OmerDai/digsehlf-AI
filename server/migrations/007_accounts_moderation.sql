-- Accounts: verified emails, password resets, email changes, accepted terms.
-- Moderation: reports on reviews, blocking members.
-- Support: visitors who aren't logged in (e.g. locked out) can write to the team.

ALTER TABLE users
  ADD COLUMN email_verified_at TIMESTAMPTZ,
  ADD COLUMN terms_accepted_at TIMESTAMPTZ;

-- One-time links sent by email. Only a SHA-256 hash of the token is kept.
-- purpose: verify_email | reset_password | change_email (new_email holds the address to switch to)
CREATE TABLE account_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password', 'change_email')),
  new_email  TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX account_tokens_user_idx ON account_tokens (user_id, purpose);

-- Conversations started by visitors who aren't logged in: answered by email.
ALTER TABLE support_threads
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN guest_email TEXT,
  ADD COLUMN guest_name TEXT,
  ADD CONSTRAINT support_threads_who CHECK (user_id IS NOT NULL OR guest_email IS NOT NULL);

-- Members report reviews; admins remove the review or dismiss the report.
CREATE TABLE review_reports (
  id          SERIAL PRIMARY KEY,
  review_id   INT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  reporter_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  dismissed_at TIMESTAMPTZ,
  UNIQUE (review_id, reporter_id)
);
CREATE INDEX review_reports_open_idx ON review_reports (created_at) WHERE dismissed_at IS NULL;

-- Blocking: the blocker stops seeing the other member's reviews and activity,
-- and neither can follow the other.
CREATE TABLE blocks (
  blocker_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX blocks_blocked_idx ON blocks (blocked_id);
