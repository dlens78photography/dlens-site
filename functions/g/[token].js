// Gallery page v2 (DLens logo and tagline).
// /g/<token>: the client's photo gallery page. The page itself is a plain shell; /assets/gallery.js loads the photos.
export async function onRequestGet({ params }) {
  const token = String(params.token || '');
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return new Response('This gallery link is not valid.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#0A0A0A">
<title>Your photos · DLens Photography</title><link rel="icon" href="/favicon.png" type="image/png"><link rel="stylesheet" href="/assets/gallery.css?v=2"></head>
<body data-token="${token}"><div id="app"><p class="loading">Loading your photos…</p></div><script src="/assets/gallery.js?v=2" defer></script></body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
}
