-- NexaBrowser SQLite Database Schema
-- Compatible with Node.js built-in node:sqlite (DatabaseSync) and SQLite 3

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profile_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proxies (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('http', 'https', 'socks5')),
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  password_secret TEXT NOT NULL DEFAULT '',
  resolved_ip TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT 'US',
  city TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  isp TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unchecked' CHECK (status IN ('unchecked', 'connected', 'failed')),
  latency_ms INTEGER,
  last_checked_at TEXT,
  fraud_score INTEGER,
  fraud_level TEXT,
  blacklisted INTEGER NOT NULL DEFAULT 0,
  is_datacenter INTEGER NOT NULL DEFAULT 0,
  fraud_signals_json TEXT NOT NULL DEFAULT '[]',
  last_fraud_check_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  serial_number INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  group_id TEXT NOT NULL,
  platform_account TEXT NOT NULL DEFAULT 'General',
  notes TEXT NOT NULL DEFAULT '',
  proxy_json TEXT NOT NULL,
  proxy_password_secret TEXT NOT NULL DEFAULT '',
  fingerprint_json TEXT NOT NULL,
  locale_json TEXT NOT NULL,
  cookie_storage_json TEXT NOT NULL,
  extensions_json TEXT NOT NULL DEFAULT '[]',
  bookmarks_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive')),
  trashed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  FOREIGN KEY (group_id) REFERENCES profile_groups(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL DEFAULT '',
  target_name TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
