-- Normandy TV D1 Cache & Sports Health-Check Schema

CREATE TABLE IF NOT EXISTS actor_cache (
  actor_id INTEGER PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS worked_with_cache (
  actor_id INTEGER PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS xray_cache (
  cache_key TEXT PRIMARY KEY,
  media_id TEXT NOT NULL,
  timestamp_bucket INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_xray_media ON xray_cache(media_id, timestamp_bucket);

CREATE TABLE IF NOT EXISTS m3u_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'fallback',
  last_synced_at INTEGER
);

CREATE TABLE IF NOT EXISTS m3u_channels (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'fallback',
  name TEXT NOT NULL,
  clean_name TEXT NOT NULL,
  logo TEXT,
  group_title TEXT,
  tvg_id TEXT,
  url TEXT NOT NULL,
  badges_json TEXT,
  is_healthy INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER,
  last_checked_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_m3u_healthy ON m3u_channels(is_healthy, priority);

CREATE TABLE IF NOT EXISTS sports_cache (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
