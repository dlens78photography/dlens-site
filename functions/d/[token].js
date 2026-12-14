// /d/<token>: the client's copy of a quote or invoice. Anyone with the link can open it;
// the token is long and random, so links can't be guessed. Nothing here can be changed by the client.

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = n => '₹' + Number(n || 0).toLocaleString('en-IN');
const fd = s => s ? new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
const METHOD = { upi: 'UPI', cash: 'Cash', bank: 'Bank transfer', cheque: 'Cheque', card: 'Card', other: 'Other' };
const DEFAULTS = { business_name: 'DLens Photography', phone: '', email: '', address: 'Church Street, Opposite to High Gates Hotel, Bengaluru 560001' };

function page(title, body) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title><link rel="icon" href="/favicon.png" type="image/png"><link rel="stylesheet" href="/assets/doc.css?v=1"></head><body>${body}<script src="/assets/doc.js?v=1" defer></script></body></html>`,
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
}

export async function onRequestGet({ params, env }) {
  const token = String(params.token || '');
  const notFound = () => new Response('This link is not valid. Please ask DLens Photography for a new one.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' } });
  if (!env.DB || !/^[A-Za-z0-9_-]{20,40}$/.test(token)) return notFound();
  let d;
  try { d = await env.DB.prepare('SELECT * FROM docs WHERE token = ?').bind(token).first(); } catch { return notFound(); }
  if (!d || (d.kind === 'invoice' && d.status === 'void')) return notFound();

  const S = { ...DEFAULTS };
  try { for (const r of (await env.DB.prepare('SELECT key, value FROM settings').all()).results) if (r.value != null && r.value !== '') S[r.key] = r.value; } catch {}

  const items = JSON.parse(d.items || '[]');
  const subtotal = items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const total = Math.max(0, subtotal - (d.discount || 0));
  const isQuote = d.kind === 'quote';

  let pays = [];
  if (!isQuote && d.booking_id) {
    const all = (await env.DB.prepare('SELECT * FROM payments WHERE booking_id = ? ORDER BY paid_on, id').bind(d.booking_id).all()).results;
    const openInv = (await env.DB.prepare("SELECT COUNT(*) AS n FROM docs WHERE booking_id = ? AND kind = 'invoice' AND status != 'void'").bind(d.booking_id).first()).n;
    pays = all.filter(p => p.doc_id === d.id || (p.doc_id == null && openInv === 1));
  }
  const paid = pays.reduce((s, p) => s + p.amount, 0), balance = total - paid;

  const rows = items.map(i => `<tr><td>${esc(i.desc)}</td><td class="r">${rs(i.amount)}</td></tr>`).join('');
  let sums = '';
  if (d.discount) sums += `<tr class="sub"><td>Subtotal</td><td class="r">${rs(subtotal)}</td></tr><tr class="sub"><td>Discount</td><td class="r">− ${rs(d.discount)}</td></tr>`;
  sums += `<tr class="tot"><td>Total</td><td class="r">${rs(total)}</td></tr>`;
  if (!isQuote && pays.length) {
    sums += pays.map(p => `<tr class="sub"><td>Received ${fd(p.paid_on)} · ${METHOD[p.method] || ''}</td><td class="r">− ${rs(p.amount)}</td></tr>`).join('');
    sums += `<tr class="tot due"><td>${balance > 0 ? 'Balance due' : 'Paid in full'}</td><td class="r">${balance > 0 ? rs(balance) : '✓'}</td></tr>`;
  }

  let pay = '';
  if (!isQuote && balance > 0 && (S.upi_id || S.bank_details)) {
    const upi = S.upi_id ? `upi://pay?pa=${encodeURIComponent(S.upi_id)}&pn=${encodeURIComponent(S.business_name)}&am=${balance}&cu=INR&tn=${encodeURIComponent(d.number)}` : '';
    pay = `<section class="pay"><h2>How to pay</h2>${S.upi_id ? `<p>UPI: <b>${esc(S.upi_id)}</b></p><p class="noprint"><a class="btn" href="${esc(upi)}">Pay ${rs(balance)} with a UPI app</a></p>` : ''}${S.bank_details ? `<p class="pre">${esc(S.bank_details)}</p>` : ''}<p class="small">Please mention ${esc(d.number)} with your payment.</p></section>`;
  }
  const terms = d.notes || (isQuote ? S.quote_terms : S.invoice_terms) || '';
  const dateLine = `<p><span>${isQuote ? 'Date' : 'Invoice date'}</span>${fd(d.issue_date)}</p>` +
    (d.due_date ? `<p><span>${isQuote ? 'Valid until' : 'Due by'}</span>${fd(d.due_date)}</p>` : '');

  const body = `<main class="doc">
<header class="dh"><div><div class="brand">${esc(S.business_name)}</div><p class="small pre">${esc(S.address)}</p><p class="small">${esc(S.phone)}${S.email ? ' · ' + esc(S.email) : ''}</p></div>
<div class="kind"><h1>${isQuote ? 'Quotation' : 'Invoice'}</h1><p class="num">${esc(d.number)}</p></div></header>
<section class="meta"><div><span>For</span><b>${esc(d.client_name)}</b>${d.client_phone ? `<br>${esc(d.client_phone)}` : ''}${d.client_email ? `<br>${esc(d.client_email)}` : ''}</div><div class="dates">${dateLine}</div></section>
<table class="items"><thead><tr><th>Description</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody><tfoot>${sums}</tfoot></table>
${pay}
${terms ? `<section class="terms"><h2>${isQuote ? 'Notes and terms' : 'Notes'}</h2><p class="pre">${esc(terms)}</p></section>` : ''}
<p class="noprint actions"><button type="button" class="btn ghost" id="print">Save as PDF or print</button></p>
</main>`;
  return page(`${isQuote ? 'Quotation' : 'Invoice'} ${d.number} · ${S.business_name}`, body);
}
