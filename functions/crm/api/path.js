// /crm/api/* — private CRM data, protected by a username + password login.
//
// Settings needed in Cloudflare Pages → dlensphotography → Settings:
//   Binding: DB        → the D1 database "dlens-crm"
//   Secret:  GOOGLE_API_KEY → Google API key with the Drive API turned on (for client galleries)
//   Secret:  CRM_USERS → the team's logins, written as  username:password, username:password
//                        e.g.  owner:Long-Password-1
//                        (usernames: letters/numbers; passwords: at least 10 characters, no commas)
// Changing CRM_USERS logs everyone out, so it doubles as "log out all devices".

const STATUSES = ['new', 'contacted', 'quoted', 'booked', 'lost'];
const SOURCES = ['website', 'whatsapp', 'phone', 'instagram', 'referral', 'walk-in', 'other'];
const COOKIE = '__Host-dlens_crm';
const SESSION_DAYS = 7;
const MAX_FAILS = 10, FAIL_WINDOW_MIN = 15;

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', ...extraHeaders } });
}

// Creates the leads table the first time the site talks to a fresh database (safe to run every time).
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS leads (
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
)`,
  `CREATE INDEX IF NOT EXISTS leads_status  ON leads(status)`,
  `CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at)`,
  `CREATE TABLE IF NOT EXISTS wishes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  couple      TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  text        TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'pending',
  ip_hash     TEXT,
  updated_at  TEXT,
  updated_by  TEXT
)`,
  `CREATE INDEX IF NOT EXISTS wishes_couple ON wishes(couple, status)`,
  `CREATE TABLE IF NOT EXISTS bookings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  lead_id     INTEGER,
  name        TEXT    NOT NULL,
  phone       TEXT,
  email       TEXT,
  kind        TEXT,
  package     TEXT,
  amount      INTEGER,
  status      TEXT    NOT NULL DEFAULT 'confirmed',
  notes       TEXT    NOT NULL DEFAULT '',
  updated_at  TEXT,
  updated_by  TEXT
)`,
  `CREATE INDEX IF NOT EXISTS bookings_lead ON bookings(lead_id)`,
  `CREATE TABLE IF NOT EXISTS booking_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id  INTEGER NOT NULL,
  name        TEXT    NOT NULL,
  date        TEXT    NOT NULL,
  start_time  TEXT,
  end_time    TEXT,
  venue       TEXT,
  map         TEXT,
  team        TEXT,
  notes       TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`,
  `CREATE INDEX IF NOT EXISTS events_date ON booking_events(date)`,
  `CREATE INDEX IF NOT EXISTS events_booking ON booking_events(booking_id)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS docs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  kind        TEXT    NOT NULL,
  number      TEXT    NOT NULL,
  token       TEXT    NOT NULL UNIQUE,
  booking_id  INTEGER,
  lead_id     INTEGER,
  client_name TEXT    NOT NULL,
  client_phone TEXT,
  client_email TEXT,
  issue_date  TEXT    NOT NULL,
  due_date    TEXT,
  items       TEXT    NOT NULL DEFAULT '[]',
  discount    INTEGER NOT NULL DEFAULT 0,
  notes       TEXT    NOT NULL DEFAULT '',
  status      TEXT    NOT NULL,
  updated_at  TEXT,
  updated_by  TEXT
)`,
  `CREATE INDEX IF NOT EXISTS docs_booking ON docs(booking_id)`,
  `CREATE TABLE IF NOT EXISTS payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  booking_id  INTEGER NOT NULL,
  doc_id      INTEGER,
  amount      INTEGER NOT NULL,
  paid_on     TEXT    NOT NULL,
  method      TEXT    NOT NULL,
  note        TEXT,
  created_by  TEXT
)`,
  `CREATE INDEX IF NOT EXISTS payments_booking ON payments(booking_id)`,
  `CREATE TABLE IF NOT EXISTS deliverables (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  booking_id  INTEGER NOT NULL,
  name        TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'todo',
  due_date    TEXT,
  delivered_on TEXT,
  link        TEXT,
  owner       TEXT,
  notes       TEXT,
  updated_at  TEXT,
  updated_by  TEXT
)`,
  `CREATE INDEX IF NOT EXISTS deliverables_booking ON deliverables(booking_id)`,
  `CREATE TABLE IF NOT EXISTS galleries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  booking_id  INTEGER NOT NULL,
  folder_id   TEXT    NOT NULL,
  token       TEXT    NOT NULL UNIQUE,
  title       TEXT    NOT NULL,
  pick_limit  INTEGER,
  allow_download INTEGER NOT NULL DEFAULT 0,
  status      TEXT    NOT NULL DEFAULT 'open',
  photo_count INTEGER NOT NULL DEFAULT 0,
  submitted_at TEXT,
  updated_at  TEXT,
  updated_by  TEXT
)`,
  `CREATE INDEX IF NOT EXISTS galleries_booking ON galleries(booking_id)`,
  `CREATE TABLE IF NOT EXISTS gallery_files (
  gallery_id  INTEGER NOT NULL,
  file_id     TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  section     TEXT    NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (gallery_id, file_id)
)`,
  `CREATE TABLE IF NOT EXISTS gallery_picks (
  gallery_id  INTEGER NOT NULL,
  file_id     TEXT    NOT NULL,
  picked_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (gallery_id, file_id)
)`
];
let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  for (const s of SCHEMA) await env.DB.prepare(s).run();
  schemaReady = true;
}

// ---------- users & sessions ----------
export function parseUsers(raw) {
  const users = {};
  for (const part of String(raw || '').split(',')) {
    const i = part.indexOf(':');
    if (i < 1) continue;
    const u = part.slice(0, i).trim().toLowerCase(), p = part.slice(i + 1).trim();
    if (/^[a-z0-9._-]{2,32}$/.test(u) && p.length >= 10) users[u] = p;
  }
  return users;
}
const te = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hmacKey(env) {
  // the signing key is derived from the logins themselves, so changing any password ends every session
  const seed = await crypto.subtle.digest('SHA-256', te.encode('dlens-crm-session-v1|' + (env.CRM_USERS || '')));
  return crypto.subtle.importKey('raw', seed, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function sameSecret(a, b) {
  // constant-time compare via hashing both sides
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', te.encode(a)), crypto.subtle.digest('SHA-256', te.encode(b))]);
  const X = new Uint8Array(x), Y = new Uint8Array(y); let d = 0;
  for (let i = 0; i < X.length; i++) d |= X[i] ^ Y[i];
  return d === 0;
}
export async function makeSession(env, user) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const body = `${user}.${exp}`;
  const sig = hex(await crypto.subtle.sign('HMAC', await hmacKey(env), te.encode(body)));
  return `${body}.${sig}`;
}
export async function readSession(request, env) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE.replace(/[-_]/g, '\\$&') + '=([^;]+)'));
  if (!m) return null;
  const [user, exp, sig] = decodeURIComponent(m[1]).split('.');
  if (!user || !exp || !sig || !/^[0-9a-f]{64}$/.test(sig)) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(env), Uint8Array.from(sig.match(/../g), h => parseInt(h, 16)), te.encode(`${user}.${exp}`));
  if (!ok) return null;
  if (!parseUsers(env.CRM_USERS)[user]) return null;   // removed users are out immediately
  return user;
}
const setCookie = (v, maxAge) => `${COOKIE}=${encodeURIComponent(v)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

async function ensureAttemptsTable(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT NOT NULL, at INTEGER NOT NULL)').run();
}
async function login(request, env, body) {
  const users = parseUsers(env.CRM_USERS);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Math.floor(Date.now() / 1000);
  await ensureAttemptsTable(env);
  await env.DB.prepare('DELETE FROM login_attempts WHERE at < ?').bind(now - 86400).run();
  const fails = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND at > ?').bind(ip, now - FAIL_WINDOW_MIN * 60).first();
  if (fails && fails.n >= MAX_FAILS) return json({ error: 'too-many' }, 429);
  const u = String(body.username || '').trim().toLowerCase(), p = String(body.password || '');
  const expected = users[u];
  const good = await sameSecret(p, expected || '\u0000no-such-user');
  if (!expected || !good) {
    await env.DB.prepare('INSERT INTO login_attempts (ip, at) VALUES (?, ?)').bind(ip, now).run();
    return json({ error: 'wrong' }, 401);
  }
  return json({ ok: true, user: u }, 200, { 'Set-Cookie': setCookie(await makeSession(env, u), SESSION_DAYS * 86400) });
}

// ---------- leads ----------
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v);

async function listLeads(env, url) {
  const status = url.searchParams.get('status') || '';
  const q = clip(url.searchParams.get('q'), 60);
  let sql = 'SELECT leads.*, (SELECT id FROM bookings WHERE bookings.lead_id = leads.id ORDER BY id DESC LIMIT 1) AS booking_id, (SELECT number FROM docs WHERE docs.lead_id = leads.id AND kind = \'quote\' ORDER BY id DESC LIMIT 1) AS quote_number, (SELECT token FROM docs WHERE docs.lead_id = leads.id AND kind = \'quote\' ORDER BY id DESC LIMIT 1) AS quote_token FROM leads', where = [], args = [];
  if (STATUSES.includes(status)) { where.push('status = ?'); args.push(status); }
  if (q) { where.push('(name LIKE ? OR phone LIKE ? OR venue LIKE ? OR email LIKE ?)'); const like = '%' + q.replace(/[%_]/g, '') + '%'; args.push(like, like, like, like); }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY created_at DESC LIMIT 500';
  const { results } = await env.DB.prepare(sql).bind(...args).all();
  const counts = {};
  const c = await env.DB.prepare('SELECT status, COUNT(*) AS n FROM leads GROUP BY status').all();
  for (const r of c.results) counts[r.status] = r.n;
  const due = await env.DB.prepare("SELECT COUNT(*) AS n FROM leads WHERE follow_up IS NOT NULL AND follow_up <= date('now','+5 hours','+30 minutes') AND status NOT IN ('booked','lost')").first();
  return { leads: results, counts, followUpsDue: due ? due.n : 0 };
}
async function updateLead(env, id, body, who) {
  const sets = [], args = [];
  if ('status' in body) { if (!STATUSES.includes(body.status)) return { error: 'status' }; sets.push('status = ?'); args.push(body.status); }
  if ('notes' in body) { sets.push('notes = ?'); args.push(clip(body.notes, 4000)); }
  if ('follow_up' in body) { const f = clip(body.follow_up, 10); if (f && !isDate(f)) return { error: 'follow_up' }; sets.push('follow_up = ?'); args.push(f || null); }
  if (!sets.length) return { error: 'nothing' };
  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')", 'updated_by = ?'); args.push(who);
  const r = await env.DB.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).bind(...args, id).run();
  if (!r.meta || !r.meta.changes) return { error: 'not-found' };
  return { ok: true, lead: await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(id).first() };
}
async function addLead(env, b, who) {
  const name = clip(b.name, 80), phone = clip(b.phone, 20);
  if (name.length < 2 || phone.replace(/\D/g, '').length < 8) return { error: 'invalid' };
  const ed = clip(b.event_date, 10);
  const source = SOURCES.includes(b.source) ? b.source : 'other';
  await env.DB.prepare('INSERT INTO leads (name, phone, email, event_type, event_date, venue, budget, message, source, notes, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\'),?)')
    .bind(name, phone, clip(b.email, 120) || null, clip(b.event_type, 40) || 'Other', isDate(ed) ? ed : null, clip(b.venue, 120) || null, clip(b.budget, 20) || null, null, source, clip(b.notes, 4000), who).run();
  return { ok: true };
}

// ---------- wishes (from the couples' pages) ----------
async function listWishes(env, url) {
  const status = url.searchParams.get('status') === 'approved' ? 'approved' : 'pending';
  const { results } = await env.DB.prepare('SELECT id, created_at, couple, name, text, status, updated_by FROM wishes WHERE status = ? ORDER BY created_at DESC LIMIT 500').bind(status).all();
  const c = await env.DB.prepare('SELECT status, COUNT(*) AS n FROM wishes GROUP BY status').all();
  const counts = { pending: 0, approved: 0 };
  for (const r of c.results) counts[r.status] = r.n;
  return { wishes: results, counts };
}

// ---------- bookings & calendar ----------
const BOOKING_STATUSES = ['confirmed', 'completed', 'cancelled'];
const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const todayIST = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

function cleanEvent(b) {
  const e = {
    name: clip(b.name, 40), date: clip(b.date, 10), start_time: clip(b.start_time, 5) || null, end_time: clip(b.end_time, 5) || null,
    venue: clip(b.venue, 160) || null, map: clip(b.map, 500) || null, team: clip(b.team, 200) || null, notes: clip(b.notes, 1000) || null
  };
  if (e.name.length < 2) return { error: 'event-name' };
  if (!isDate(e.date)) return { error: 'event-date' };
  if (e.start_time && !isTime(e.start_time)) return { error: 'event-time' };
  if (e.end_time && !isTime(e.end_time)) return { error: 'event-time' };
  if (e.map && !/^https:\/\//i.test(e.map)) return { error: 'event-map' };
  return { e };
}
function cleanBooking(b, partial) {
  const o = {};
  if (!partial || 'name' in b) { o.name = clip(b.name, 80); if (o.name.length < 2) return { error: 'name' }; }
  if (!partial || 'phone' in b) o.phone = clip(b.phone, 20) || null;
  if (!partial || 'email' in b) o.email = clip(b.email, 120) || null;
  if (!partial || 'kind' in b) o.kind = clip(b.kind, 40) || null;
  if (!partial || 'package' in b) o.package = clip(b.package, 300) || null;
  if (!partial || 'amount' in b) {
    const raw = String(b.amount == null ? '' : b.amount).replace(/[,\s₹]/g, '');
    if (raw === '') o.amount = null;
    else if (/^\d{1,9}$/.test(raw)) o.amount = Number(raw);
    else return { error: 'amount' };
  }
  if (!partial || 'notes' in b) o.notes = clip(b.notes, 4000);
  if ('status' in b) { if (!BOOKING_STATUSES.includes(b.status)) return { error: 'status' }; o.status = b.status; }
  return { o };
}
async function clashesOn(env, date, excludeEventId) {
  const { results } = await env.DB.prepare(
    "SELECT e.id, e.name, e.date, e.start_time, e.end_time, e.venue, e.team, b.id AS booking_id, b.name AS booking_name FROM booking_events e JOIN bookings b ON b.id = e.booking_id WHERE e.date = ? AND e.id != ? AND b.status != 'cancelled' ORDER BY e.start_time"
  ).bind(date, excludeEventId || 0).all();
  return results;
}
async function getBooking(env, id) {
  const b = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
  if (!b) return null;
  const { results } = await env.DB.prepare('SELECT * FROM booking_events WHERE booking_id = ? ORDER BY date, start_time').bind(id).all();
  b.events = results;
  b.payments = (await env.DB.prepare('SELECT * FROM payments WHERE booking_id = ? ORDER BY paid_on, id').bind(id).all()).results;
  b.docs = (await env.DB.prepare('SELECT * FROM docs WHERE booking_id = ? ORDER BY id').bind(id).all()).results.map(shapeDoc);
  b.deliverables = (await env.DB.prepare('SELECT * FROM deliverables WHERE booking_id = ? ORDER BY id').bind(id).all()).results;
  b.galleries = (await env.DB.prepare(GALLERY_SELECT + ' WHERE g.booking_id = ? ORDER BY g.id').bind(id).all()).results;
  b.money = moneyOf(b);
  return b;
}
async function listBookings(env, url) {
  const view = ['upcoming', 'past', 'cancelled', 'all'].includes(url.searchParams.get('view')) ? url.searchParams.get('view') : 'upcoming';
  const q = clip(url.searchParams.get('q'), 60).toLowerCase();
  const today = todayIST();
  const { results: bookings } = await env.DB.prepare('SELECT * FROM bookings ORDER BY id DESC LIMIT 2000').all();
  const { results: events } = await env.DB.prepare('SELECT * FROM booking_events ORDER BY date, start_time LIMIT 10000').all();
  const by = {}, pay = {}, dcs = {}, dlv = {};
  for (const e of events) (by[e.booking_id] = by[e.booking_id] || []).push(e);
  for (const p of (await env.DB.prepare('SELECT * FROM payments ORDER BY paid_on, id LIMIT 20000').all()).results) (pay[p.booking_id] = pay[p.booking_id] || []).push(p);
  for (const d of (await env.DB.prepare('SELECT * FROM docs WHERE booking_id IS NOT NULL ORDER BY id LIMIT 5000').all()).results) (dcs[d.booking_id] = dcs[d.booking_id] || []).push(shapeDoc(d));
  for (const d of (await env.DB.prepare('SELECT * FROM deliverables ORDER BY id LIMIT 20000').all()).results) (dlv[d.booking_id] = dlv[d.booking_id] || []).push(d);
  const gal = {};
  for (const g of (await env.DB.prepare(GALLERY_SELECT + ' ORDER BY g.id LIMIT 3000').all()).results) (gal[g.booking_id] = gal[g.booking_id] || []).push(g);
  const counts = { upcoming: 0, past: 0, cancelled: 0, all: bookings.length };
  const out = [];
  for (const b of bookings) {
    b.events = by[b.id] || []; b.payments = pay[b.id] || []; b.docs = dcs[b.id] || []; b.deliverables = dlv[b.id] || []; b.galleries = gal[b.id] || []; b.money = moneyOf(b);
    const next = b.events.find(e => e.date >= today);
    b.next_date = next ? next.date : null;
    b.last_date = b.events.length ? b.events[b.events.length - 1].date : null;
    const v = b.status === 'cancelled' ? 'cancelled' : (b.next_date || !b.events.length) && b.status !== 'completed' ? 'upcoming' : 'past';
    counts[v]++;
    if (view !== 'all' && v !== view) continue;
    if (q && ![b.name, b.phone, b.email, b.package, ...b.events.map(e => e.venue)].some(x => (x || '').toLowerCase().includes(q))) continue;
    out.push(b);
  }
  if (view === 'upcoming') out.sort((a, b) => (a.next_date || '9999').localeCompare(b.next_date || '9999') || b.id - a.id);
  else if (view === 'past') out.sort((a, b) => (b.last_date || '').localeCompare(a.last_date || ''));
  return { bookings: out, counts, today };
}
async function addBooking(env, body, who) {
  const c = cleanBooking(body, false); if (c.error) return c;
  let ev = null;
  if (body.first_event && body.first_event.date) { const x = cleanEvent(body.first_event); if (x.error) return x; ev = x.e; }
  const leadId = /^\d+$/.test(String(body.lead_id || '')) ? Number(body.lead_id) : null;
  const o = c.o;
  const r = await env.DB.prepare(`INSERT INTO bookings (lead_id, name, phone, email, kind, package, amount, notes, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,${now},?)`)
    .bind(leadId, o.name, o.phone, o.email, o.kind, o.package, o.amount, o.notes || '', who).run();
  const id = r.meta && r.meta.last_row_id;
  let clashes = [];
  if (ev) {
    clashes = await clashesOn(env, ev.date, 0);
    await env.DB.prepare('INSERT INTO booking_events (booking_id, name, date, start_time, end_time, venue, map, team, notes) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(id, ev.name, ev.date, ev.start_time, ev.end_time, ev.venue, ev.map, ev.team, ev.notes).run();
  }
  if (leadId) await env.DB.prepare(`UPDATE leads SET status = 'booked', updated_at = ${now}, updated_by = ? WHERE id = ?`).bind(who, leadId).run();
  return { ok: true, booking: await getBooking(env, id), clashes };
}
async function updateBooking(env, id, body, who) {
  const c = cleanBooking(body, true); if (c.error) return c;
  const keys = Object.keys(c.o); if (!keys.length) return { error: 'nothing' };
  const r = await env.DB.prepare(`UPDATE bookings SET ${keys.map(k => k + ' = ?').join(', ')}, updated_at = ${now}, updated_by = ? WHERE id = ?`)
    .bind(...keys.map(k => c.o[k]), who, id).run();
  if (!r.meta || !r.meta.changes) return { error: 'not-found' };
  return { ok: true, booking: await getBooking(env, id) };
}
async function saveEvent(env, bookingId, eventId, body, who) {
  const x = cleanEvent(body); if (x.error) return x;
  const e = x.e;
  if (eventId) {
    const r = await env.DB.prepare('UPDATE booking_events SET name=?, date=?, start_time=?, end_time=?, venue=?, map=?, team=?, notes=? WHERE id = ?')
      .bind(e.name, e.date, e.start_time, e.end_time, e.venue, e.map, e.team, e.notes, eventId).run();
    if (!r.meta || !r.meta.changes) return { error: 'not-found' };
    bookingId = (await env.DB.prepare('SELECT booking_id FROM booking_events WHERE id = ?').bind(eventId).first()).booking_id;
  } else {
    if (!(await env.DB.prepare('SELECT id FROM bookings WHERE id = ?').bind(bookingId).first())) return { error: 'not-found' };
    await env.DB.prepare('INSERT INTO booking_events (booking_id, name, date, start_time, end_time, venue, map, team, notes) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(bookingId, e.name, e.date, e.start_time, e.end_time, e.venue, e.map, e.team, e.notes).run();
  }
  await env.DB.prepare(`UPDATE bookings SET updated_at = ${now}, updated_by = ? WHERE id = ?`).bind(who, bookingId).run();
  const clashes = (await clashesOn(env, e.date, eventId || 0)).filter(c => c.booking_id !== bookingId);
  return { ok: true, booking: await getBooking(env, bookingId), clashes };
}
async function calendar(env, url) {
  let m = clip(url.searchParams.get('month'), 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) m = todayIST().slice(0, 7);
  const { results } = await env.DB.prepare(
    "SELECT e.*, b.name AS booking_name, b.kind AS booking_kind, b.status AS booking_status FROM booking_events e JOIN bookings b ON b.id = e.booking_id WHERE e.date >= ? AND e.date <= ? ORDER BY e.date, e.start_time"
  ).bind(m + '-01', m + '-31').all();
  return { month: m, today: todayIST(), events: results };
}

// ---------- studio settings (shown on quotes and invoices) ----------
const SETTING_KEYS = ['business_name', 'address', 'phone', 'email', 'upi_id', 'bank_details', 'quote_terms', 'invoice_terms'];
const SETTING_DEFAULTS = { business_name: 'DLens Photography', phone: '', email: '', address: 'Church Street, Opposite to High Gates Hotel, Bengaluru 560001' };
async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = { ...SETTING_DEFAULTS };
  for (const r of results) if (SETTING_KEYS.includes(r.key)) s[r.key] = r.value;
  for (const k of SETTING_KEYS) if (s[k] == null) s[k] = '';
  return s;
}
async function saveSettings(env, body) {
  for (const k of SETTING_KEYS) {
    if (!(k in body)) continue;
    const v = clip(body[k], k.endsWith('terms') || k === 'bank_details' || k === 'address' ? 2000 : 120);
    await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v).run();
  }
  return { ok: true, settings: await getSettings(env) };
}

// ---------- quotes & invoices ----------
const DOC_KINDS = ['quote', 'invoice'];
const QUOTE_STATUSES = ['draft', 'sent', 'accepted', 'declined'];
const INVOICE_STATUSES = ['open', 'void'];
const money = v => { const raw = String(v == null ? '' : v).replace(/[,\s₹]/g, ''); return /^\d{1,9}$/.test(raw) ? Number(raw) : raw === '' ? 0 : NaN; };
function newToken() { const b = new Uint8Array(18); crypto.getRandomValues(b); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_'); }
function docTotals(d) {
  const items = Array.isArray(d.items) ? d.items : JSON.parse(d.items || '[]');
  const subtotal = items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  return { subtotal, total: Math.max(0, subtotal - (Number(d.discount) || 0)) };
}
function cleanItems(raw) {
  if (!Array.isArray(raw)) return { error: 'items' };
  const items = [];
  for (const i of raw.slice(0, 40)) {
    const desc = clip(i && i.desc, 300), amt = money(i && i.amount);
    if (!desc && !amt) continue;
    if (!desc || Number.isNaN(amt)) return { error: 'items' };
    items.push({ desc, amount: amt });
  }
  if (!items.length) return { error: 'items' };
  return { items };
}
async function nextNumber(env, kind) {
  const prefix = (kind === 'quote' ? 'Q-' : 'INV-') + todayIST().slice(0, 4) + '-';
  const r = await env.DB.prepare('SELECT number FROM docs WHERE number LIKE ? ORDER BY id DESC LIMIT 200').bind(prefix + '%').all();
  let n = 0;
  for (const x of r.results) { const k = parseInt(x.number.slice(prefix.length), 10); if (k > n) n = k; }
  return prefix + String(n + 1).padStart(3, '0');
}
function shapeDoc(d) { if (!d) return d; d.items = JSON.parse(d.items || '[]'); Object.assign(d, docTotals(d)); return d; }
async function getDoc(env, id) { return shapeDoc(await env.DB.prepare('SELECT * FROM docs WHERE id = ?').bind(id).first()); }
async function listDocs(env, url) {
  const kind = DOC_KINDS.includes(url.searchParams.get('kind')) ? url.searchParams.get('kind') : 'quote';
  const { results } = await env.DB.prepare('SELECT * FROM docs WHERE kind = ? ORDER BY id DESC LIMIT 500').bind(kind).all();
  return { docs: results.map(shapeDoc) };
}
async function saveDoc(env, id, b, who) {
  const kind = id ? null : (DOC_KINDS.includes(b.kind) ? b.kind : null);
  if (!id && !kind) return { error: 'kind' };
  const it = cleanItems(b.items); if (it.error) return it;
  const discount = money(b.discount); if (Number.isNaN(discount)) return { error: 'discount' };
  const name = clip(b.client_name, 80); if (name.length < 2) return { error: 'name' };
  const issue = clip(b.issue_date, 10) || todayIST(); if (!isDate(issue)) return { error: 'date' };
  const until = clip(b.due_date, 10); if (until && !isDate(until)) return { error: 'date' };
  const bookingId = /^\d+$/.test(String(b.booking_id || '')) ? Number(b.booking_id) : null;
  const leadId = /^\d+$/.test(String(b.lead_id || '')) ? Number(b.lead_id) : null;
  const k = kind || (await env.DB.prepare('SELECT kind FROM docs WHERE id = ?').bind(id).first() || {}).kind;
  if (!k) return { error: 'not-found' };
  const statuses = k === 'quote' ? QUOTE_STATUSES : INVOICE_STATUSES;
  const status = statuses.includes(b.status) ? b.status : statuses[0];
  const vals = [name, clip(b.client_phone, 20) || null, clip(b.client_email, 120) || null, issue, until || null, JSON.stringify(it.items), discount, clip(b.notes, 2000), status, bookingId, leadId];
  if (id) {
    const r = await env.DB.prepare(`UPDATE docs SET client_name=?, client_phone=?, client_email=?, issue_date=?, due_date=?, items=?, discount=?, notes=?, status=?, booking_id=?, lead_id=?, updated_at=${now}, updated_by=? WHERE id = ?`).bind(...vals, who, id).run();
    if (!r.meta || !r.meta.changes) return { error: 'not-found' };
  } else {
    const r = await env.DB.prepare(`INSERT INTO docs (kind, number, token, client_name, client_phone, client_email, issue_date, due_date, items, discount, notes, status, booking_id, lead_id, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,${now},?)`)
      .bind(k, await nextNumber(env, k), newToken(), ...vals, who).run();
    id = r.meta.last_row_id;
    if (k === 'quote' && leadId) await env.DB.prepare(`UPDATE leads SET status = 'quoted', updated_at = ${now}, updated_by = ? WHERE id = ? AND status IN ('new','contacted')`).bind(who, leadId).run();
  }
  return { ok: true, doc: await getDoc(env, id) };
}
async function quoteToInvoice(env, id, bookingId, who) {
  const q = await getDoc(env, id); if (!q || q.kind !== 'quote') return { error: 'not-found' };
  const r = await saveDoc(env, 0, { kind: 'invoice', client_name: q.client_name, client_phone: q.client_phone, client_email: q.client_email, items: q.items, discount: q.discount, notes: '', booking_id: bookingId || q.booking_id, lead_id: q.lead_id }, who);
  if (r.ok) await env.DB.prepare(`UPDATE docs SET status = 'accepted', updated_at = ${now}, updated_by = ? WHERE id = ?`).bind(who, id).run();
  return r;
}

// ---------- payments ----------
const METHODS = ['upi', 'cash', 'bank', 'cheque', 'card', 'other'];
async function addPayment(env, bookingId, b, who) {
  if (!(await env.DB.prepare('SELECT id FROM bookings WHERE id = ?').bind(bookingId).first())) return { error: 'not-found' };
  const amount = money(b.amount); if (!amount || Number.isNaN(amount)) return { error: 'amount' };
  const paid = clip(b.paid_on, 10) || todayIST(); if (!isDate(paid)) return { error: 'date' };
  const method = METHODS.includes(b.method) ? b.method : 'other';
  const docId = /^\d+$/.test(String(b.doc_id || '')) ? Number(b.doc_id) : null;
  await env.DB.prepare('INSERT INTO payments (booking_id, doc_id, amount, paid_on, method, note, created_by) VALUES (?,?,?,?,?,?,?)')
    .bind(bookingId, docId, amount, paid, method, clip(b.note, 300) || null, who).run();
  return { ok: true, booking: await getBooking(env, bookingId) };
}
function moneyOf(b) {
  const invoiced = (b.docs || []).filter(d => d.kind === 'invoice' && d.status !== 'void').reduce((s, d) => s + d.total, 0);
  const total = b.amount != null ? b.amount : invoiced;
  const paid = (b.payments || []).reduce((s, p) => s + p.amount, 0);
  return { total, paid, balance: total - paid, invoiced };
}
async function moneySummary(env) {
  const today = todayIST(), month = today.slice(0, 7);
  const { results: bookings } = await env.DB.prepare("SELECT id, name, phone, kind, amount, status FROM bookings WHERE status != 'cancelled' ORDER BY id DESC LIMIT 2000").all();
  const { results: pays } = await env.DB.prepare('SELECT p.*, b.name AS booking_name FROM payments p JOIN bookings b ON b.id = p.booking_id ORDER BY p.paid_on DESC, p.id DESC LIMIT 5000').all();
  const { results: invs } = await env.DB.prepare("SELECT booking_id, items, discount FROM docs WHERE kind = 'invoice' AND status != 'void' AND booking_id IS NOT NULL").all();
  const { results: evs } = await env.DB.prepare('SELECT booking_id, MIN(date) AS first, MAX(date) AS last FROM booking_events GROUP BY booking_id').all();
  const paidBy = {}, invBy = {}, evBy = {};
  for (const p of pays) paidBy[p.booking_id] = (paidBy[p.booking_id] || 0) + p.amount;
  for (const d of invs) invBy[d.booking_id] = (invBy[d.booking_id] || 0) + docTotals(d).total;
  for (const e of evs) evBy[e.booking_id] = e;
  let outstanding = 0; const due = [];
  for (const b of bookings) {
    const total = b.amount != null ? b.amount : (invBy[b.id] || 0), paid = paidBy[b.id] || 0;
    if (total - paid > 0) { outstanding += total - paid; due.push({ ...b, total, paid, balance: total - paid, first_date: evBy[b.id] ? evBy[b.id].first : null, last_date: evBy[b.id] ? evBy[b.id].last : null }); }
  }
  due.sort((a, b) => (a.first_date || '9999').localeCompare(b.first_date || '9999'));
  const thisMonth = pays.filter(p => p.paid_on.slice(0, 7) === month).reduce((s, p) => s + p.amount, 0);
  return { today, outstanding, received_this_month: thisMonth, due, payments: pays.slice(0, 200) };
}

// ---------- delivery ----------
const DELIVERY_STATUSES = ['todo', 'editing', 'review', 'changes', 'done'];
const DELIVERY_SET = ['Edited photos', 'Teaser', 'Highlights film', 'Full film', 'Album design', 'Printed album'];
function cleanDeliverable(b, partial) {
  const o = {};
  if (!partial || 'name' in b) { o.name = clip(b.name, 80); if (o.name.length < 2) return { error: 'name' }; }
  if ('status' in b) { if (!DELIVERY_STATUSES.includes(b.status)) return { error: 'status' }; o.status = b.status; }
  if (!partial || 'due_date' in b) { const d = clip(b.due_date, 10); if (d && !isDate(d)) return { error: 'date' }; o.due_date = d || null; }
  if (!partial || 'link' in b) { const l = clip(b.link, 500); if (l && !/^https:\/\//i.test(l)) return { error: 'link' }; o.link = l || null; }
  if (!partial || 'owner' in b) o.owner = clip(b.owner, 60) || null;
  if (!partial || 'notes' in b) o.notes = clip(b.notes, 1000) || null;
  return { o };
}
async function addDeliverables(env, bookingId, b, who) {
  if (!(await env.DB.prepare('SELECT id FROM bookings WHERE id = ?').bind(bookingId).first())) return { error: 'not-found' };
  const list = b.standard ? DELIVERY_SET.map(name => ({ name })) : [b];
  for (const x of list) {
    const c = cleanDeliverable(x, false); if (c.error) return c;
    await env.DB.prepare('INSERT INTO deliverables (booking_id, name, status, due_date, link, owner, notes, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,' + now + ',?)')
      .bind(bookingId, c.o.name, c.o.status || 'todo', c.o.due_date, c.o.link, c.o.owner, c.o.notes, who).run();
  }
  return { ok: true, booking: await getBooking(env, bookingId) };
}
async function updateDeliverable(env, id, b, who) {
  const c = cleanDeliverable(b, true); if (c.error) return c;
  const keys = Object.keys(c.o); if (!keys.length) return { error: 'nothing' };
  if (c.o.status) keys.push('delivered_on');
  const vals = keys.map(k => k === 'delivered_on' ? (c.o.status === 'done' ? todayIST() : null) : c.o[k]);
  const r = await env.DB.prepare(`UPDATE deliverables SET ${keys.map(k => k + ' = ?').join(', ')}, updated_at = ${now}, updated_by = ? WHERE id = ?`).bind(...vals, who, id).run();
  if (!r.meta || !r.meta.changes) return { error: 'not-found' };
  return { ok: true, item: await env.DB.prepare('SELECT * FROM deliverables WHERE id = ?').bind(id).first() };
}
async function listDeliverables(env, url) {
  const view = ['open', 'overdue', 'done'].includes(url.searchParams.get('view')) ? url.searchParams.get('view') : 'open';
  const today = todayIST();
  const { results } = await env.DB.prepare("SELECT d.*, b.name AS booking_name, b.phone AS booking_phone, b.status AS booking_status FROM deliverables d JOIN bookings b ON b.id = d.booking_id WHERE b.status != 'cancelled' ORDER BY (d.due_date IS NULL), d.due_date, d.id LIMIT 3000").all();
  const counts = { open: 0, overdue: 0, done: 0 }, out = [];
  for (const d of results) {
    const v = d.status === 'done' ? 'done' : 'open';
    const late = v === 'open' && d.due_date && d.due_date < today;
    counts[v]++; if (late) counts.overdue++;
    if (view === 'done' ? v === 'done' : view === 'overdue' ? late : v === 'open') out.push(d);
  }
  if (view === 'done') out.sort((a, b) => (b.delivered_on || '').localeCompare(a.delivered_on || ''));
  return { items: out.slice(0, 500), counts, today };
}

// ---------- client galleries (photos live in Google Drive; needs secret GOOGLE_API_KEY) ----------
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
function folderIdFrom(s) {
  s = String(s || '').trim();
  let m = s.match(/\/folders\/([A-Za-z0-9_-]{10,})/) || s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : null;
}
async function driveList(env, folderId) {
  const out = [];
  let page = '';
  for (let i = 0; i < 20; i++) {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const r = await fetch(`${DRIVE}?q=${q}&fields=nextPageToken,files(id,name,mimeType)&pageSize=1000&orderBy=name_natural&supportsAllDrives=true&includeItemsFromAllDrives=true&key=${encodeURIComponent(env.GOOGLE_API_KEY)}${page ? '&pageToken=' + encodeURIComponent(page) : ''}`);
    if (r.status === 404) return { error: 'folder-not-shared' };
    if (r.status === 400 || r.status === 403) { const t = await r.text(); return { error: /API key|keyInvalid|has not been used|disabled/i.test(t) ? 'bad-key' : 'folder-not-shared' }; }
    if (!r.ok) return { error: 'drive' };
    const d = await r.json();
    out.push(...(d.files || []));
    if (!d.nextPageToken) break;
    page = d.nextPageToken;
  }
  return { files: out };
}
// Photos in the folder, plus one level of sub-folders (e.g. Haldi, Wedding, Reception) as sections.
async function driveGallery(env, folderId) {
  if (!env.GOOGLE_API_KEY) return { error: 'no-key' };
  // Check the folder itself first: Drive returns an empty list (not an error) for folders it can't see
  const chk = await fetch(`${DRIVE}/${encodeURIComponent(folderId)}?fields=id,mimeType&supportsAllDrives=true&key=${encodeURIComponent(env.GOOGLE_API_KEY)}`);
  if (chk.status === 404 || chk.status === 403) { const t = chk.status === 403 ? await chk.text() : ''; return { error: /API key|keyInvalid|has not been used|disabled/i.test(t) ? 'bad-key' : 'folder-not-shared' }; }
  if (chk.status === 400) return { error: 'bad-key' };
  if (chk.ok) { const f = await chk.json(); if (f.mimeType !== FOLDER_MIME) return { error: 'folder-link' }; }
  const top = await driveList(env, folderId);
  if (top.error) return top;
  const files = [];
  const img = f => f.mimeType && f.mimeType.startsWith('image/');
  for (const f of top.files) if (img(f)) files.push({ id: f.id, name: f.name, section: '' });
  for (const sub of top.files.filter(f => f.mimeType === FOLDER_MIME)) {
    const r = await driveList(env, sub.id);
    if (r.error) continue;
    for (const f of r.files) if (img(f)) files.push({ id: f.id, name: f.name, section: sub.name.slice(0, 60) });
  }
  if (!files.length) return { error: 'empty' };
  return { files: files.slice(0, 5000) };
}
async function storeGalleryFiles(env, gid, files) {
  await env.DB.prepare('DELETE FROM gallery_files WHERE gallery_id = ?').bind(gid).run();
  const sql = 'INSERT OR IGNORE INTO gallery_files (gallery_id, file_id, name, section, sort) VALUES (?,?,?,?,?)';
  for (let i = 0; i < files.length; i += 50) await env.DB.batch(files.slice(i, i + 50).map((f, k) => env.DB.prepare(sql).bind(gid, f.id, f.name.slice(0, 200), f.section, i + k)));
  await env.DB.prepare('DELETE FROM gallery_picks WHERE gallery_id = ? AND file_id NOT IN (SELECT file_id FROM gallery_files WHERE gallery_id = ?)').bind(gid, gid).run();
  await env.DB.prepare('UPDATE galleries SET photo_count = ? WHERE id = ?').bind(files.length, gid).run();
}
function cleanGallery(b) {
  const o = {};
  if ('title' in b) { o.title = clip(b.title, 80) || 'Album selection'; }
  if ('pick_limit' in b) { const n = String(b.pick_limit || '').trim(); if (n && !/^\d{1,4}$/.test(n)) return { error: 'limit' }; o.pick_limit = n ? Number(n) : null; }
  if ('allow_download' in b) o.allow_download = b.allow_download ? 1 : 0;
  if ('status' in b) { if (!['open', 'submitted'].includes(b.status)) return { error: 'status' }; o.status = b.status; }
  return { o };
}
async function addGallery(env, bookingId, b, who) {
  if (!(await env.DB.prepare('SELECT id FROM bookings WHERE id = ?').bind(bookingId).first())) return { error: 'not-found' };
  const folder = folderIdFrom(b.folder_url); if (!folder) return { error: 'folder-link' };
  const c = cleanGallery({ title: b.title, pick_limit: b.pick_limit, allow_download: b.allow_download }); if (c.error) return c;
  const d = await driveGallery(env, folder); if (d.error) return d;
  const r = await env.DB.prepare(`INSERT INTO galleries (booking_id, folder_id, token, title, pick_limit, allow_download, status, updated_at, updated_by) VALUES (?,?,?,?,?,?,'open',${now},?)`)
    .bind(bookingId, folder, newToken(), c.o.title, c.o.pick_limit, c.o.allow_download, who).run();
  const gid = r.meta.last_row_id;
  await storeGalleryFiles(env, gid, d.files);
  return { ok: true, booking: await getBooking(env, bookingId) };
}
async function updateGallery(env, id, b, who) {
  const c = cleanGallery(b); if (c.error) return c;
  const keys = Object.keys(c.o); if (!keys.length) return { error: 'nothing' };
  if (c.o.status === 'open') keys.push('submitted_at');
  const vals = keys.map(k => k === 'submitted_at' ? null : c.o[k]);
  const r = await env.DB.prepare(`UPDATE galleries SET ${keys.map(k => k + ' = ?').join(', ')}, updated_at = ${now}, updated_by = ? WHERE id = ?`).bind(...vals, who, id).run();
  if (!r.meta || !r.meta.changes) return { error: 'not-found' };
  return { ok: true };
}
async function refreshGallery(env, id) {
  const g = await env.DB.prepare('SELECT * FROM galleries WHERE id = ?').bind(id).first(); if (!g) return { error: 'not-found' };
  const d = await driveGallery(env, g.folder_id); if (d.error) return d;
  await storeGalleryFiles(env, id, d.files);
  return { ok: true, photo_count: d.files.length };
}
async function galleryPicks(env, id) {
  const g = await env.DB.prepare('SELECT * FROM galleries WHERE id = ?').bind(id).first(); if (!g) return { error: 'not-found' };
  const { results } = await env.DB.prepare('SELECT f.file_id, f.name, f.section, p.picked_at FROM gallery_picks p JOIN gallery_files f ON f.gallery_id = p.gallery_id AND f.file_id = p.file_id WHERE p.gallery_id = ? ORDER BY f.sort').bind(id).all();
  return { gallery: g, picks: results };
}
async function deleteGallery(env, id) {
  await env.DB.prepare('DELETE FROM gallery_picks WHERE gallery_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM gallery_files WHERE gallery_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM galleries WHERE id = ?').bind(id).run();
  return { ok: true };
}
const GALLERY_SELECT = 'SELECT g.*, (SELECT COUNT(*) FROM gallery_picks p WHERE p.gallery_id = g.id) AS pick_count FROM galleries g';

// ---------- router ----------
export async function onRequest({ request, env, params }) {
  const url = new URL(request.url);
  const path = (params.path || []).join('/');
  const m = request.method;
  if (!env.DB || !Object.keys(parseUsers(env.CRM_USERS)).length) return json({ error: 'not-set-up' }, 503);
  await ensureSchema(env);

  let body = {};
  if (m !== 'GET') {
    const o = request.headers.get('Origin');
    if (o && o !== url.origin) return json({ error: 'origin' }, 403);          // writes only from our own CRM page
    if (!(request.headers.get('Content-Type') || '').includes('application/json')) return json({ error: 'type' }, 415);
    try { body = await request.json(); } catch { return json({ error: 'bad-body' }, 400); }
  }

  if (path === 'login' && m === 'POST') return login(request, env, body);
  if (path === 'logout' && m === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': setCookie('', 0) });

  const who = await readSession(request, env);
  if (!who) return json({ error: 'login' }, 401);

  if (path === 'me' && m === 'GET') return json({ user: who });
  if (path === 'leads' && m === 'GET') return json(await listLeads(env, url));
  if (path === 'leads' && m === 'POST') { const r = await addLead(env, body, who); return json(r, r.error ? 400 : 200); }
  let mm = path.match(/^leads\/(\d+)$/);
  if (mm && m === 'POST') { const r = await updateLead(env, Number(mm[1]), body, who); return json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200); }
  mm = path.match(/^leads\/(\d+)\/delete$/);
  if (mm && m === 'POST') { await env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(Number(mm[1])).run(); return json({ ok: true }); }
  if (path === 'wishes' && m === 'GET') return json(await listWishes(env, url));
  mm = path.match(/^wishes\/(\d+)$/);
  if (mm && m === 'POST') {
    if (!['pending', 'approved'].includes(body.status)) return json({ error: 'status' }, 400);
    const r = await env.DB.prepare("UPDATE wishes SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = ? WHERE id = ?").bind(body.status, who, Number(mm[1])).run();
    return r.meta && r.meta.changes ? json({ ok: true }) : json({ error: 'not-found' }, 404);
  }
  mm = path.match(/^wishes\/(\d+)\/delete$/);
  if (mm && m === 'POST') { await env.DB.prepare('DELETE FROM wishes WHERE id = ?').bind(Number(mm[1])).run(); return json({ ok: true }); }
  // bookings & calendar
  if (path === 'bookings' && m === 'GET') return json(await listBookings(env, url));
  if (path === 'bookings' && m === 'POST') { const r = await addBooking(env, body, who); return json(r, r.error ? 400 : 200); }
  mm = path.match(/^bookings\/(\d+)$/);
  if (mm && m === 'GET') { const b = await getBooking(env, Number(mm[1])); return b ? json({ booking: b }) : json({ error: 'not-found' }, 404); }
  if (mm && m === 'POST') { const r = await updateBooking(env, Number(mm[1]), body, who); return json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200); }
  mm = path.match(/^bookings\/(\d+)\/delete$/);
  if (mm && m === 'POST') {
    await env.DB.prepare('DELETE FROM booking_events WHERE booking_id = ?').bind(Number(mm[1])).run();
    await env.DB.prepare('DELETE FROM payments WHERE booking_id = ?').bind(Number(mm[1])).run();
    await env.DB.prepare('DELETE FROM deliverables WHERE booking_id = ?').bind(Number(mm[1])).run();
    for (const g of (await env.DB.prepare('SELECT id FROM galleries WHERE booking_id = ?').bind(Number(mm[1])).all()).results) await deleteGallery(env, g.id);
    await env.DB.prepare('UPDATE docs SET booking_id = NULL WHERE booking_id = ?').bind(Number(mm[1])).run();
    await env.DB.prepare('DELETE FROM bookings WHERE id = ?').bind(Number(mm[1])).run();
    return json({ ok: true });
  }
  mm = path.match(/^bookings\/(\d+)\/events$/);
  if (mm && m === 'POST') { const r = await saveEvent(env, Number(mm[1]), 0, body, who); return json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200); }
  mm = path.match(/^events\/(\d+)$/);
  if (mm && m === 'POST') { const r = await saveEvent(env, 0, Number(mm[1]), body, who); return json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200); }
  mm = path.match(/^events\/(\d+)\/delete$/);
  if (mm && m === 'POST') { await env.DB.prepare('DELETE FROM booking_events WHERE id = ?').bind(Number(mm[1])).run(); return json({ ok: true }); }
  if (path === 'calendar' && m === 'GET') return json(await calendar(env, url));
  if (path === 'clashes' && m === 'GET') {
    const d = clip(url.searchParams.get('date'), 10);
    if (!isDate(d)) return json({ clashes: [] });
    const ex = Number(url.searchParams.get('exclude_event')) || 0, bk = Number(url.searchParams.get('booking')) || 0;
    return json({ clashes: (await clashesOn(env, d, ex)).filter(c => c.booking_id !== bk) });
  }
  // settings
  if (path === 'settings' && m === 'GET') return json({ settings: await getSettings(env) });
  if (path === 'settings' && m === 'POST') return json(await saveSettings(env, body));
  // quotes & invoices
  if (path === 'docs' && m === 'GET') return json(await listDocs(env, url));
  if (path === 'docs' && m === 'POST') { const r = await saveDoc(env, 0, body, who); return json(r, r.error ? 400 : 200); }
  mm = path.match(/^docs\/(\d+)$/);
  if (mm && m === 'GET') { const d = await getDoc(env, Number(mm[1])); return d ? json({ doc: d }) : json({ error: 'not-found' }, 404); }
  if (mm && m === 'POST') { const r = await saveDoc(env, Number(mm[1]), body, who); return json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200); }
  mm = path.match(/^docs\/(\d+)\/invoice$/);
  if (mm && m === 'POST') { const r = await quoteToInvoice(env, Number(mm[1]), Number(body.booking_id) || 0, who); return json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200); }
  mm = path.match(/^docs\/(\d+)\/delete$/);
  if (mm && m === 'POST') {
    await env.DB.prepare('UPDATE payments SET doc_id = NULL WHERE doc_id = ?').bind(Number(mm[1])).run();
    await env.DB.prepare('DELETE FROM docs WHERE id = ?').bind(Number(mm[1])).run(); return json({ ok: true });
  }
  // payments
  mm = path.match(/^bookings\/(\d+)\/payments$/);
  if (mm && m === 'POST') { const r = await addPayment(env, Number(mm[1]), body, who); return json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200); }
  mm = path.match(/^payments\/(\d+)\/delete$/);
  if (mm && m === 'POST') { await env.DB.prepare('DELETE FROM payments WHERE id = ?').bind(Number(mm[1])).run(); return json({ ok: true }); }
  if (path === 'money' && m === 'GET') return json(await moneySummary(env));
  // delivery
  if (path === 'delivery' && m === 'GET') return json(await listDeliverables(env, url));
  mm = path.match(/^bookings\/(\d+)\/deliverables$/);
  if (mm && m === 'POST') { const r = await addDeliverables(env, Number(mm[1]), body, who); return json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200); }
  mm = path.match(/^deliverables\/(\d+)$/);
  if (mm && m === 'POST') { const r = await updateDeliverable(env, Number(mm[1]), body, who); return json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200); }
  mm = path.match(/^deliverables\/(\d+)\/delete$/);
  if (mm && m === 'POST') { await env.DB.prepare('DELETE FROM deliverables WHERE id = ?').bind(Number(mm[1])).run(); return json({ ok: true }); }
  // galleries
  const gerr = r => json(r, r.error === 'not-found' ? 404 : r.error ? 400 : 200);
  mm = path.match(/^bookings\/(\d+)\/galleries$/);
  if (mm && m === 'POST') return gerr(await addGallery(env, Number(mm[1]), body, who));
  mm = path.match(/^galleries\/(\d+)$/);
  if (mm && m === 'GET') return gerr(await galleryPicks(env, Number(mm[1])));
  if (mm && m === 'POST') return gerr(await updateGallery(env, Number(mm[1]), body, who));
  mm = path.match(/^galleries\/(\d+)\/refresh$/);
  if (mm && m === 'POST') return gerr(await refreshGallery(env, Number(mm[1])));
  mm = path.match(/^galleries\/(\d+)\/delete$/);
  if (mm && m === 'POST') return gerr(await deleteGallery(env, Number(mm[1])));
  return json({ error: 'not-found' }, 404);
}
