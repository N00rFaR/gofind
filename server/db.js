'use strict';
// SQLite database: the one shared source of truth for students and staff.
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const config = require('./config');

const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  aui_id        TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('student','staff')),
  password_hash TEXT,              -- only used by the local (development) directory
  source        TEXT NOT NULL DEFAULT 'local', -- 'local' or 'ldap'
  theme         TEXT NOT NULL DEFAULT 'light' CHECK (theme IN ('light','dark')),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reports (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code            TEXT NOT NULL UNIQUE,
  type            TEXT NOT NULL CHECK (type IN ('lost','found')),
  user_id         INTEGER NOT NULL REFERENCES users(id),
  item_name       TEXT NOT NULL,
  category        TEXT NOT NULL,
  color           TEXT,
  description     TEXT NOT NULL,
  features        TEXT,           -- distinguishing characteristics
  area            TEXT NOT NULL,  -- campus area id
  location_detail TEXT,           -- exact spot, free text
  event_date      TEXT NOT NULL,  -- YYYY-MM-DD: when lost / found
  event_time      TEXT,           -- approximate time, free text or HH:MM
  handed_in       TEXT,           -- found reports: where the item is now
  contact_phone   TEXT,
  image_file      TEXT,
  status          TEXT NOT NULL DEFAULT 'submitted',
  matched_report_id INTEGER REFERENCES reports(id),
  client_key      TEXT,           -- idempotency key from the form, stops double submits
  staff_seen_at   TEXT,           -- NULL = new report the staff have not opened yet
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, client_key)
);
CREATE INDEX IF NOT EXISTS idx_reports_user ON reports(user_id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);

CREATE TABLE IF NOT EXISTS report_updates (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id   INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  status      TEXT,              -- new status, or NULL for a note only
  note        TEXT,
  visibility  TEXT NOT NULL DEFAULT 'reporter' CHECK (visibility IN ('reporter','staff')),
  actor_id    INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_updates_report ON report_updates(report_id);

CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id   INTEGER REFERENCES reports(id) ON DELETE CASCADE,
  message     TEXT NOT NULL,
  read_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id    INTEGER,
  action      TEXT NOT NULL,
  detail      TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT OR IGNORE INTO counters(name, value) VALUES ('report', 1000);
`);

function now() {
  return new Date().toISOString();
}

// Report codes: GF-L-1001 (lost) / GF-F-1002 (found). One shared counter,
// incremented inside the insert transaction so codes are never reused.
const bumpCounter = db.prepare("UPDATE counters SET value = value + 1 WHERE name = 'report' RETURNING value");
function nextReportCode(type) {
  const { value } = bumpCounter.get();
  return `GF-${type === 'found' ? 'F' : 'L'}-${value}`;
}

function audit(actorId, action, detail) {
  db.prepare('INSERT INTO audit_log(actor_id, action, detail) VALUES (?,?,?)').run(actorId ?? null, action, detail ? JSON.stringify(detail) : null);
}

// Development directory accounts. These are NOT real AUI accounts. They exist so
// the app can be run and tested before it is connected to AUI's directory.
const DEV_ACCOUNTS = [
  { aui_id: '110001', email: 'test.student@aui.ma', name: 'Salma Test (Student)', role: 'student' },
  { aui_id: '110002', email: 'test.student2@aui.ma', name: 'Youssef Test (Student)', role: 'student' },
  { aui_id: '900001', email: 'test.staff@aui.ma', name: 'Lost & Found Desk (Staff)', role: 'staff' },
];

function seedDevAccounts() {
  if (!config.seedDevAccounts) return;
  // The password comes only from the environment, never from the code.
  const password = process.env.DEV_ACCOUNT_PASSWORD;
  if (!password) {
    console.warn('[setup] DEV_ACCOUNT_PASSWORD is not set, so no test accounts were created. See .env.example.');
    return;
  }
  const insert = db.prepare(
    "INSERT OR IGNORE INTO users (aui_id, email, name, role, password_hash, source) VALUES (@aui_id, @email, @name, @role, @hash, 'local')"
  );
  const hash = bcrypt.hashSync(password, 10);
  for (const a of DEV_ACCOUNTS) insert.run({ ...a, hash });
}
seedDevAccounts();

module.exports = { db, now, nextReportCode, audit, DEV_ACCOUNTS };
