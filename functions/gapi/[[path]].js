// /gapi/<token>/...: what the client's gallery page talks to. Only works with a valid gallery link.
//   GET  /gapi/<token>                → gallery details, photo list, current picks
//   POST /gapi/<token>/pick           → { id, on } heart or un-heart one photo
//   POST /gapi/<token>/submit         → send the picks to the studio (locks the selection)
//   GET  /gapi/<token>/img/<id>?w=    → the photo, fetched from Google Drive and cached
//   GET  /gapi/<token>/dl/<id>        → full-size download from Drive (only if the studio allows downloads)

const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
const WIDTHS = [480, 1600];

async function gallery(env, token) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return null;
  try { return await env.DB.prepare('SELECT g.*, b.name AS client FROM galleries g JOIN bookings b ON b.id = g.booking_id WHERE g.token = ?').bind(token).first(); }
  catch { return null; }
}

async function image(request, env, g, fileId, w, ctx) {
  const ok = await env.DB.prepare('SELECT 1 FROM gallery_files WHERE gallery_id = ? AND file_id = ?').bind(g.id, fileId).first();
  if (!ok) return new Response('Not found', { status: 404 });
  const cache = caches.default;
  const key = new Request(new URL(`/gapi-cache/${fileId}/${w}`, request.url).toString());
  let hit = await cache.match(key);
  if (hit) return hit;
  let r = await fetch(`https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w${w}`, { redirect: 'follow' });
  if (!r.ok || !(r.headers.get('Content-Type') || '').startsWith('image/')) {
    r = await fetch(`https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w${w}`, { redirect: 'follow' });
  }
  if (!r.ok || !(r.headers.get('Content-Type') || '').startsWith('image/')) return new Response('Photo not available', { status: 502 });
  const res = new Response(r.body, { headers: { 'Content-Type': r.headers.get('Content-Type'), 'Cache-Control': 'private, max-age=86400', 'X-Robots-Tag': 'noindex' } });
  const store = res.clone();
  const toCache = new Response(store.body, { headers: { 'Content-Type': res.headers.get('Content-Type'), 'Cache-Control': 'public, max-age=2592000' } });
  if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(key, toCache)); else await cache.put(key, toCache);
  return res;
}

export async function onRequest(ctx) {
  const { request, env, params } = ctx;
  const parts = params.path || [];
  const token = parts[0] || '', action = parts[1] || '', fileId = parts[2] || '';
  if (!env.DB) return json({ error: 'not-set-up' }, 503);
  const g = await gallery(env, token);
  if (!g) return json({ error: 'not-found' }, 404);
  const url = new URL(request.url), m = request.method;

  if (m === 'GET' && !action) {
    const files = (await env.DB.prepare('SELECT file_id AS id, name, section FROM gallery_files WHERE gallery_id = ? ORDER BY sort').bind(g.id).all()).results;
    const picks = (await env.DB.prepare('SELECT file_id FROM gallery_picks WHERE gallery_id = ?').bind(g.id).all()).results.map(r => r.file_id);
    const s = {};
    try { for (const r of (await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('business_name','phone')").all()).results) s[r.key] = r.value; } catch {}
    return json({ title: g.title, client: g.client, status: g.status, pick_limit: g.pick_limit, allow_download: !!g.allow_download,
      studio: s.business_name || 'DLens Photography', phone: s.phone || '', files, picks });
  }
  if (m === 'GET' && action === 'img' && /^[A-Za-z0-9_-]{10,}$/.test(fileId)) {
    const w = Number(url.searchParams.get('w')); if (!WIDTHS.includes(w)) return new Response('Bad size', { status: 400 });
    return image(request, env, g, fileId, w, ctx);
  }
  if (m === 'GET' && action === 'dl' && /^[A-Za-z0-9_-]{10,}$/.test(fileId)) {
    if (!g.allow_download) return new Response('Downloads are turned off for this gallery.', { status: 403 });
    const ok = await env.DB.prepare('SELECT 1 FROM gallery_files WHERE gallery_id = ? AND file_id = ?').bind(g.id, fileId).first();
    if (!ok) return new Response('Not found', { status: 404 });
    return Response.redirect(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`, 302);
  }
  if (m === 'POST') {
    const o = request.headers.get('Origin');
    if (o && o !== url.origin) return json({ error: 'origin' }, 403);
    if (!(request.headers.get('Content-Type') || '').includes('application/json')) return json({ error: 'type' }, 415);
    let b; try { b = await request.json(); } catch { return json({ error: 'bad-body' }, 400); }
    if (g.status !== 'open') return json({ error: 'locked' }, 409);
    if (action === 'pick') {
      const id = String(b.id || '');
      if (!(await env.DB.prepare('SELECT 1 FROM gallery_files WHERE gallery_id = ? AND file_id = ?').bind(g.id, id).first())) return json({ error: 'not-found' }, 404);
      if (b.on) {
        if (g.pick_limit) {
          const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM gallery_picks WHERE gallery_id = ?').bind(g.id).first()).n;
          if (n >= g.pick_limit) return json({ error: 'limit', limit: g.pick_limit }, 409);
        }
        await env.DB.prepare('INSERT OR IGNORE INTO gallery_picks (gallery_id, file_id) VALUES (?, ?)').bind(g.id, id).run();
      } else {
        await env.DB.prepare('DELETE FROM gallery_picks WHERE gallery_id = ? AND file_id = ?').bind(g.id, id).run();
      }
      const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM gallery_picks WHERE gallery_id = ?').bind(g.id).first()).n;
      return json({ ok: true, count: n });
    }
    if (action === 'submit') {
      const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM gallery_picks WHERE gallery_id = ?').bind(g.id).first()).n;
      if (!n) return json({ error: 'empty' }, 400);
      await env.DB.prepare("UPDATE galleries SET status = 'submitted', submitted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(g.id).run();
      return json({ ok: true, count: n });
    }
  }
  return json({ error: 'not-found' }, 404);
}
