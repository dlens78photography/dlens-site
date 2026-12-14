(function () {
  var STATUSES = [['new', 'New'], ['contacted', 'Contacted'], ['quoted', 'Quoted'], ['booked', 'Booked'], ['lost', 'Lost']];
  var SOURCE = { website: 'Website', whatsapp: 'WhatsApp', phone: 'Phone call', instagram: 'Instagram', referral: 'Referral', 'walk-in': 'Walk-in', other: 'Other' };
  var state = { status: '', q: '', leads: [], counts: {} };
  var $ = function (s) { return document.querySelector(s); };
  var list = $('#list'), msg = $('#msg');

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) { if (k === 'text') n.textContent = attrs[k]; else if (k === 'cls') n.className = attrs[k]; else n.setAttribute(k, attrs[k]); }
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function api(path, opts) {
    opts = opts || {};
    if (opts.body) { opts.method = 'POST'; opts.headers = { 'Content-Type': 'application/json' }; opts.body = JSON.stringify(opts.body); }
    opts.credentials = 'same-origin';
    return fetch('/crm/api/' + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { var e = new Error(d.error || 'error'); e.status = r.status; e.data = d; throw e; } return d; });
    });
  }
  function todayIST() { var d = new Date(Date.now() + 330 * 60000); return d.toISOString().slice(0, 10); }
  function fmtDate(s) { if (!s) return ''; var d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function fmtWhen(s) { var d = new Date(s); return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }
  function digits(p) { var d = (p || '').replace(/\D/g, ''); if (d.length === 10) d = '91' + d; return d; }
  function showLogin() { $('#app').hidden = true; $('#who').hidden = true; $('#login-view').hidden = false; setTimeout(function () { $('#login-form [name=username]').focus(); }, 50); }
  function showApp() { $('#login-view').hidden = true; $('#app').hidden = false; $('#who').hidden = false; }
  function showError(e) {
    if (e.status === 401) return showLogin();
    if (e.status === 503) msg.textContent = 'The CRM isn’t set up yet. Finish the Cloudflare setup steps (database and logins), then reload this page.';
    else msg.textContent = 'Couldn’t load leads. Check your internet connection and reload.';
  }

  function renderTabs() {
    var tabs = $('#tabs'); tabs.textContent = '';
    var total = 0; for (var k in state.counts) total += state.counts[k];
    [['', 'All']].concat(STATUSES).forEach(function (s) {
      var n = s[0] ? (state.counts[s[0]] || 0) : total;
      var b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(state.status === s[0]) }, [s[1], el('b', { text: String(n) })]);
      b.addEventListener('click', function () { state.status = s[0]; load(); });
      tabs.appendChild(b);
    });
  }

  function card(L) {
    var li = el('li', { cls: 'lead', 'data-status': L.status });
    var sel = el('select', { cls: 'status', 'aria-label': 'Status for ' + L.name });
    STATUSES.forEach(function (s) { var o = el('option', { value: s[0], text: s[1] }); if (s[0] === L.status) o.selected = true; sel.appendChild(o); });
    var foot = el('span', { text: 'Received ' + fmtWhen(L.created_at) + ' · ' + (SOURCE[L.source] || L.source) });
    var saved = el('span');
    var meta = [];
    if (L.event_type) meta.push(el('b', { text: L.event_type }));
    if (L.event_date) meta.push(' · ' + fmtDate(L.event_date));
    if (L.venue) meta.push(' · ' + L.venue);
    if (L.budget) meta.push(' · ' + L.budget);

    var wa = 'https://wa.me/' + digits(L.phone) + '?text=' + encodeURIComponent('Hi ' + L.name.split(/\s|&/)[0] + ', this is DLens Photography. Thank you for your enquiry' + (L.event_type ? ' about your ' + L.event_type.toLowerCase() : '') + (L.event_date ? ' on ' + fmtDate(L.event_date) : '') + '! ');
    var actions = el('div', { cls: 'l-actions' }, [
      el('a', { cls: 'btn sm wa', href: wa, target: '_blank', rel: 'noopener', text: 'WhatsApp' }),
      el('a', { cls: 'btn sm ghost', href: 'tel:' + (L.phone || '').replace(/\s/g, ''), text: 'Call ' + L.phone }),
      L.email ? el('a', { cls: 'btn sm ghost', href: 'mailto:' + L.email, text: 'Email' }) : null,
      L.booking_id ? el('button', { cls: 'btn sm book', type: 'button', 'data-open-booking': String(L.booking_id), text: 'Open booking' })
        : (L.status !== 'lost' ? el('button', { cls: 'btn sm book', type: 'button', 'data-make-booking': '1', text: 'Make booking' }) : null),
      L.quote_token ? el('a', { cls: 'btn sm ghost', href: location.origin + '/d/' + L.quote_token, target: '_blank', rel: 'noopener', text: 'Quote ' + L.quote_number }) : null,
      L.status !== 'lost' && !L.booking_id ? el('button', { cls: 'btn sm ghost', type: 'button', 'data-make-quote': '1', text: L.quote_token ? 'New quote' : 'Quote' }) : null
    ]);
    var bk = actions.querySelector('[data-make-booking]');
    if (bk) bk.addEventListener('click', function () { openBookingForm(null, L); });
    var mq = actions.querySelector('[data-make-quote]');
    if (mq) mq.addEventListener('click', function () { openDocForm(null, 'quote', { lead: L }); });
    var ob = actions.querySelector('[data-open-booking]');
    if (ob) ob.addEventListener('click', function () { goToBooking(L.booking_id); });

    var notes = el('textarea', { rows: '2', maxlength: '4000', placeholder: 'e.g. Sent quote on WhatsApp, call back Monday' }); notes.value = L.notes || '';
    var fu = el('input', { type: 'date' }); fu.value = L.follow_up || '';
    var fuLabel = el('label', {}, ['Follow up on', fu]);
    if (L.follow_up && L.follow_up <= todayIST() && L.status !== 'booked' && L.status !== 'lost') fuLabel.classList.add('overdue');
    var more = el('div', { cls: 'l-more' }, [el('label', {}, ['Notes', notes]), fuLabel]);

    var del = el('button', { cls: 'del', type: 'button', text: 'Delete' });
    var top = el('div', { cls: 'l-top' }, [el('div', {}, [el('div', { cls: 'l-name', text: L.name }), el('div', { cls: 'l-meta' }, meta)]), sel]);
    li.appendChild(top);
    if (L.message) li.appendChild(el('p', { cls: 'l-msg', text: L.message }));
    li.appendChild(actions); li.appendChild(more);
    li.appendChild(el('div', { cls: 'l-foot' }, [foot, el('span', {}, [saved, ' ', del])]));

    function save(change) {
      saved.className = ''; saved.textContent = 'Saving…';
      api('leads/' + L.id, { body: change }).then(function (r) {
        L = r.lead; saved.className = 'saved'; saved.textContent = 'Saved';
        li.setAttribute('data-status', L.status);
        if ('status' in change) refreshCounts();
        setTimeout(function () { if (saved.textContent === 'Saved') saved.textContent = ''; }, 2500);
      }).catch(function (e) { saved.className = ''; saved.textContent = e.status === 401 ? 'Logged out, please log in again' : 'Not saved, try again'; });
    }
    sel.addEventListener('change', function () { save({ status: sel.value }); });
    notes.addEventListener('change', function () { save({ notes: notes.value }); });
    fu.addEventListener('change', function () { save({ follow_up: fu.value }); });
    del.addEventListener('click', function () {
      if (!del.classList.contains('sure')) { del.classList.add('sure'); del.textContent = 'Tap again to delete'; setTimeout(function () { del.classList.remove('sure'); del.textContent = 'Delete'; }, 4000); return; }
      api('leads/' + L.id + '/delete', { body: {} }).then(function () { li.remove(); refreshCounts(); });
    });
    return li;
  }

  function render() {
    list.textContent = '';
    if (!state.leads.length) { msg.textContent = state.q || state.status ? 'No leads match this filter.' : 'No leads yet. New website enquiries will appear here automatically.'; return; }
    msg.textContent = '';
    state.leads.forEach(function (L) { list.appendChild(card(L)); });
  }
  function apply(d) {
    state.leads = d.leads; state.counts = d.counts; renderTabs();
    var due = $('#due'); if (d.followUpsDue) { due.hidden = false; due.textContent = d.followUpsDue === 1 ? '1 lead is due for a follow-up today.' : d.followUpsDue + ' leads are due for a follow-up today.'; } else due.hidden = true;
  }
  function qs() { var p = []; if (state.status) p.push('status=' + state.status); if (state.q) p.push('q=' + encodeURIComponent(state.q)); return p.length ? '?' + p.join('&') : ''; }
  function load() { return api('leads' + qs()).then(function (d) { showApp(); apply(d); render(); }).catch(showError); }
  function refreshCounts() { api('leads' + qs()).then(apply).catch(function () {}); }

  var t; $('#q').addEventListener('input', function (e) { clearTimeout(t); t = setTimeout(function () { state.q = e.target.value.trim(); load(); }, 300); });

  // Add lead
  var dlg = $('#add'), form = $('#add-form'), err = $('#add-err');
  $('#add-btn').addEventListener('click', function () { form.reset(); err.textContent = ''; dlg.showModal(); });
  $('#add-cancel').addEventListener('click', function () { dlg.close(); });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var b = {}; new FormData(form).forEach(function (v, k) { b[k] = v; });
    if (b.name.trim().length < 2) { err.textContent = 'Please enter a name.'; return; }
    if (b.phone.replace(/\D/g, '').length < 8) { err.textContent = 'Please enter a valid phone number.'; return; }
    $('#add-save').disabled = true;
    api('leads', { body: b }).then(function () { dlg.close(); state.status = ''; state.q = ''; $('#q').value = ''; load(); })
      .catch(function () { err.textContent = 'Couldn’t save. Check your connection and try again.'; })
      .finally(function () { $('#add-save').disabled = false; });
  });

  // Login / logout
  var lf = $('#login-form'), le = $('#login-err');
  lf.addEventListener('submit', function (e) {
    e.preventDefault(); le.textContent = '';
    var u = lf.username.value.trim(), p = lf.password.value;
    if (!u || !p) { le.textContent = 'Please enter your username and password.'; return; }
    $('#login-btn').disabled = true;
    api('login', { body: { username: u, password: p } }).then(function (d) {
      lf.reset(); $('#me').textContent = d.user; showApp(); load();
    }).catch(function (err) {
      le.textContent = err.status === 429 ? 'Too many wrong attempts. Please wait 15 minutes and try again.'
        : err.status === 503 ? 'The CRM isn\u2019t set up yet. Finish the Cloudflare setup steps first.'
        : err.status === 401 ? 'That username or password is wrong.' : 'Couldn\u2019t log in. Check your connection and try again.';
    }).finally(function () { $('#login-btn').disabled = false; });
  });
  $('#logout').addEventListener('click', function () { api('logout', { body: {} }).finally(function () { list.textContent = ''; showLogin(); }); });

  // ---------- Wishes (from the couples' pages) ----------
  var ws = { status: 'pending', counts: {} }, wlist = $('#wlist'), wmsg = $('#wmsg');
  function prettyCouple(slug) { return slug.replace(/-[a-z0-9]{4,}$/, '').split('-').map(function (w) { return w === 'and' ? '&' : w.charAt(0).toUpperCase() + w.slice(1); }).join(' '); }
  function wBadge() { var b = $('#wpend'); var n = ws.counts.pending || 0; b.hidden = !n; b.textContent = String(n); }
  function wTabs() {
    var t = $('#wtabs'); t.textContent = '';
    [['pending', 'Waiting for approval'], ['approved', 'Approved']].forEach(function (s) {
      var b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(ws.status === s[0]) }, [s[1], el('b', { text: String(ws.counts[s[0]] || 0) })]);
      b.addEventListener('click', function () { ws.status = s[0]; loadWishes(); });
      t.appendChild(b);
    });
  }
  function wCard(W) {
    var li = el('li', { cls: 'lead wish' });
    var page = el('a', { href: '/couples/' + W.couple + '/#wishes', target: '_blank', rel: 'noopener', text: prettyCouple(W.couple) + '\u2019s page' });
    li.appendChild(el('div', { cls: 'l-top' }, [el('div', {}, [el('div', { cls: 'l-name', text: W.name }), el('div', { cls: 'l-meta' }, ['For ', page])])]));
    li.appendChild(el('p', { cls: 'l-msg', text: W.text }));
    var approve = el('button', { cls: 'btn sm', type: 'button', text: W.status === 'approved' ? 'Hide from page' : 'Approve' });
    var del = el('button', { cls: 'del', type: 'button', text: 'Delete' });
    var note = el('span');
    li.appendChild(el('div', { cls: 'l-actions' }, [approve]));
    li.appendChild(el('div', { cls: 'l-foot' }, [el('span', { text: 'Sent ' + fmtWhen(W.created_at) + (W.updated_by ? ' \u00b7 last changed by ' + W.updated_by : '') }), el('span', {}, [note, ' ', del])]));
    approve.addEventListener('click', function () {
      approve.disabled = true;
      api('wishes/' + W.id, { body: { status: W.status === 'approved' ? 'pending' : 'approved' } }).then(function () { li.remove(); loadWishes(true); })
        .catch(function (e) { approve.disabled = false; note.textContent = e.status === 401 ? 'Logged out, please log in again' : 'Not saved, try again'; });
    });
    del.addEventListener('click', function () {
      if (!del.classList.contains('sure')) { del.classList.add('sure'); del.textContent = 'Tap again to delete'; setTimeout(function () { del.classList.remove('sure'); del.textContent = 'Delete'; }, 4000); return; }
      api('wishes/' + W.id + '/delete', { body: {} }).then(function () { li.remove(); loadWishes(true); });
    });
    return li;
  }
  function loadWishes(countsOnly) {
    return api('wishes?status=' + ws.status).then(function (d) {
      ws.counts = d.counts; wBadge(); wTabs();
      if (countsOnly && wlist.children.length) return;
      wlist.textContent = '';
      if (!d.wishes.length) { wmsg.textContent = ws.status === 'pending' ? 'No wishes waiting. New wishes from the couples\u2019 pages will appear here.' : 'No approved wishes yet.'; return; }
      wmsg.textContent = ''; d.wishes.forEach(function (W) { wlist.appendChild(wCard(W)); });
    }).catch(function (e) { if (e.status === 401) showLogin(); else wmsg.textContent = 'Couldn\u2019t load wishes. Check your internet connection and reload.'; });
  }
  function showView(v, keep) {
    ['leads', 'bookings', 'calendar', 'money', 'delivery', 'wishes', 'settings'].forEach(function (x) { $('#' + x + '-view').hidden = v !== x; });
    document.querySelectorAll('.views button').forEach(function (b) { if (b.getAttribute('data-view') === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (v === 'wishes') loadWishes();
    if (v === 'bookings' && !keep) loadBookings();
    if (v === 'calendar') loadCalendar();
    if (v === 'money') loadMoney();
    if (v === 'delivery') loadDelivery();
    if (v === 'settings') loadSettings();
    if (v === 'leads' && !keep) load();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('.views button').forEach(function (b) { b.addEventListener('click', function () { showView(b.getAttribute('data-view')); }); });
  

  // ---------- Bookings ----------
  var BSTAT = [['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
  var bs = { view: 'upcoming', q: '', counts: {}, today: todayIST() }, blist = $('#blist'), bmsg = $('#bmsg');
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function dayLabel(s) { var d = new Date(s + 'T00:00:00'); return WD[d.getDay()] + ', ' + d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function t12(t) { if (!t) return ''; var h = +t.slice(0, 2), m = t.slice(3); return ((h % 12) || 12) + (m === '00' ? '' : ':' + m) + (h < 12 ? ' AM' : ' PM'); }
  function timeRange(e) { return e.start_time ? t12(e.start_time) + (e.end_time ? ' – ' + t12(e.end_time) : '') : ''; }
  function rupees(n) { return n == null ? '' : '₹' + Number(n).toLocaleString('en-IN'); }
  function clashText(list) {
    if (!list || !list.length) return '';
    return 'Already booked that day: ' + list.map(function (c) { return c.booking_name + ' (' + c.name + (c.start_time ? ', ' + t12(c.start_time) : '') + (c.team ? ', team: ' + c.team : '') + ')'; }).join('; ') + '. You can still save it.';
  }
  function bTabs() {
    var t = $('#btabs'); t.textContent = '';
    [['upcoming', 'Upcoming'], ['past', 'Past'], ['cancelled', 'Cancelled'], ['all', 'All']].forEach(function (x) {
      var b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(bs.view === x[0]) }, [x[1], el('b', { text: String(bs.counts[x[0]] || 0) })]);
      b.addEventListener('click', function () { bs.view = x[0]; loadBookings(); });
      t.appendChild(b);
    });
  }
  function eventRow(B, E) {
    var when = el('div', { cls: 'ev-when' }, [el('b', { text: dayLabel(E.date) }), E.start_time ? el('span', { text: timeRange(E) }) : null]);
    var where = E.venue ? (E.map ? el('a', { href: E.map, target: '_blank', rel: 'noopener', text: E.venue }) : el('span', { text: E.venue })) : null;
    var info = el('div', { cls: 'ev-info' }, [el('div', { cls: 'ev-name', text: E.name }), where, E.team ? el('div', { cls: 'ev-team', text: 'Team: ' + E.team }) : null, E.notes ? el('div', { cls: 'ev-notes', text: E.notes }) : null]);
    var edit = el('button', { cls: 'link-btn', type: 'button', text: 'Edit' });
    var del = el('button', { cls: 'del', type: 'button', text: 'Remove' });
    edit.addEventListener('click', function () { openEventForm(B, E); });
    del.addEventListener('click', function () {
      if (!del.classList.contains('sure')) { del.classList.add('sure'); del.textContent = 'Tap again'; setTimeout(function () { del.classList.remove('sure'); del.textContent = 'Remove'; }, 4000); return; }
      api('events/' + E.id + '/delete', { body: {} }).then(function () { loadBookings(); });
    });
    var li = el('li', { cls: 'ev' + (E.date < bs.today ? ' done' : ''), id: 'e-' + E.id }, [when, info, el('div', { cls: 'ev-act' }, [edit, del])]);
    return li;
  }
  function bCard(B) {
    var li = el('li', { cls: 'lead booking', 'data-bstatus': B.status, id: 'b-' + B.id });
    var sel = el('select', { cls: 'status', 'aria-label': 'Booking status for ' + B.name });
    BSTAT.forEach(function (x) { var o = el('option', { value: x[0], text: x[1] }); if (x[0] === B.status) o.selected = true; sel.appendChild(o); });
    var meta = [];
    if (B.kind) meta.push(el('b', { text: B.kind }));
    if (B.amount != null) meta.push(' · ' + rupees(B.amount));
    if (B.next_date && B.status === 'confirmed') meta.push(' · next: ' + dayLabel(B.next_date));
    li.appendChild(el('div', { cls: 'l-top' }, [el('div', {}, [el('div', { cls: 'l-name', text: B.name }), el('div', { cls: 'l-meta' }, meta)]), sel]));
    if (B.package) li.appendChild(el('p', { cls: 'l-msg', text: B.package }));
    var evs = el('ul', { cls: 'evs' });
    (B.events || []).forEach(function (E) { evs.appendChild(eventRow(B, E)); });
    if (!(B.events || []).length) evs.appendChild(el('li', { cls: 'ev-empty', text: 'No events yet. Add the Haldi, Wedding, Reception and so on.' }));
    li.appendChild(evs);
    li.appendChild(moneySection(B));
    li.appendChild(deliverySection(B));
    li.appendChild(gallerySection(B));
    var addEv = el('button', { cls: 'btn sm', type: 'button', text: '+ Add event' });
    var editB = el('button', { cls: 'btn sm ghost', type: 'button', text: 'Edit details' });
    var acts = [addEv, editB];
    if (B.phone) {
      var first = B.name.split(/\s|&/)[0];
      acts.push(el('a', { cls: 'btn sm wa', href: 'https://wa.me/' + digits(B.phone) + '?text=' + encodeURIComponent('Hi ' + first + ', this is DLens Photography. '), target: '_blank', rel: 'noopener', text: 'WhatsApp' }));
      acts.push(el('a', { cls: 'btn sm ghost', href: 'tel:' + B.phone.replace(/\s/g, ''), text: 'Call' }));
    }
    li.appendChild(el('div', { cls: 'l-actions' }, acts));
    var notes = el('textarea', { rows: '2', maxlength: '4000', placeholder: 'e.g. Advance received, album size, family requests' }); notes.value = B.notes || '';
    li.appendChild(el('div', { cls: 'l-more one' }, [el('label', {}, ['Notes', notes])]));
    var saved = el('span'), del = el('button', { cls: 'del', type: 'button', text: 'Delete booking' });
    li.appendChild(el('div', { cls: 'l-foot' }, [el('span', { text: 'Booked ' + fmtWhen(B.created_at) + (B.updated_by ? ' · last change by ' + B.updated_by : '') }), el('span', {}, [saved, ' ', del])]));
    function save(ch) {
      saved.className = ''; saved.textContent = 'Saving…';
      api('bookings/' + B.id, { body: ch }).then(function (r) { B = r.booking; li.setAttribute('data-bstatus', B.status); saved.className = 'saved'; saved.textContent = 'Saved'; if ('status' in ch) refreshBCounts(); })
        .catch(function (e) { saved.textContent = e.status === 401 ? 'Logged out, please log in again' : 'Not saved, try again'; });
    }
    sel.addEventListener('change', function () { save({ status: sel.value }); });
    notes.addEventListener('change', function () { save({ notes: notes.value }); });
    addEv.addEventListener('click', function () { openEventForm(B, null); });
    editB.addEventListener('click', function () { openBookingForm(B, null); });
    del.addEventListener('click', function () {
      if (!del.classList.contains('sure')) { del.classList.add('sure'); del.textContent = 'Tap again to delete booking and its events'; setTimeout(function () { del.classList.remove('sure'); del.textContent = 'Delete booking'; }, 4000); return; }
      api('bookings/' + B.id + '/delete', { body: {} }).then(function () { li.remove(); refreshBCounts(); });
    });
    return li;
  }
  function bqs() { return '?view=' + bs.view + (bs.q ? '&q=' + encodeURIComponent(bs.q) : ''); }
  function loadBookings() {
    return api('bookings' + bqs()).then(function (d) {
      bs.counts = d.counts; bs.today = d.today || bs.today; bTabs(); blist.textContent = '';
      if (!d.bookings.length) { bmsg.textContent = bs.q ? 'No bookings match your search.' : bs.view === 'upcoming' ? 'No upcoming bookings. Use “Make booking” on a lead, or “+ New booking”.' : 'Nothing here yet.'; return; }
      bmsg.textContent = ''; d.bookings.forEach(function (B) { blist.appendChild(bCard(B)); });
    }).catch(function (e) { if (e.status === 401) showLogin(); else bmsg.textContent = 'Couldn’t load bookings. Check your connection and reload.'; });
  }
  function refreshBCounts() { api('bookings' + bqs()).then(function (d) { bs.counts = d.counts; bTabs(); }).catch(function () {}); }
  var bt; $('#bq').addEventListener('input', function (e) { clearTimeout(bt); bt = setTimeout(function () { bs.q = e.target.value.trim(); loadBookings(); }, 300); });
  function goToBooking(id) {
    bs.view = 'all'; bs.q = ''; $('#bq').value = '';
    showView('bookings', true);
    loadBookings().then(function () { var c = document.getElementById('b-' + id); if (c) { c.scrollIntoView({ block: 'start', behavior: 'smooth' }); c.classList.add('flash'); setTimeout(function () { c.classList.remove('flash'); }, 2200); } });
  }

  // booking form (new / edit / from a lead)
  var bdlg = $('#bdlg'), bform = $('#bform'), berr = $('#berr'), bclash = $('#bclash'), bEditing = null, bFromLead = null, bFromQuote = null;
  function checkClash(date, bookingId, excludeEvent, box) {
    box.hidden = true; if (!date) return;
    api('clashes?date=' + date + '&booking=' + (bookingId || 0) + '&exclude_event=' + (excludeEvent || 0)).then(function (d) {
      var t = clashText(d.clashes); box.textContent = t; box.hidden = !t;
    }).catch(function () {});
  }
  function openBookingForm(B, L, Q) {
    bEditing = B; bFromLead = L; bFromQuote = Q || null; bform.reset(); berr.textContent = ''; bclash.hidden = true;
    $('#bdlg-title').textContent = B ? 'Edit booking' : L ? 'Make booking: ' + L.name : Q ? 'Make booking from ' + Q.number : 'New booking';
    $('#bfirst').hidden = !!B;
    var f = bform.elements;
    if (B) { f.name.value = B.name || ''; f.phone.value = B.phone || ''; f.email.value = B.email || ''; f.kind.value = B.kind || 'Wedding'; f.amount.value = B.amount == null ? '' : B.amount; f['package'].value = B['package'] || ''; f.notes.value = B.notes || ''; }
    if (L) {
      f.name.value = L.name || ''; f.phone.value = L.phone || ''; f.email.value = L.email || '';
      var k = { 'Pre-Wedding': 'Pre-Wedding', 'Pre-wedding': 'Pre-Wedding' }[L.event_type] || L.event_type;
      if (k && [].some.call(f.kind.options, function (o) { return o.value === k; })) f.kind.value = k;
      f.ev_name.value = (L.event_type === 'Wedding' || !L.event_type) ? 'Wedding' : L.event_type;
      f.ev_date.value = L.event_date || ''; f.ev_venue.value = L.venue || ''; f.notes.value = L.notes || '';
      checkClash(f.ev_date.value, 0, 0, bclash);
    }
    if (Q) {
      f.name.value = Q.client_name || ''; f.phone.value = Q.client_phone || ''; f.email.value = Q.client_email || '';
      f.amount.value = Q.total; f['package'].value = Q.items.map(function (i) { return i.desc; }).join(', ').slice(0, 300);
    }
    bdlg.showModal();
  }
  bform.elements.ev_date.addEventListener('change', function (e) { checkClash(e.target.value, 0, 0, bclash); });
  $('#badd-btn').addEventListener('click', function () { openBookingForm(null, null); });
  $('#bcancel').addEventListener('click', function () { bdlg.close(); });
  bform.addEventListener('submit', function (e) {
    e.preventDefault(); berr.textContent = '';
    var f = bform.elements;
    var body = { name: f.name.value, phone: f.phone.value, email: f.email.value, kind: f.kind.value, amount: f.amount.value, 'package': f['package'].value, notes: f.notes.value };
    if (body.name.trim().length < 2) { berr.textContent = 'Please enter the couple’s or client’s name.'; return; }
    if (body.amount && !/^[\d,\s₹]+$/.test(body.amount)) { berr.textContent = 'Amount should be a number, e.g. 350000.'; return; }
    if (!bEditing) {
      if (bFromLead) body.lead_id = bFromLead.id;
      else if (bFromQuote && bFromQuote.lead_id) body.lead_id = bFromQuote.lead_id;
      if (f.ev_date.value) {
        if (!f.ev_name.value.trim()) { berr.textContent = 'Please name the first event (e.g. Wedding), or clear its date.'; return; }
        body.first_event = { name: f.ev_name.value, date: f.ev_date.value, start_time: f.ev_start.value, venue: f.ev_venue.value, team: f.ev_team.value };
      }
    }
    $('#bsave').disabled = true;
    api(bEditing ? 'bookings/' + bEditing.id : 'bookings', { body: body }).then(function (r) {
      bdlg.close();
      var id = r.booking.id, Q = bFromQuote;
      if (bFromLead) load();
      if (Q) {
        openSecs['m' + id] = true;
        api('docs/' + Q.id, { body: { client_name: Q.client_name, client_phone: Q.client_phone, client_email: Q.client_email, issue_date: Q.issue_date, due_date: Q.due_date, items: Q.items, discount: Q.discount, notes: Q.notes, status: 'accepted', booking_id: id, lead_id: Q.lead_id } })
          .then(function () { goToBooking(id); }, function () { goToBooking(id); });
      } else goToBooking(id);
    }).catch(function (e) { berr.textContent = e.message === 'amount' ? 'Amount should be a number, e.g. 350000.' : e.status === 401 ? 'You were logged out. Please log in again.' : 'Couldn’t save. Check the details and try again.'; })
      .finally(function () { $('#bsave').disabled = false; });
  });

  // event form
  var edlg = $('#edlg'), eform = $('#eform'), eerr = $('#eerr'), eclash = $('#eclash'), eB = null, eE = null;
  function openEventForm(B, E) {
    eB = B; eE = E; eform.reset(); eerr.textContent = ''; eclash.hidden = true;
    $('#edlg-title').textContent = E ? 'Edit event' : 'Add event'; $('#edlg-for').textContent = 'For ' + B.name;
    var f = eform.elements;
    if (E) ['name', 'date', 'start_time', 'end_time', 'venue', 'map', 'team', 'notes'].forEach(function (k) { f[k].value = E[k] || ''; });
    if (E) checkClash(E.date, B.id, E.id, eclash);
    edlg.showModal();
  }
  eform.elements.date.addEventListener('change', function (e) { checkClash(e.target.value, eB && eB.id, eE && eE.id, eclash); });
  $('#ecancel').addEventListener('click', function () { edlg.close(); });
  eform.addEventListener('submit', function (e) {
    e.preventDefault(); eerr.textContent = '';
    var f = eform.elements, body = {};
    ['name', 'date', 'start_time', 'end_time', 'venue', 'map', 'team', 'notes'].forEach(function (k) { body[k] = f[k].value; });
    if (body.name.trim().length < 2) { eerr.textContent = 'Please name the event, e.g. Haldi or Reception.'; return; }
    if (!body.date) { eerr.textContent = 'Please pick the date.'; return; }
    if (body.map && !/^https:\/\//i.test(body.map.trim())) { eerr.textContent = 'The Maps link should start with https://'; return; }
    $('#esave').disabled = true;
    api(eE ? 'events/' + eE.id : 'bookings/' + eB.id + '/events', { body: body }).then(function () {
      edlg.close();
      if (!$('#calendar-view').hidden) loadCalendar(); else goToBooking(eB.id);
    }).catch(function (err) { eerr.textContent = err.status === 401 ? 'You were logged out. Please log in again.' : 'Couldn’t save. Check the date and times and try again.'; })
      .finally(function () { $('#esave').disabled = false; });
  });

  // ---------- Calendar ----------
  var cal = { month: todayIST().slice(0, 7) };
  function shiftMonth(m, n) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + String(mo + 1).padStart(2, '0'); }
  function monthName(m) { return new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }); }
  function loadCalendar() {
    $('#cal-title').textContent = monthName(cal.month);
    return api('calendar?month=' + cal.month).then(function (d) { renderCal(d); $('#cmsg').textContent = ''; })
      .catch(function (e) { if (e.status === 401) showLogin(); else $('#cmsg').textContent = 'Couldn’t load the calendar. Check your connection and reload.'; });
  }
  function chip(E, short) {
    var c = el('button', { type: 'button', cls: 'chip' + (E.booking_status === 'cancelled' ? ' off' : ''), title: E.booking_name + ': ' + E.name + (E.start_time ? ' at ' + t12(E.start_time) : '') }, [short ? null : el('b', { text: E.booking_name }), short ? E.booking_name.split(/\s|&/)[0] + ' · ' + E.name : ' ' + E.name]);
    c.addEventListener('click', function () { goToBooking(E.booking_id); });
    return c;
  }
  function renderCal(d) {
    var g = $('#cal'); g.textContent = '';
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach(function (w) { g.appendChild(el('div', { cls: 'cal-wd', role: 'columnheader', text: w })); });
    var first = new Date(d.month + '-01T00:00:00'), lead = (first.getDay() + 6) % 7;
    var days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    var byDay = {}; d.events.forEach(function (E) { (byDay[E.date] = byDay[E.date] || []).push(E); });
    for (var i = 0; i < lead; i++) g.appendChild(el('div', { cls: 'cal-d blank', 'aria-hidden': 'true' }));
    for (var day = 1; day <= days; day++) {
      var iso = d.month + '-' + String(day).padStart(2, '0'), evs = byDay[iso] || [];
      var live = evs.filter(function (E) { return E.booking_status !== 'cancelled'; });
      var cell = el('div', { cls: 'cal-d' + (iso === d.today ? ' today' : '') + (live.length > 1 ? ' busy' : live.length ? ' has' : ''), role: 'gridcell', 'aria-label': dayLabel(iso) + (live.length ? ', ' + live.length + ' event' + (live.length > 1 ? 's' : '') : '') }, [el('span', { cls: 'cal-n', text: String(day) })]);
      evs.slice(0, 3).forEach(function (E) { cell.appendChild(chip(E, true)); });
      if (evs.length > 3) cell.appendChild(el('span', { cls: 'cal-more', text: '+' + (evs.length - 3) + ' more' }));
      if (live.length) cell.appendChild(el('span', { cls: 'cal-dot', 'aria-hidden': 'true', text: String(live.length) }));
      g.appendChild(cell);
    }
    var a = $('#agenda'); a.textContent = '';
    if (!d.events.length) { a.appendChild(el('p', { cls: 'msg', text: 'No events booked in ' + monthName(d.month) + '.' })); return; }
    Object.keys(byDay).sort().forEach(function (iso) {
      var ul = el('ul', { cls: 'ag-list' });
      byDay[iso].forEach(function (E) {
        var row = el('li', { cls: 'ag' + (E.booking_status === 'cancelled' ? ' off' : '') }, [
          el('span', { cls: 'ag-t', text: E.start_time ? timeRange(E) : 'Time not set' }),
          el('span', { cls: 'ag-main' }, [el('b', { text: E.booking_name }), ' · ' + E.name + (E.venue ? ' · ' + E.venue : '') + (E.booking_status === 'cancelled' ? ' (cancelled)' : '')]),
          E.team ? el('span', { cls: 'ag-team', text: 'Team: ' + E.team }) : null
        ]);
        row.addEventListener('click', function () { goToBooking(E.booking_id); });
        ul.appendChild(row);
      });
      var live = byDay[iso].filter(function (E) { return E.booking_status !== 'cancelled'; });
      a.appendChild(el('div', { cls: 'ag-day' + (iso === d.today ? ' today' : '') }, [el('h3', {}, [dayLabel(iso), live.length > 1 ? el('span', { cls: 'ag-warn', text: live.length + ' events this day' }) : null]), ul]));
    });
  }
  $('#cal-prev').addEventListener('click', function () { cal.month = shiftMonth(cal.month, -1); loadCalendar(); });
  $('#cal-next').addEventListener('click', function () { cal.month = shiftMonth(cal.month, 1); loadCalendar(); });
  $('#cal-today').addEventListener('click', function () { cal.month = todayIST().slice(0, 7); loadCalendar(); });


  // ---------- shared bits for money and delivery ----------
  var METHOD = { upi: 'UPI', cash: 'Cash', bank: 'Bank transfer', cheque: 'Cheque', card: 'Card', other: 'Other' };
  var QSTAT = [['draft', 'Draft'], ['sent', 'Sent'], ['accepted', 'Accepted'], ['declined', 'Declined']];
  var ISTAT = [['open', 'Open'], ['void', 'Cancelled']];
  var DSTAT = [['todo', 'Not started'], ['editing', 'Editing'], ['review', 'With client'], ['changes', 'Changes asked'], ['done', 'Delivered']];
  var openSecs = {};
  function label(list, v) { for (var i = 0; i < list.length; i++) if (list[i][0] === v) return list[i][1]; return v; }
  function firstName(n) { return (n || '').split(/\s|&/)[0]; }
  function docLink(D) { return location.origin + '/d/' + D.token; }
  function waDoc(D) {
    if (!D.client_phone) return null;
    var what = D.kind === 'quote' ? 'quotation' : 'invoice';
    var t = 'Hi ' + firstName(D.client_name) + ', here is your ' + what + ' ' + D.number + ' from DLens Photography: ' + docLink(D);
    return el('a', { cls: 'btn sm wa', href: 'https://wa.me/' + digits(D.client_phone) + '?text=' + encodeURIComponent(t), target: '_blank', rel: 'noopener', text: 'WhatsApp' });
  }
  function twoStepDelete(btn, idle, sure, go) {
    btn.addEventListener('click', function () {
      if (!btn.classList.contains('sure')) { btn.classList.add('sure'); btn.textContent = sure; setTimeout(function () { btn.classList.remove('sure'); btn.textContent = idle; }, 4000); return; }
      go();
    });
  }
  function section(key, title, summary, kids) {
    var d = el('details', { cls: 'bsec' });
    if (openSecs[key]) d.open = true;
    d.addEventListener('toggle', function () { openSecs[key] = d.open; });
    d.appendChild(el('summary', {}, [el('b', { text: title }), summary ? el('span', { text: summary }) : null]));
    kids.forEach(function (k) { if (k) d.appendChild(k); });
    return d;
  }
  function refreshBooking(id) {
    return api('bookings/' + id).then(function (r) {
      var B = r.booking, next = (B.events || []).filter(function (e) { return e.date >= bs.today; })[0];
      B.next_date = next ? next.date : null;
      var old = document.getElementById('b-' + id);
      if (old) old.replaceWith(bCard(B));
    }).catch(function (e) { if (e.status === 401) showLogin(); });
  }
  function afterChange(bookingId) {
    if (bookingId && document.getElementById('b-' + bookingId) && !$('#bookings-view').hidden) refreshBooking(bookingId);
    if (!$('#money-view').hidden) loadMoney();
    if (!$('#delivery-view').hidden) loadDelivery();
  }

  // money section on a booking card
  function moneySection(B) {
    var M = B.money || { total: B.amount || 0, paid: 0, balance: B.amount || 0 };
    var pct = M.total > 0 ? Math.min(100, Math.round(M.paid / M.total * 100)) : 0;
    var sum = M.total ? (M.balance > 0 ? rupees(M.balance) + ' due' : 'Paid in full') : (B.payments.length ? rupees(M.paid) + ' received' : 'No amount set');
    var figs = el('div', { cls: 'mfig' }, [
      el('span', {}, ['Total ', el('b', { text: M.total ? rupees(M.total) : '–' })]),
      el('span', {}, ['Received ', el('b', { text: rupees(M.paid) })]),
      el('span', { cls: M.balance > 0 ? 'owed' : '' }, ['Balance ', el('b', { text: rupees(Math.max(0, M.balance)) })])
    ]);
    var bar = el('div', { cls: 'mbar', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': pct + '% paid' }, [el('i')]);
    bar.firstChild.style.width = pct + '%';
    var pl = el('ul', { cls: 'rows' });
    (B.payments || []).forEach(function (P) {
      var del = el('button', { cls: 'del', type: 'button', text: 'Remove' });
      twoStepDelete(del, 'Remove', 'Tap again', function () { api('payments/' + P.id + '/delete', { body: {} }).then(function () { afterChange(B.id); }); });
      pl.appendChild(el('li', {}, [el('span', { cls: 'r-main' }, [el('b', { text: rupees(P.amount) }), ' · ' + fmtDate(P.paid_on) + ' · ' + (METHOD[P.method] || P.method) + (P.note ? ' · ' + P.note : '')]), del]));
    });
    if (!(B.payments || []).length) pl.appendChild(el('li', { cls: 'ev-empty', text: 'No payments recorded yet.' }));
    var dl = el('ul', { cls: 'rows' });
    (B.docs || []).forEach(function (D) { dl.appendChild(docRow(D, B)); });
    var addP = el('button', { cls: 'btn sm', type: 'button', text: '+ Payment' });
    var addI = el('button', { cls: 'btn sm ghost', type: 'button', text: '+ Invoice' });
    var addQ = el('button', { cls: 'btn sm ghost', type: 'button', text: '+ Quote' });
    addP.addEventListener('click', function () { openPayForm(B); });
    addI.addEventListener('click', function () { openDocForm(null, 'invoice', { booking: B }); });
    addQ.addEventListener('click', function () { openDocForm(null, 'quote', { booking: B }); });
    return section('m' + B.id, 'Money', sum, [figs, bar, el('h4', { text: 'Payments' }), pl,
      (B.docs || []).length ? el('h4', { text: 'Quotes and invoices' }) : null, (B.docs || []).length ? dl : null,
      el('div', { cls: 'l-actions' }, [addP, addI, addQ])]);
  }
  function docRow(D, B) {
    var isQ = D.kind === 'quote';
    var st = isQ ? label(QSTAT, D.status) : label(ISTAT, D.status);
    var open = el('a', { cls: 'link-btn', href: docLink(D), target: '_blank', rel: 'noopener', text: 'Open' });
    var edit = el('button', { cls: 'link-btn', type: 'button', text: 'Edit' });
    edit.addEventListener('click', function () { openDocForm(D, D.kind, { booking: B }); });
    var acts = [open, edit, waDoc(D)];
    if (isQ && D.status !== 'declined') {
      if (D.booking_id) {
        var mk = el('button', { cls: 'link-btn', type: 'button', text: 'Make invoice' });
        mk.addEventListener('click', function () { mk.disabled = true; api('docs/' + D.id + '/invoice', { body: { booking_id: D.booking_id } }).then(function () { afterChange(D.booking_id); }).catch(function () { mk.disabled = false; }); });
        acts.push(mk);
      } else {
        var mb = el('button', { cls: 'link-btn', type: 'button', text: 'Make booking' });
        mb.addEventListener('click', function () { openBookingForm(null, null, D); });
        acts.push(mb);
      }
    }
    var del = el('button', { cls: 'del', type: 'button', text: 'Delete' });
    twoStepDelete(del, 'Delete', 'Tap again', function () { api('docs/' + D.id + '/delete', { body: {} }).then(function () { afterChange(D.booking_id); }); });
    acts.push(del);
    return el('li', { cls: 'doc-row' + (D.status === 'void' || D.status === 'declined' ? ' off' : '') }, [
      el('span', { cls: 'r-main' }, [el('b', { text: D.number }), ' · ' + (B ? '' : D.client_name + ' · ') + rupees(D.total) + ' · ', el('span', { cls: 'pill p-' + D.status, text: st }), ' · ' + fmtDate(D.issue_date)]),
      el('span', { cls: 'r-act' }, acts)]);
  }

  // delivery section on a booking card
  function deliverySection(B) {
    var items = B.deliverables || [];
    var done = items.filter(function (d) { return d.status === 'done'; }).length;
    var late = items.filter(function (d) { return d.status !== 'done' && d.due_date && d.due_date < bs.today; }).length;
    var ul = el('ul', { cls: 'rows' });
    items.forEach(function (V) { ul.appendChild(dRow(V, B)); });
    var acts = [];
    if (!items.length) {
      ul.appendChild(el('li', { cls: 'ev-empty', text: 'Nothing to deliver yet.' }));
      var std = el('button', { cls: 'btn sm', type: 'button', text: 'Add usual items' });
      std.title = 'Edited photos, Teaser, Highlights film, Full film, Album design, Printed album';
      std.addEventListener('click', function () { std.disabled = true; openSecs['d' + B.id] = true; api('bookings/' + B.id + '/deliverables', { body: { standard: true } }).then(function () { afterChange(B.id); }).catch(function () { std.disabled = false; }); });
      acts.push(std);
    }
    var add = el('button', { cls: 'btn sm ghost', type: 'button', text: '+ Item' });
    add.addEventListener('click', function () { openDelivForm(B, null); });
    acts.push(add);
    var sum = items.length ? done + ' of ' + items.length + ' delivered' + (late ? ' · ' + late + ' overdue' : '') : '';
    return section('d' + B.id, 'Delivery', sum, [ul, el('div', { cls: 'l-actions' }, acts)]);
  }
  function dRow(V, B) {
    var late = V.status !== 'done' && V.due_date && V.due_date < (bs.today || todayIST());
    var sel = el('select', { cls: 'status sm-status', 'aria-label': 'Status for ' + V.name });
    DSTAT.forEach(function (x) { var o = el('option', { value: x[0], text: x[1] }); if (x[0] === V.status) o.selected = true; sel.appendChild(o); });
    var info = [el('b', { text: V.name })];
    if (!B) info.push(' · ', el('button', { cls: 'link-btn', type: 'button', 'data-goto': String(V.booking_id), text: V.booking_name }));
    if (V.status === 'done' && V.delivered_on) info.push(' · delivered ' + fmtDate(V.delivered_on));
    else if (V.due_date) info.push(el('span', { cls: late ? 'overdue' : '', text: ' · due ' + fmtDate(V.due_date) + (late ? ' (late)' : '') }));
    if (V.owner) info.push(' · ' + V.owner);
    var acts = [];
    if (V.link) acts.push(el('a', { cls: 'link-btn', href: V.link, target: '_blank', rel: 'noopener', text: 'Link' }));
    var phone = B ? B.phone : V.booking_phone, who = B ? B.name : V.booking_name;
    if (V.link && phone) acts.push(el('a', { cls: 'btn sm wa', href: 'https://wa.me/' + digits(phone) + '?text=' + encodeURIComponent('Hi ' + firstName(who) + ', your ' + V.name.toLowerCase() + ' ' + (/s$/i.test(V.name) ? 'are' : 'is') + ' ready: ' + V.link), target: '_blank', rel: 'noopener', text: 'Send' }));
    var edit = el('button', { cls: 'link-btn', type: 'button', text: 'Edit' });
    edit.addEventListener('click', function () { openDelivForm(B || { id: V.booking_id, name: V.booking_name }, V); });
    var del = el('button', { cls: 'del', type: 'button', text: 'Remove' });
    twoStepDelete(del, 'Remove', 'Tap again', function () { api('deliverables/' + V.id + '/delete', { body: {} }).then(function () { afterChange(V.booking_id); }); });
    acts.push(edit, del);
    var li = el('li', { cls: 'dv' + (V.status === 'done' ? ' done' : '') + (late ? ' late' : '') }, [el('span', { cls: 'r-main' }, info), sel, el('span', { cls: 'r-act' }, acts)]);
    var g = li.querySelector('[data-goto]'); if (g) g.addEventListener('click', function () { goToBooking(V.booking_id); });
    sel.addEventListener('change', function () {
      sel.disabled = true;
      api('deliverables/' + V.id, { body: { status: sel.value } }).then(function () { afterChange(V.booking_id); loadLateBadge(); })
        .catch(function () { sel.disabled = false; sel.value = V.status; });
    });
    return li;
  }

  // ---------- quote / invoice form ----------
  var ddlg = $('#ddlg'), dform = $('#dform'), derr = $('#derr'), dCtx = null;
  function itemRow(it) {
    var d = el('input', { cls: 'it-desc', maxlength: '300', placeholder: 'e.g. Candid photography, 2 days', 'aria-label': 'Description' });
    var a = el('input', { cls: 'it-amt', inputmode: 'numeric', maxlength: '12', placeholder: '₹', 'aria-label': 'Amount in rupees' });
    var x = el('button', { cls: 'del', type: 'button', text: 'Remove', 'aria-label': 'Remove line' });
    d.value = it ? it.desc : ''; a.value = it && it.amount != null ? it.amount : '';
    var row = el('div', { cls: 'it-row' }, [d, a, x]);
    x.addEventListener('click', function () { row.remove(); docTotal(); });
    a.addEventListener('input', docTotal);
    return row;
  }
  function num(v) { var r = String(v || '').replace(/[,\s₹]/g, ''); return /^\d+$/.test(r) ? Number(r) : (r === '' ? 0 : NaN); }
  function readItems() {
    var out = [];
    [].forEach.call($('#ditems').children, function (r) { var d = r.querySelector('.it-desc').value.trim(), a = r.querySelector('.it-amt').value; if (d || a) out.push({ desc: d, amount: a }); });
    return out;
  }
  function docTotal() {
    var sub = 0, bad = false;
    readItems().forEach(function (i) { var n = num(i.amount); if (isNaN(n)) bad = true; else sub += n; });
    var disc = num(dform.elements.discount.value);
    $('#dtotal').textContent = bad || isNaN(disc) ? '' : 'Total: ' + rupees(Math.max(0, sub - disc));
  }
  function openDocForm(D, kind, ctx) {
    ctx = ctx || {}; dCtx = { doc: D, kind: kind, booking: ctx.booking || null, lead: ctx.lead || null };
    dform.reset(); derr.textContent = ''; $('#ditems').textContent = '';
    var f = dform.elements, isQ = kind === 'quote';
    $('#ddlg-title').textContent = (D ? 'Edit ' : 'New ') + (isQ ? 'quote' : 'invoice') + (D ? ' ' + D.number : '');
    $('#due-label').firstChild.textContent = isQ ? 'Valid until (optional)' : 'Due by (optional)';
    var st = $('#dstatus'); st.textContent = '';
    (isQ ? QSTAT : ISTAT).forEach(function (x) { st.appendChild(el('option', { value: x[0], text: x[1] })); });
    var B = dCtx.booking, L = dCtx.lead;
    $('#ddlg-for').textContent = B ? 'For booking: ' + B.name : L ? 'For lead: ' + L.name : '';
    if (D) {
      f.client_name.value = D.client_name; f.client_phone.value = D.client_phone || ''; f.client_email.value = D.client_email || '';
      f.issue_date.value = D.issue_date; f.due_date.value = D.due_date || ''; f.discount.value = D.discount || ''; f.notes.value = D.notes || ''; st.value = D.status;
      D.items.forEach(function (it) { $('#ditems').appendChild(itemRow(it)); });
    } else {
      var src = B || L || {};
      f.client_name.value = src.name || ''; f.client_phone.value = src.phone || ''; f.client_email.value = src.email || '';
      f.issue_date.value = todayIST();
      if (B && !isQ && !(B.docs || []).some(function (d) { return d.kind === 'invoice'; }) && B.amount != null) $('#ditems').appendChild(itemRow({ desc: B['package'] || B.kind || 'Photography', amount: B.amount }));
      else if (L && L.event_type) $('#ditems').appendChild(itemRow({ desc: L.event_type + (L.event_date ? ', ' + fmtDate(L.event_date) : ''), amount: '' }));
    }
    if (!$('#ditems').children.length) $('#ditems').appendChild(itemRow(null));
    docTotal(); ddlg.showModal();
  }
  $('#dadd-item').addEventListener('click', function () { var r = itemRow(null); $('#ditems').appendChild(r); r.querySelector('input').focus(); });
  dform.elements.discount.addEventListener('input', docTotal);
  $('#dcancel').addEventListener('click', function () { ddlg.close(); });
  dform.addEventListener('submit', function (e) {
    e.preventDefault(); derr.textContent = '';
    var f = dform.elements, items = readItems(), D = dCtx.doc;
    if (f.client_name.value.trim().length < 2) { derr.textContent = 'Please enter the client’s name.'; return; }
    if (!items.length) { derr.textContent = 'Add at least one line with a description and amount.'; return; }
    for (var i = 0; i < items.length; i++) {
      if (!items[i].desc) { derr.textContent = 'Every line needs a description.'; return; }
      if (isNaN(num(items[i].amount))) { derr.textContent = 'Amounts should be numbers, e.g. 80000.'; return; }
    }
    if (isNaN(num(f.discount.value))) { derr.textContent = 'Discount should be a number, e.g. 5000.'; return; }
    var body = { kind: dCtx.kind, client_name: f.client_name.value, client_phone: f.client_phone.value, client_email: f.client_email.value, issue_date: f.issue_date.value, due_date: f.due_date.value,
      items: items, discount: f.discount.value, status: f.status.value, notes: f.notes.value,
      booking_id: D ? D.booking_id : (dCtx.booking ? dCtx.booking.id : null), lead_id: D ? D.lead_id : (dCtx.lead ? dCtx.lead.id : null) };
    $('#dsave').disabled = true;
    api(D ? 'docs/' + D.id : 'docs', { body: body }).then(function (r) {
      ddlg.close();
      if (dCtx.booking) openSecs['m' + dCtx.booking.id] = true;
      afterChange(r.doc.booking_id);
      if (dCtx.lead && !$('#leads-view').hidden) load();
    }).catch(function (err) { derr.textContent = err.status === 401 ? 'You were logged out. Please log in again.' : 'Couldn’t save. Check the lines and amounts and try again.'; })
      .finally(function () { $('#dsave').disabled = false; });
  });

  // ---------- payment form ----------
  var pdlg = $('#pdlg'), pform = $('#pform'), perr = $('#perr'), pB = null;
  function openPayForm(B) {
    pB = B; pform.reset(); perr.textContent = '';
    var f = pform.elements; f.paid_on.value = todayIST();
    var M = B.money || {}; if (M.balance > 0 && !(B.payments || []).length) f.amount.placeholder = 'Balance ' + rupees(M.balance);
    $('#pdlg-for').textContent = B.name + (M.total ? ' · balance ' + rupees(Math.max(0, M.balance)) : '');
    var invs = (B.docs || []).filter(function (d) { return d.kind === 'invoice' && d.status !== 'void'; });
    var s = $('#pdoc'); s.textContent = '';
    s.appendChild(el('option', { value: '', text: 'Not linked' }));
    invs.forEach(function (d) { s.appendChild(el('option', { value: String(d.id), text: d.number + ' · ' + rupees(d.total) })); });
    if (invs.length === 1) s.value = String(invs[0].id);
    $('#pdoc-label').hidden = !invs.length;
    pdlg.showModal(); setTimeout(function () { f.amount.focus(); }, 50);
  }
  $('#pcancel').addEventListener('click', function () { pdlg.close(); });
  pform.addEventListener('submit', function (e) {
    e.preventDefault(); perr.textContent = '';
    var f = pform.elements, a = num(f.amount.value);
    if (!a || isNaN(a)) { perr.textContent = 'Enter the amount received, e.g. 50000.'; return; }
    if (!f.paid_on.value) { perr.textContent = 'Pick the date it was received.'; return; }
    $('#psave').disabled = true;
    api('bookings/' + pB.id + '/payments', { body: { amount: f.amount.value, paid_on: f.paid_on.value, method: f.method.value, doc_id: f.doc_id.value, note: f.note.value } })
      .then(function () { pdlg.close(); openSecs['m' + pB.id] = true; afterChange(pB.id); })
      .catch(function (err) { perr.textContent = err.status === 401 ? 'You were logged out. Please log in again.' : 'Couldn’t save. Check the amount and date and try again.'; })
      .finally(function () { $('#psave').disabled = false; });
  });

  // ---------- delivery item form ----------
  var vdlg = $('#vdlg'), vform = $('#vform'), verr = $('#verr'), vB = null, vV = null;
  function openDelivForm(B, V) {
    vB = B; vV = V; vform.reset(); verr.textContent = '';
    $('#vdlg-title').textContent = V ? 'Edit delivery item' : 'Add delivery item'; $('#vdlg-for').textContent = 'For ' + B.name;
    var f = vform.elements;
    if (V) ['name', 'due_date', 'owner', 'link', 'notes'].forEach(function (k) { f[k].value = V[k] || ''; });
    vdlg.showModal();
  }
  $('#vcancel').addEventListener('click', function () { vdlg.close(); });
  vform.addEventListener('submit', function (e) {
    e.preventDefault(); verr.textContent = '';
    var f = vform.elements, body = {};
    ['name', 'due_date', 'owner', 'link', 'notes'].forEach(function (k) { body[k] = f[k].value.trim(); });
    if (body.name.length < 2) { verr.textContent = 'Name the item, e.g. Edited photos.'; return; }
    if (body.link && !/^https:\/\//i.test(body.link)) { verr.textContent = 'The link should start with https://'; return; }
    $('#vsave').disabled = true;
    api(vV ? 'deliverables/' + vV.id : 'bookings/' + vB.id + '/deliverables', { body: body })
      .then(function () { vdlg.close(); openSecs['d' + vB.id] = true; afterChange(vB.id); loadLateBadge(); })
      .catch(function (err) { verr.textContent = err.status === 401 ? 'You were logged out. Please log in again.' : 'Couldn’t save. Try again.'; })
      .finally(function () { $('#vsave').disabled = false; });
  });

  // ---------- Money view ----------
  var ms = { tab: 'due' }, mlist = $('#mlist'), mmsg = $('#mmsg');
  function mTabs(c) {
    var t = $('#mtabs'); t.textContent = '';
    [['due', 'Balance due', c.due], ['payments', 'Payments', null], ['quotes', 'Quotes', null], ['invoices', 'Invoices', null]].forEach(function (x) {
      var b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(ms.tab === x[0]) }, [x[1], x[2] != null ? el('b', { text: String(x[2]) }) : null]);
      b.addEventListener('click', function () { ms.tab = x[0]; loadMoney(); });
      t.appendChild(b);
    });
  }
  function loadMoney() {
    mlist.textContent = ''; mmsg.textContent = 'Loading…';
    var fail = function (e) { if (e.status === 401) showLogin(); else mmsg.textContent = 'Couldn’t load. Check your connection and reload.'; };
    api('money').then(function (d) {
      var tiles = $('#mtiles'); tiles.textContent = '';
      tiles.appendChild(el('div', { cls: 'tile' }, [el('span', { text: 'Still to collect' }), el('b', { text: rupees(d.outstanding) })]));
      tiles.appendChild(el('div', { cls: 'tile' }, [el('span', { text: 'Received in ' + new Date(d.today + 'T00:00:00').toLocaleDateString('en-IN', { month: 'long' }) }), el('b', { text: rupees(d.received_this_month) })]));
      mTabs({ due: d.due.length });
      if (ms.tab === 'due') {
        mmsg.textContent = d.due.length ? '' : 'Nothing outstanding. Every booking with an amount is paid up.';
        d.due.forEach(function (b) {
          var li = el('li', { cls: 'mrow' }, [
            el('span', { cls: 'r-main' }, [el('button', { cls: 'link-btn strong', type: 'button', text: b.name }), ' · ' + (b.kind || '') + (b.first_date ? ' · ' + fmtDate(b.first_date) : '')]),
            el('span', { cls: 'mnums' }, [el('span', { text: rupees(b.paid) + ' of ' + rupees(b.total) }), el('b', { cls: 'owed', text: rupees(b.balance) + ' due' })])]);
          li.querySelector('button').addEventListener('click', function () { openSecs['m' + b.id] = true; goToBooking(b.id); });
          if (b.phone) li.appendChild(el('a', { cls: 'btn sm wa', href: 'https://wa.me/' + digits(b.phone) + '?text=' + encodeURIComponent('Hi ' + firstName(b.name) + ', this is DLens Photography. A gentle reminder that ' + rupees(b.balance) + ' is pending for your booking. '), target: '_blank', rel: 'noopener', text: 'Remind' }));
          mlist.appendChild(li);
        });
      } else if (ms.tab === 'payments') {
        mmsg.textContent = d.payments.length ? '' : 'No payments recorded yet. Record them from a booking’s Money section.';
        d.payments.forEach(function (p) {
          var li = el('li', { cls: 'mrow' }, [el('span', { cls: 'r-main' }, [el('b', { text: rupees(p.amount) }), ' · ' + fmtDate(p.paid_on) + ' · ' + (METHOD[p.method] || p.method) + ' · ', el('button', { cls: 'link-btn', type: 'button', text: p.booking_name }), p.note ? ' · ' + p.note : '', p.created_by ? el('span', { cls: 'by', text: ' · added by ' + p.created_by }) : null])]);
          li.querySelector('button').addEventListener('click', function () { openSecs['m' + p.booking_id] = true; goToBooking(p.booking_id); });
          mlist.appendChild(li);
        });
      }
    }).then(function () {
      if (ms.tab !== 'quotes' && ms.tab !== 'invoices') return;
      return api('docs?kind=' + (ms.tab === 'quotes' ? 'quote' : 'invoice')).then(function (r) {
        mmsg.textContent = r.docs.length ? '' : ms.tab === 'quotes' ? 'No quotes yet. Use “+ Quote” here or on a lead.' : 'No invoices yet. Use “+ Invoice” here or on a booking.';
        r.docs.forEach(function (D) { mlist.appendChild(docRow(D, null)); });
      });
    }).catch(fail);
  }
  $('#mquote-btn').addEventListener('click', function () { openDocForm(null, 'quote', {}); });
  $('#minv-btn').addEventListener('click', function () { openDocForm(null, 'invoice', {}); });

  // ---------- Delivery view ----------
  var dv = { view: 'open' }, dlist = $('#dlist'), dmsg = $('#dmsg');
  function loadLateBadge() { api('delivery?view=overdue').then(function (d) { var b = $('#dlate'); b.hidden = !d.counts.overdue; b.textContent = String(d.counts.overdue); }).catch(function () {}); }
  function loadDelivery() {
    return api('delivery?view=' + dv.view).then(function (d) {
      bs.today = d.today || bs.today;
      var t = $('#dtabs'); t.textContent = '';
      [['open', 'To deliver'], ['overdue', 'Overdue'], ['done', 'Delivered']].forEach(function (x) {
        var b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(dv.view === x[0]) }, [x[1], el('b', { text: String(d.counts[x[0]] || 0) })]);
        b.addEventListener('click', function () { dv.view = x[0]; loadDelivery(); });
        t.appendChild(b);
      });
      var bd = $('#dlate'); bd.hidden = !d.counts.overdue; bd.textContent = String(d.counts.overdue);
      dlist.textContent = '';
      dmsg.textContent = d.items.length ? '' : dv.view === 'overdue' ? 'Nothing overdue.' : dv.view === 'done' ? 'Nothing delivered yet.' : 'Nothing waiting. Add delivery items from a booking card.';
      d.items.forEach(function (V) { dlist.appendChild(dRow(V, null)); });
    }).catch(function (e) { if (e.status === 401) showLogin(); else dmsg.textContent = 'Couldn’t load. Check your connection and reload.'; });
  }

  // ---------- Settings view ----------
  var sform = $('#sform');
  function loadSettings() {
    api('settings').then(function (d) { for (var k in d.settings) if (sform.elements[k]) sform.elements[k].value = d.settings[k] || ''; })
      .catch(function (e) { if (e.status === 401) showLogin(); });
  }
  sform.addEventListener('submit', function (e) {
    e.preventDefault(); $('#serr').textContent = ''; $('#ssaved').textContent = '';
    var b = {}; new FormData(sform).forEach(function (v, k) { b[k] = v; });
    $('#ssave').disabled = true;
    api('settings', { body: b }).then(function () { $('#ssaved').textContent = 'Saved'; })
      .catch(function () { $('#serr').textContent = 'Couldn’t save. Try again.'; })
      .finally(function () { $('#ssave').disabled = false; });
  });


  // ---------- client galleries on a booking card ----------
  function galLink(G) { return location.origin + '/g/' + G.token; }
  function gallerySection(B) {
    var gs = B.galleries || [];
    var ul = el('ul', { cls: 'rows' });
    gs.forEach(function (G) {
      var st = G.status === 'submitted' ? el('span', { cls: 'pill p-accepted', text: 'Picks sent' }) : el('span', { cls: 'pill p-sent', text: 'Open' });
      var info = el('span', { cls: 'r-main' }, [el('b', { text: G.title }), ' · ' + G.photo_count + ' photos · ' + G.pick_count + (G.pick_limit ? ' of ' + G.pick_limit : '') + ' picked · ', st]);
      var acts = [el('a', { cls: 'link-btn', href: galLink(G), target: '_blank', rel: 'noopener', text: 'Open' })];
      if (B.phone) acts.push(el('a', { cls: 'btn sm wa', href: 'https://wa.me/' + digits(B.phone) + '?text=' + encodeURIComponent('Hi ' + firstName(B.name) + ', your photos are ready to view! Tap the heart on the ones you want in your album: ' + galLink(G)), target: '_blank', rel: 'noopener', text: 'WhatsApp' }));
      var picks = el('button', { cls: 'link-btn', type: 'button', text: 'See picks' });
      picks.addEventListener('click', function () { openPicks(G); });
      acts.push(picks);
      if (G.status === 'submitted') {
        var re = el('button', { cls: 'link-btn', type: 'button', text: 'Reopen' });
        re.title = 'Let the couple change their picks again';
        re.addEventListener('click', function () { re.disabled = true; api('galleries/' + G.id, { body: { status: 'open' } }).then(function () { afterChange(B.id); }); });
        acts.push(re);
      }
      var more = el('button', { cls: 'link-btn', type: 'button', text: 'Edit' });
      more.addEventListener('click', function () { openGalForm(B, G); });
      var ref = el('button', { cls: 'link-btn', type: 'button', text: 'Refresh photos' });
      ref.title = 'Run this after adding or removing photos in the Drive folder';
      ref.addEventListener('click', function () {
        ref.disabled = true; ref.textContent = 'Refreshing…';
        api('galleries/' + G.id + '/refresh', { body: {} }).then(function () { afterChange(B.id); })
          .catch(function (e) { ref.disabled = false; ref.textContent = 'Refresh photos'; alertGal(e); });
      });
      var del = el('button', { cls: 'del', type: 'button', text: 'Delete' });
      twoStepDelete(del, 'Delete', 'Tap again', function () { api('galleries/' + G.id + '/delete', { body: {} }).then(function () { afterChange(B.id); }); });
      acts.push(more, ref, del);
      ul.appendChild(el('li', { cls: 'doc-row' }, [info, el('span', { cls: 'r-act' }, acts)]));
    });
    if (!gs.length) ul.appendChild(el('li', { cls: 'ev-empty', text: 'No gallery yet.' }));
    var add = el('button', { cls: 'btn sm', type: 'button', text: '+ Gallery' });
    add.addEventListener('click', function () { openGalForm(B, null); });
    var sent = gs.filter(function (g) { return g.status === 'submitted'; }).length;
    var sum = gs.length ? (sent ? 'Picks sent' : gs.reduce(function (n, g) { return n + g.pick_count; }, 0) + ' picked so far') : '';
    return section('g' + B.id, 'Gallery', sum, [ul, el('div', { cls: 'l-actions' }, [add])]);
  }
  var GERR = {
    'no-key': 'The Google API key isn’t set up yet. Add GOOGLE_API_KEY in Cloudflare, then upload any update so it takes effect.',
    'bad-key': 'Google turned down the API key. Check the Drive API is enabled for it and the key is pasted correctly in Cloudflare.',
    'folder-not-shared': 'Can’t open that folder. In Drive, set sharing to “Anyone with the link – Viewer” and try again.',
    'folder-link': 'That doesn’t look like a Drive folder link. Open the folder in Drive and copy the link from the address bar or Share.',
    'empty': 'That folder has no photos (JPG, PNG or similar) in it or its sub-folders.',
    'limit': 'The pick limit should be a number, e.g. 300.',
    'drive': 'Google Drive didn’t answer. Try again in a minute.'
  };
  function galErr(e) { return (e && e.data && GERR[e.data.error]) || (e && e.status === 401 ? 'You were logged out. Please log in again.' : 'Couldn’t save. Try again.'); }
  function alertGal(e) { var m = galErr(e); var t = $('#toast-crm'); if (!t) { t = el('div', { cls: 'crm-toast', id: 'toast-crm', role: 'status' }); document.body.appendChild(t); } t.textContent = m; t.hidden = false; setTimeout(function () { t.hidden = true; }, 6000); }

  var gdlg = $('#gdlg'), gform = $('#gform'), gerr = $('#gerr'), gB = null, gG = null;
  function openGalForm(B, G) {
    gB = B; gG = G; gform.reset(); gerr.textContent = '';
    $('#gdlg-title').textContent = G ? 'Edit gallery' : 'New client gallery';
    $('#gdlg-for').textContent = 'For ' + B.name;
    $('#gfolder-label').hidden = !!G; $('#gfolder-hint').hidden = !!G;
    gform.elements.folder_url.required = !G;
    $('#gsave').textContent = G ? 'Save' : 'Create gallery';
    if (G) { gform.elements.title.value = G.title; gform.elements.pick_limit.value = G.pick_limit || ''; gform.elements.allow_download.checked = !!G.allow_download; }
    gdlg.showModal();
  }
  $('#gcancel').addEventListener('click', function () { gdlg.close(); });
  gform.addEventListener('submit', function (e) {
    e.preventDefault(); gerr.textContent = '';
    var f = gform.elements, body = { title: f.title.value.trim(), pick_limit: f.pick_limit.value.trim(), allow_download: f.allow_download.checked };
    if (body.pick_limit && !/^\d{1,4}$/.test(body.pick_limit)) { gerr.textContent = GERR.limit; return; }
    if (!gG) { body.folder_url = f.folder_url.value.trim(); if (!body.folder_url) { gerr.textContent = 'Paste the Drive folder link.'; return; } }
    $('#gsave').disabled = true; $('#gsave').textContent = gG ? 'Saving…' : 'Reading the folder…';
    api(gG ? 'galleries/' + gG.id : 'bookings/' + gB.id + '/galleries', { body: body })
      .then(function () { gdlg.close(); openSecs['g' + gB.id] = true; afterChange(gB.id); })
      .catch(function (err) { gerr.textContent = galErr(err); })
      .finally(function () { $('#gsave').disabled = false; $('#gsave').textContent = gG ? 'Save' : 'Create gallery'; });
  });

  var kdlg = $('#kdlg');
  function openPicks(G) {
    $('#kdlg-title').textContent = G.title + ': picks';
    $('#kdlg-sub').textContent = 'Loading…'; $('#knames').value = ''; $('#kgrid').textContent = '';
    kdlg.showModal();
    api('galleries/' + G.id).then(function (d) {
      var g = d.gallery;
      $('#kdlg-sub').textContent = d.picks.length + ' photos picked' + (g.status === 'submitted' && g.submitted_at ? ', sent ' + new Date(g.submitted_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ', not sent yet') + '. Tap a photo to see it larger.';
      $('#knames').value = d.picks.map(function (p) { return p.section ? p.section + '/' + p.name : p.name; }).join('\n');
      var grid = $('#kgrid');
      d.picks.forEach(function (p) {
        var src = '/gapi/' + g.token + '/img/' + encodeURIComponent(p.file_id);
        var im = el('img', { src: src + '?w=480', alt: p.name, loading: 'lazy' });
        grid.appendChild(el('a', { cls: 'kpic', href: src + '?w=1600', target: '_blank', rel: 'noopener', title: 'Open larger' }, [im, el('span', { text: (p.section ? p.section + ' / ' : '') + p.name })]));
      });
      if (!d.picks.length) grid.appendChild(el('p', { cls: 'hint', text: 'Nothing picked yet.' }));
    }).catch(function () { $('#kdlg-sub').textContent = 'Couldn’t load the picks. Try again.'; });
  }
  $('#kclose').addEventListener('click', function () { kdlg.close(); });
  $('#kcopy').addEventListener('click', function () {
    var t = $('#knames'); t.select();
    (navigator.clipboard ? navigator.clipboard.writeText(t.value) : Promise.reject()).then(function () { $('#kcopy').textContent = 'Copied'; }, function () { document.execCommand('copy'); $('#kcopy').textContent = 'Copied'; });
    setTimeout(function () { $('#kcopy').textContent = 'Copy file names'; }, 2000);
  });

  api('me').then(function (d) { $('#me').textContent = d.user; load(); loadLateBadge(); }).catch(function (e) { if (e.status === 401) showLogin(); else { showApp(); showError(e); } });
})();
