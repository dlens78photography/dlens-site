// POST /api/lead — saves a website enquiry into the CRM database (Cloudflare D1, bound as DB).
// The enquiry still goes to Gmail via Web3Forms from the browser; this is an extra copy for the CRM.

const MAX = { name: 80, phone: 20, email: 120, event_type: 40, event_date: 10, venue: 120, budget: 20, message: 2000 };
const EVENTS = ['Wedding', 'Pre-Wedding', 'Engagement', 'Maternity / Newborn', 'Kids / Family', 'Portraits', 'Brand / Products', 'Events', 'Film / Video', 'Other'];
const BUDGETS = ['', 'Affordable', 'Mid-range', 'Premium'];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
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
  `CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at)`
];
let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  for (const s of SCHEMA) await env.DB.prepare(s).run();
  schemaReady = true;
}

function clean(v, n) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);
}

export function validate(f) {
  const d = {};
  for (const k of Object.keys(MAX)) d[k] = clean(f[k], MAX[k]);
  const errs = [];
  if (d.name.length < 2) errs.push('name');
  const ph = d.phone.replace(/[\s\-().]/g, '');
  const local = ph.replace(/^(\+91|91|0)(?=[6-9]\d{9}$)/, '');
  if (!(/^[6-9]\d{9}$/.test(local) || /^\+(?!91)\d{8,15}$/.test(ph))) errs.push('phone');
  else d.phone = /^[6-9]\d{9}$/.test(local) ? '+91 ' + local.slice(0, 5) + ' ' + local.slice(5) : ph;
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) errs.push('email');
  if (d.event_date && !/^\d{4}-\d{2}-\d{2}$/.test(d.event_date)) errs.push('event_date');
  if (!EVENTS.includes(d.event_type)) d.event_type = 'Other';
  if (!BUDGETS.includes(d.budget)) d.budget = '';
  return { d, errs };
}

export async function onRequestPost({ request, env }) {
  // Only accept submissions from our own pages
  const origin = request.headers.get('Origin') || '';
  const ok = /^https:\/\/(www\.)?dlensphotography\.in$/.test(origin) || /^https:\/\/([a-z0-9-]+\.)?dlensphotography\.pages\.dev$/.test(origin);
  if (!ok) return json({ ok: false, error: 'origin' }, 403);
  if (!env.DB) return json({ ok: false, error: 'not-set-up' }, 503);

  let f;
  try {
    const ct = request.headers.get('Content-Type') || '';
    if (ct.includes('application/json')) f = await request.json();
    else f = Object.fromEntries(await request.formData());
  } catch { return json({ ok: false, error: 'bad-body' }, 400); }

  if (f.botcheck) return json({ ok: true });            // spam trap: pretend success, save nothing
  await ensureSchema(env);
  const { d, errs } = validate(f);
  if (errs.length) return json({ ok: false, error: 'invalid', fields: errs }, 400);

  // Simple flood guard: max 5 enquiries from the same phone number per hour
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM leads WHERE phone = ? AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour')").bind(d.phone).first();
  if (recent && recent.n >= 5) return json({ ok: true });

  await env.DB.prepare('INSERT INTO leads (name, phone, email, event_type, event_date, venue, budget, message, source) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(d.name, d.phone, d.email || null, d.event_type, d.event_date || null, d.venue || null, d.budget || null, d.message || null, 'website').run();
  return json({ ok: true });
}

export function onRequest() {
  return json({ ok: false, error: 'method' }, 405);
}
