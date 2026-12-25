(function () {
  'use strict';
  var token = document.body.getAttribute('data-token');
  var app = document.getElementById('app');
  var API = '/gapi/' + token;
  var S = { files: [], picks: {}, count: 0, filter: 'all', status: 'open', limit: null, dl: false, view: [], idx: -1 };
  var HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.6.7-1.4 2.2-2.6 4.3-2.6 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg>';

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'cls') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function post(path, body) {
    return fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) { var e = new Error(d.error || 'error'); e.data = d; throw e; } return d; }); });
  }
  var toastT;
  function toast(msg) {
    var t = document.getElementById('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 3200);
  }
  function img(id, w) { return API + '/img/' + encodeURIComponent(id) + '?w=' + w; }
  function locked() { return S.status !== 'open'; }

  fetch(API).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
    S.files = d.files; S.status = d.status; S.limit = d.pick_limit; S.dl = d.allow_download; S.d = d;
    d.picks.forEach(function (id) { S.picks[id] = true; }); S.count = d.picks.length;
    build();
  }).catch(function () {
    app.textContent = '';
    app.appendChild(el('p', { cls: 'oops', text: 'This gallery link isn’t working. Please ask DLens Photography to send it again.' }));
  });

  function build() {
    var d = S.d;
    document.title = d.title + ' · ' + d.studio;
    app.textContent = '';
    var sub = locked()
      ? 'Your picks have been sent. Ask us if you want to change anything.'
      : 'Tap the heart on the photos you want in your album. Your picks save as you go, so you can stop and come back to this link any time.' + (S.limit ? ' You can pick up to ' + S.limit + '.' : '');
    app.appendChild(el('header', { cls: 'top' }, [
      el('div', { cls: 'brand' }, [el('img', { src: '/assets/logo.webp', alt: '', width: '88', height: '70', draggable: 'false' }), el('div', {}, [el('div', { cls: 'studio', text: d.studio }), el('div', { cls: 'tagline', text: 'Your Story. Our Lens.' })])]),
      el('h1', { text: d.title }), el('p', { cls: 'sub', text: d.client + ' · ' + S.files.length + ' photos. ' + sub })]));
    var bar = el('div', { cls: 'bar' }, [el('div', { cls: 'bar-in', id: 'chips' })]);
    app.appendChild(bar);
    app.appendChild(el('main', { cls: 'grid', id: 'grid' }));
    app.appendChild(el('div', { cls: 'foot' }, [el('div', { cls: 'foot-in' }, [el('div', { cls: 'count', id: 'count' }), locked() ? el('div', { cls: 'done', text: 'Picks sent ✓' }) : el('button', { cls: 'send', id: 'send', type: 'button', text: 'Send my picks' })])]));
    app.appendChild(el('div', { cls: 'toast', id: 'toast', role: 'status', 'aria-live': 'polite', hidden: '' }));
    buildViewer(); buildConfirm();
    var send = document.getElementById('send'); if (send) send.addEventListener('click', openConfirm);
    chips(); render(); counter();
    if (!S.dl) document.addEventListener('contextmenu', function (e) { if (e.target.tagName === 'IMG') e.preventDefault(); });
  }

  function sections() { var seen = {}, out = []; S.files.forEach(function (f) { if (f.section && !seen[f.section]) { seen[f.section] = 1; out.push(f.section); } }); return out; }
  function chips() {
    var c = document.getElementById('chips'); c.textContent = '';
    var list = [['all', 'All', S.files.length]];
    sections().forEach(function (s) { list.push(['s:' + s, s, S.files.filter(function (f) { return f.section === s; }).length]); });
    list.push(['picks', 'My picks', S.count]);
    list.forEach(function (x) {
      var b = el('button', { cls: 'chip', type: 'button', 'aria-pressed': String(S.filter === x[0]) }, [x[1], el('b', { text: String(x[2]) })]);
      b.addEventListener('click', function () { S.filter = x[0]; chips(); render(); window.scrollTo(0, 0); });
      c.appendChild(b);
    });
  }
  function visible() {
    if (S.filter === 'picks') return S.files.filter(function (f) { return S.picks[f.id]; });
    if (S.filter.indexOf('s:') === 0) { var s = S.filter.slice(2); return S.files.filter(function (f) { return f.section === s; }); }
    return S.files;
  }
  function render() {
    var g = document.getElementById('grid'); g.textContent = '';
    S.view = visible();
    if (!S.view.length) { g.appendChild(el('p', { cls: 'empty', text: S.filter === 'picks' ? 'No picks yet. Tap the heart on a photo to add it.' : 'No photos here.' })); return; }
    var frag = document.createDocumentFragment();
    S.view.forEach(function (f, i) {
      var im = el('img', { src: img(f.id, 480), alt: f.name, loading: 'lazy', decoding: 'async', draggable: 'false' });
      im.addEventListener('load', function () { im.classList.add('in'); });
      im.addEventListener('click', function () { openViewer(i); });
      var h = el('button', { cls: 'heart', type: 'button', 'aria-pressed': String(!!S.picks[f.id]), 'aria-label': (S.picks[f.id] ? 'Remove ' : 'Pick ') + f.name, html: HEART });
      if (locked()) h.disabled = true;
      h.addEventListener('click', function () { toggle(f.id); });
      var t = el('div', { cls: 'tile' + (S.picks[f.id] ? ' picked' : ''), 'data-id': f.id }, [im, h]);
      frag.appendChild(t);
    });
    g.appendChild(frag);
  }
  function counter() {
    var c = document.getElementById('count'); c.textContent = '';
    c.appendChild(document.createTextNode(S.count + (S.limit ? ' of ' + S.limit : '') + ' picked'));
    c.appendChild(el('small', { text: locked() ? 'Sent to ' + S.d.studio : S.count ? 'Saved' : 'Nothing picked yet' }));
    var s = document.getElementById('send'); if (s) s.disabled = !S.count;
    var chipsEl = document.querySelectorAll('.chip'); var last = chipsEl[chipsEl.length - 1]; if (last) last.lastChild.textContent = String(S.count);
  }
  function paint(id) {
    var on = !!S.picks[id];
    var t = document.querySelector('.tile[data-id="' + CSS.escape(id) + '"]');
    if (t) { t.classList.toggle('picked', on); var h = t.querySelector('.heart'); h.setAttribute('aria-pressed', String(on)); }
    if (S.idx >= 0 && S.view[S.idx] && S.view[S.idx].id === id) vPaint();
  }
  function toggle(id) {
    if (locked()) return;
    var on = !S.picks[id];
    if (on && S.limit && S.count >= S.limit) { toast('You’ve picked ' + S.limit + ', the limit for this album. Remove one to add another.'); return; }
    if (on) S.picks[id] = true; else delete S.picks[id];
    S.count += on ? 1 : -1; paint(id); counter();
    post('/pick', { id: id, on: on }).then(function (d) { S.count = d.count; counter(); }).catch(function (e) {
      if (on) delete S.picks[id]; else S.picks[id] = true;
      S.count += on ? -1 : 1; paint(id); counter();
      toast(e.message === 'limit' ? 'You’ve reached the limit of ' + S.limit + ' photos.' : e.message === 'locked' ? 'Your picks were already sent. Ask us to reopen the gallery.' : 'Couldn’t save that. Check your internet and try again.');
    });
  }

  // full-screen viewer
  var V = {};
  function buildViewer() {
    V.box = el('div', { cls: 'viewer', hidden: '', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo viewer' });
    V.name = el('div', { cls: 'v-name' });
    V.close = el('button', { cls: 'v-btn', type: 'button', text: 'Close' });
    V.dl = el('a', { cls: 'v-btn', text: 'Download', rel: 'noopener' });
    V.img = el('img', { alt: '', draggable: 'false' });
    V.prev = el('button', { cls: 'v-nav v-prev', type: 'button', 'aria-label': 'Previous photo', text: '‹' });
    V.next = el('button', { cls: 'v-nav v-next', type: 'button', 'aria-label': 'Next photo', text: '›' });
    V.heart = el('button', { cls: 'v-heart', type: 'button', html: HEART + '<span></span>' });
    V.box.appendChild(el('div', { cls: 'v-top' }, [V.close, V.name, S.dl ? V.dl : el('span')]));
    V.stage = el('div', { cls: 'v-stage' }, [V.img, V.prev, V.next]);
    V.box.appendChild(V.stage);
    V.box.appendChild(el('div', { cls: 'v-bottom' }, [V.heart]));
    document.body.appendChild(V.box);
    V.close.addEventListener('click', closeViewer);
    V.prev.addEventListener('click', function () { step(-1); });
    V.next.addEventListener('click', function () { step(1); });
    V.heart.addEventListener('click', function () { toggle(S.view[S.idx].id); });
    document.addEventListener('keydown', function (e) {
      if (V.box.hidden) return;
      if (e.key === 'Escape') closeViewer(); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(S.view[S.idx].id); }
    });
    var x0 = null;
    V.stage.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    V.stage.addEventListener('touchend', function (e) { if (x0 == null) return; var dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1); x0 = null; });
    window.addEventListener('popstate', function () { if (!V.box.hidden) { V.box.hidden = true; S.idx = -1; document.body.style.overflow = ''; } });
  }
  function openViewer(i) { S.idx = i; show(); V.box.hidden = false; document.body.style.overflow = 'hidden'; history.pushState({ v: 1 }, ''); V.close.focus(); }
  function closeViewer() { if (!V.box.hidden) history.back(); }
  function step(d) { var n = S.idx + d; if (n < 0 || n >= S.view.length) return; S.idx = n; show(); }
  function show() {
    var f = S.view[S.idx];
    V.img.src = img(f.id, 1600); V.img.alt = f.name;
    V.name.textContent = (S.idx + 1) + ' / ' + S.view.length + ' · ' + f.name;
    V.dl.href = API + '/dl/' + encodeURIComponent(f.id);
    V.prev.disabled = S.idx === 0; V.next.disabled = S.idx === S.view.length - 1;
    [S.idx + 1, S.idx - 1].forEach(function (k) { if (S.view[k]) { var p = new Image(); p.src = img(S.view[k].id, 1600); } });
    vPaint();
  }
  function vPaint() {
    var on = !!S.picks[S.view[S.idx].id];
    V.heart.setAttribute('aria-pressed', String(on));
    V.heart.lastChild.textContent = locked() ? (on ? 'In your picks' : 'Not picked') : on ? 'Picked' : 'Pick this photo';
    V.heart.disabled = locked();
  }

  // send picks
  var C = {};
  function buildConfirm() {
    C.box = el('div', { cls: 'confirm', hidden: '', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'c-title' });
    C.text = el('p');
    C.no = el('button', { cls: 'ghost', type: 'button', text: 'Not yet' });
    C.yes = el('button', { cls: 'send', type: 'button', text: 'Send' });
    C.box.appendChild(el('div', { cls: 'c-box' }, [el('h2', { id: 'c-title', text: 'Send your picks?' }), C.text, el('div', { cls: 'c-row' }, [C.no, C.yes])]));
    document.body.appendChild(C.box);
    C.no.addEventListener('click', function () { C.box.hidden = true; });
    C.yes.addEventListener('click', function () {
      C.yes.disabled = true;
      post('/submit').then(function () { S.status = 'submitted'; C.box.hidden = true; build(); toast('Sent. Thank you!'); })
        .catch(function () { C.yes.disabled = false; toast('Couldn’t send. Check your internet and try again.'); });
    });
  }
  function openConfirm() {
    C.text.textContent = 'We’ll get your ' + S.count + ' photos and start on the album. After sending, you can’t change the picks yourself. Just message us if you need to.';
    C.box.hidden = false; C.yes.disabled = false; C.no.focus();
  }
})();
