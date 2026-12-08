CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext UNIQUE NOT NULL,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'editor' CHECK (role IN ('admin', 'editor', 'viewer')),
  is_active     boolean NOT NULL DEFAULT true,
  storage_quota_bytes bigint CHECK (storage_quota_bytes IS NULL OR storage_quota_bytes >= 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE IF NOT EXISTS sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text UNIQUE NOT NULL,
  csrf_token   text NOT NULL,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS folders (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id  uuid REFERENCES folders(id) ON DELETE CASCADE,
  name       text NOT NULL,
  path       text UNIQUE NOT NULL,
  owner_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS folders_parent_idx ON folders(parent_id);

CREATE TABLE IF NOT EXISTS files (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  folder_id       uuid REFERENCES folders(id) ON DELETE SET NULL,
  name            text NOT NULL,
  path            text UNIQUE NOT NULL,
  mime_type       text NOT NULL,
  size            bigint NOT NULL CHECK (size >= 0),
  checksum_sha256 text NOT NULL,
  owner_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  is_public       boolean NOT NULL DEFAULT true,
  cache_ttl       integer CHECK (cache_ttl IS NULL OR (cache_ttl >= 0 AND cache_ttl <= 31536000)),
  width           integer,
  height          integer,
  thumbnail_key   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS files_folder_idx ON files(folder_id);
CREATE INDEX IF NOT EXISTS files_owner_idx ON files(owner_id);
CREATE INDEX IF NOT EXISTS files_created_idx ON files(created_at DESC);

CREATE TABLE IF NOT EXISTS api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  prefix       text UNIQUE NOT NULL,
  key_hash     text UNIQUE NOT NULL,
  scopes       text[] NOT NULL DEFAULT ARRAY['files:read']::text[],
  rate_limit_per_min integer,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  expires_at   timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX IF NOT EXISTS api_keys_user_idx ON api_keys(user_id);

CREATE TABLE IF NOT EXISTS settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          bigserial PRIMARY KEY,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_label text NOT NULL,
  action      text NOT NULL,
  target_type text,
  target_id   text,
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_created_idx ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS audit_action_idx ON audit_logs(action);

-- Traffic aggregates are kept independent of files so deleting an asset does
-- not erase historical statistics.
CREATE TABLE IF NOT EXISTS traffic_hourly (
  bucket   timestamptz PRIMARY KEY,
  requests bigint NOT NULL DEFAULT 0,
  bytes    bigint NOT NULL DEFAULT 0,
  s2xx     bigint NOT NULL DEFAULT 0,
  s3xx     bigint NOT NULL DEFAULT 0,
  s4xx     bigint NOT NULL DEFAULT 0,
  s5xx     bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS file_daily (
  file_id  uuid NOT NULL,
  path     text NOT NULL,
  day      date NOT NULL,
  requests bigint NOT NULL DEFAULT 0,
  bytes    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (file_id, day)
);
CREATE INDEX IF NOT EXISTS file_daily_day_idx ON file_daily(day DESC);

CREATE TABLE IF NOT EXISTS ingest_state (
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  byte_offset   bigint NOT NULL DEFAULT 0,
  file_identity text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
