-- Icon Photography CRM: leads table.
-- Paste this whole file into Cloudflare → Storage & Databases → D1 → icon-crm → Console, then click Execute.
CREATE TABLE IF NOT EXISTS leads (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  name        TEXT    NOT NULL,
  phone       TEXT    NOT NULL,
  email       TEXT,
  event_type  TEXT,
  event_date  TEXT,
  venue       TEXT,
  budget      TEXT,
  message     TEXT,
  source      TEXT    NOT NULL DEFAULT 'website',
  status      TEXT    NOT NULL DEFAULT 'new',
  notes       TEXT    NOT NULL DEFAULT '',
  follow_up   TEXT,
  updated_at  TEXT,
  updated_by  TEXT
);
CREATE INDEX IF NOT EXISTS leads_status  ON leads(status);
CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at);

-- Wishes from guests on the couples' wedding pages (created automatically too)
CREATE TABLE IF NOT EXISTS wishes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  couple      TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  text        TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'pending',
  ip_hash     TEXT,
  updated_at  TEXT,
  updated_by  TEXT
);
CREATE INDEX IF NOT EXISTS wishes_couple ON wishes(couple, status);

-- Bookings and their events (Haldi, Wedding, Reception...). Created automatically by the CRM.
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  lead_id INTEGER, name TEXT NOT NULL, phone TEXT, email TEXT, kind TEXT, package TEXT, amount INTEGER,
  status TEXT NOT NULL DEFAULT 'confirmed', notes TEXT NOT NULL DEFAULT '', updated_at TEXT, updated_by TEXT);
CREATE TABLE IF NOT EXISTS booking_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, booking_id INTEGER NOT NULL, name TEXT NOT NULL, date TEXT NOT NULL,
  start_time TEXT, end_time TEXT, venue TEXT, map TEXT, team TEXT, notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));

-- Money and delivery (created automatically by the CRM the first time it runs; listed here for reference)
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  kind TEXT NOT NULL, number TEXT NOT NULL, token TEXT NOT NULL UNIQUE, booking_id INTEGER, lead_id INTEGER,
  client_name TEXT NOT NULL, client_phone TEXT, client_email TEXT, issue_date TEXT NOT NULL, due_date TEXT,
  items TEXT NOT NULL DEFAULT '[]', discount INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL, updated_at TEXT, updated_by TEXT);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  booking_id INTEGER NOT NULL, doc_id INTEGER, amount INTEGER NOT NULL, paid_on TEXT NOT NULL, method TEXT NOT NULL, note TEXT, created_by TEXT);
CREATE TABLE IF NOT EXISTS deliverables (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  booking_id INTEGER NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo', due_date TEXT, delivered_on TEXT,
  link TEXT, owner TEXT, notes TEXT, updated_at TEXT, updated_by TEXT);

-- Client galleries (photos stay in Google Drive; created automatically by the CRM)
CREATE TABLE IF NOT EXISTS galleries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  booking_id INTEGER NOT NULL, folder_id TEXT NOT NULL, token TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  pick_limit INTEGER, allow_download INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open',
  photo_count INTEGER NOT NULL DEFAULT 0, submitted_at TEXT, updated_at TEXT, updated_by TEXT);
CREATE TABLE IF NOT EXISTS gallery_files (gallery_id INTEGER NOT NULL, file_id TEXT NOT NULL, name TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (gallery_id, file_id));
CREATE TABLE IF NOT EXISTS gallery_picks (gallery_id INTEGER NOT NULL, file_id TEXT NOT NULL,
  picked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), PRIMARY KEY (gallery_id, file_id));
