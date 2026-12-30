/* Task board page code. This is the same code as in the Apps Script page (index.html).
   connect.js runs first and makes google.script.run work over the secret-key web link. */
/* =====================================================================
   Task board (page side). Talks to app.gs through google.script.run.
   ===================================================================== */

// ---- State ----------------------------------------------------------
var S = {
  tasks: {},            // id -> task row (all text fields, as in the Tasks tab)
  arrivals: [],
  settings: {},
  today: '',
  lastRun: '',
  view: 'day',          // day | week | lists | weekend | categories | settings
  date: '',             // the day being looked at
  list: 'main',         // list shown in the Lists view
  showDone: false,
  trayOpen: false,
  sel: {},              // selected task ids (Ctrl/Cmd-click)
  undo: [],             // stack of [{id, before}] (before = copy, or null if created)
  dirty: {},            // id -> true (to save)
  deleted: {},          // id -> true (to delete)
  base: {},             // id -> the task as the sheet last had it (JSON), to send only what changed (rev3e)
  inflight: {},         // ids being saved right now
  health: null,         // when the background jobs last ran (rev3e)
  saving: false,
  loadedAt: 0,
  waitKey: null,        // shortcut being changed in Settings
  // Revision 2
  focus: null,          // task picked with the keyboard (j/k)
  flash: null,          // task that was just ticked (gentle done effect)
  linger: {},           // just-done tasks that stay in place for a moment
  openDet: {},          // tasks with their details opened
  doneOpen: true,       // "Done today" list opened (open by default)
  anchor: null,         // last task clicked for selection, so Shift+click can select a range
  plan: false,          // plan mode in the Lists view
  planMon: '',          // Monday of the week shown in plan mode
  archive: null,        // Done archive rows (loaded when needed)
  autoDay: {},          // tasks that got today's day only because they were ticked off (patch 16)
  archiveLoading: false,
  triage: null,         // morning review card: {ids, i}
  dayReloadFor: '',     // local date we last reloaded for (new-day check)
  suppressClick: 0,     // time of a long-press, so the click after it is ignored
  selMode: false, selPushed: false   // phone select mode (long-press a task) and whether it added a back-swipe step
};
// Default keyboard shortcuts (the Settings tab can change each one).
var DEF_SC = { newTask: 'n', today: 't', prev: 'ArrowLeft', next: 'ArrowRight', week: 'w', lists: 'l', weekend: 'e', categories: 'c', search: '/', print: 'p',
  stats: 'g', navDown: 'j', navUp: 'k', tick: 'x', start: 's', must: 'm', defer: 'd', edit: 'r', details: 'o', menu: 'Enter' };
function shortcuts() { return Object.assign({}, DEF_SC, json(S.settings.shortcuts, {})); }
// Small line icons for the hover buttons.
var ICON = {
  gear: '<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4.9a7.5 7.5 0 0 0-2.6-1.5L14 2.4h-4l-.4 2.5A7.5 7.5 0 0 0 7 6.4l-2.4-.9-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-.9a7.5 7.5 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 2.6-1.5l2.4.9 2-3.4-2-1.6Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  next: '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cal: '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'
};
var SORTS = { own: 'own order', deadline: 'deadline', day: 'day', created: 'date added', az: 'A–Z' };
var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var LISTS = { main: 'Main to-do list', weekend: 'Weekend list', ideas: 'Ideas' };

// ---- Small helpers --------------------------------------------------
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function pd(s) { var p = s.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
function fd(d) { return d.toISOString().slice(0, 10); }
function addDays(s, n) { var d = pd(s); d.setUTCDate(d.getUTCDate() + n); return fd(d); }
function dow(s) { return pd(s).getUTCDay(); }
function mondayOf(s) { return addDays(s, -((dow(s) + 6) % 7)); }
// Both tolerate text that isn't a date (rev3e): they show it as it is instead of stopping the page.
function longDate(s) { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return String(s || ''); var d = pd(s); return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; }
function shortDate(s) { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return String(s || ''); var d = pd(s); return DAYS[d.getUTCDay()].slice(0, 3) + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()].slice(0, 3); }
// ---- Dates typed in Norwegian order (dd.mm.yyyy) --------------------------------------
// ISO (2026-11-15) → 15.11.2026
function noDate(iso) { return /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : ''; }
// What you typed → ISO. Takes 15.11.2026, 15.11.26, 15.11 (this year), 15/11/2026, 15-11-2026, 151126.
// Empty → '', not a real date → null.
function parseNo(s) {
  s = String(s || '').trim(); if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var m = s.match(/^(\d{1,2})[.\/\- ](\d{1,2})(?:[.\/\- ](\d{2}|\d{4}))?\.?$/) || s.match(/^(\d{2})(\d{2})(\d{2}|\d{4})?$/);
  if (!m) return null;
  var d = +m[1], mo = +m[2], y = m[3] ? +m[3] : +S.today.slice(0, 4); if (y < 100) y += 2000;
  var dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  var iso = dt.toISOString().slice(0, 10);
  // No year: the next time that date comes (rev3e), the same as in quick add. "05.01" in December = next January.
  if (!m[3] && iso < S.today) { var n = parseNo(d + '.' + mo + '.' + (y + 1)); if (n) return n; }
  return iso;
}
// A date field: a text box shown as dd.mm.yyyy (a click opens the small calendar).
function dIn(attrs, iso, ph) { return '<input type="text" class="dfield" inputmode="numeric" autocomplete="off" placeholder="' + (ph || 'dd.mm.yyyy') + '" value="' + esc(noDate(iso)) + '" ' + attrs + '>'; }
// Reads one date field: '' when empty, ISO when valid, null (red edge + a message) when not.
function readD(el) {
  if (typeof el === 'string') el = $(el); if (!el) return '';
  var r = parseNo(el.value);
  if (r === null) { el.classList.add('bad'); el.focus(); toast('Write the date as dd.mm.yyyy, e.g. 24.12.2026'); }
  else el.classList.remove('bad');
  return r;
}
// True (and the first wrong field marked) when a date field inside box isn't a real date.
function badDates(box) { var bad = false; (box ? box.querySelectorAll('.dfield') : []).forEach(function (f) { if (!bad && readD(f) === null) bad = true; }); return bad; }
// OK button or Enter in a date field that does something straight away (calendar button, review card, selection bar).
function dateOk(df) {
  var iso = readD(df); if (iso === null) return; if (iso === '') { df.focus(); return; }
  closeCal();
  var k = df.dataset.ok;
  if (k === 'dp') { var mm = $('menu'); if (mm) applyDate(mm.dataset.id, mm.dataset.f, iso); }
  else if (k === 'bulk') { moveTo(Object.keys(S.sel), iso); if (S.selMode) endSelMode(); else { S.sel = {}; render(); } }
  else if (k === 'tg') triageAct('date', iso, df.dataset.tgdate);
}

// ---- The small calendar (under a date field, or under the week/day heading to jump) ----
// onPick gets the ISO date; mode 'nav' also makes the week numbers clickable.
function openCal(anchor, iso, onPick, mode) {
  closeCal();
  var c = document.createElement('div'); c.className = 'calpop'; c.id = 'calpop';
  c._pick = onPick; c._mode = mode || ''; c._sel = iso || ''; c._ym = (iso || S.today).slice(0, 7);
  document.body.appendChild(c); drawCal(c);
  var r = anchor.getBoundingClientRect();
  c.style.top = fitTop(c, r) + 'px';
  c.style.left = Math.max(8, Math.min(window.scrollX + r.left, document.documentElement.clientWidth - 262)) + 'px';
}
function closeCal() { var c = $('calpop'); if (c) c.remove(); }
function drawCal(c) {
  var y = +c._ym.slice(0, 4), mo = +c._ym.slice(5, 7), start = mondayOf(c._ym + '-01');
  var h = '<div class="ch"><button class="iconbtn" data-cal="-1" aria-label="Previous month">‹</button><b>' + MONTHS[mo - 1] + ' ' + y + '</b><button class="iconbtn" data-cal="1" aria-label="Next month">›</button></div>' +
    '<table><tr><th>Wk</th>' + ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(function (d) { return '<th>' + d + '</th>'; }).join('') + '</tr>';
  // One row per week until the month ends
  for (var w = 0; w < 6; w++) {
    var mon = addDays(start, w * 7); if (w > 0 && mon.slice(0, 7) > c._ym) break;
    h += '<tr><td class="wn">' + (c._mode === 'nav' ? '<button data-calday="' + mon + '" title="Go to week ' + isoWeek(mon) + '">' + isoWeek(mon) + '</button>' : '<span>' + isoWeek(mon) + '</span>') + '</td>';
    for (var i = 0; i < 7; i++) {
      var d = addDays(mon, i), cls = (d.slice(0, 7) !== c._ym ? 'out ' : '') + (d === S.today ? 'today ' : '') + (d === c._sel ? 'on' : '');
      h += '<td class="' + cls + '"><button data-calday="' + d + '" aria-label="' + esc(longDate(d)) + '">' + (+d.slice(8)) + '</button></td>';
    }
    h += '</tr>';
  }
  c.innerHTML = h + '</table><div class="row"><button class="btn" data-calday="' + S.today + '">Today</button></div>';
}
function isoWeek(s) { var d = pd(s); var n = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - n + 3); var f = new Date(Date.UTC(d.getUTCFullYear(), 0, 4)); return 1 + Math.round(((d - f) / 864e5 - 3 + ((f.getUTCDay() + 6) % 7)) / 7); }
function nowIso() { var d = new Date(); var p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); }
// A random id (rev3e), so two tasks made in the same moment can't get the same id.
function newId() {
  var c = window.crypto || window.msCrypto;
  if (c && c.randomUUID) return 't' + c.randomUUID().replace(/-/g, '').slice(0, 12);
  var b = new Uint8Array(6); c.getRandomValues(b);
  return 't' + Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
}
function json(s, fb) { try { return JSON.parse(s); } catch (e) { return fb; } }
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
function tagsOf(t) { return String(t.tags || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
// Tags kept in the data (for Claude) but not shown in the app: work/personal type, and "if time" (shown as grey text instead).
var HIDDEN_TAGS = ['work', 'personal', 'if time'];
function shownTags(t) { return tagsOf(t).filter(function (x) { return HIDDEN_TAGS.indexOf(x.toLowerCase()) === -1; }); }
function isIfTime(t) { return hasTag(t, 'if time'); }
// Guidance texts (small "how to" lines) are off unless switched on in Settings.
function guide() { return S.settings.guidance === 'on'; }
// The category a task sits in (its nearest category or label, above any parent tasks).
function nearestCat(t) { var p = t && S.tasks[t.parent], g = 0; while (p && p.kind === 'task' && g++ < 10) p = S.tasks[p.parent]; return p && p.kind !== 'task' ? p.id : ''; }
// Remembers the last category you used (added, ticked, started or moved a task in); quick add uses it when you give no #category.
function noteCat(id) { var c = nearestCat(S.tasks[id]); if (c) store('lastcat', c); }
function hasTag(t, tag) { return tagsOf(t).some(function (x) { return x.toLowerCase() === tag; }); }
function all() { return Object.keys(S.tasks).map(function (k) { return S.tasks[k]; }); }
// isTask: a task that is shown on the board. Hidden tasks (patch 25) are left out until their show date;
// isTaskAll also counts them (used where a change must reach hidden tasks too).
function isTaskAll(t) { return t.kind === 'task'; }
function isTask(t) { return t.kind === 'task' && !hid(t); }
// When a hidden task shows up: its "Show from" date, otherwise 1 week before its day, otherwise 2 weeks before its deadline ('' = only by hand).
function showFrom(t) { return t.show_from || (t.day ? addDays(t.day, -7) : (t.deadline ? addDays(t.deadline, -14) : '')); }
// Hidden right now: marked hidden and its show date hasn't come yet (a subtask of a hidden task is hidden too).
function hid(t) {
  var g = 0;
  while (t && g++ < 20) {
    if (t.hidden === 'yes' && t.state !== 'done') { var sf = showFrom(t); if (!sf || sf > S.today) return true; }
    t = S.tasks[t.parent]; if (!t || t.kind !== 'task') return false;
  }
  return false;
}
function hidLabel(t) { var sf = showFrom(t); return sf ? 'hidden until ' + shortDate(sf) : 'hidden'; }
// This weekend / Next weekend (patch 25): on Saturday or Sunday, "this weekend" is the one you're in.
function weekendDay(next) {
  var w = dow(S.today), d = w === 6 || w === 0 ? S.today : addDays(S.today, 6 - w);
  if (!next) return d;
  return w === 0 ? addDays(S.today, 6) : addDays(w === 6 ? S.today : d, 7);
}
// A fixed time, shown with an en dash when it has an end ("13:00-14:00" -> "13:00–14:00").
function timeText(s) { return esc(String(s || '').replace('-', '–')); }

// Links in task text and details become clickable (shown as the site name).
// The link is found in the plain text first and escaped afterwards (rev3e), so a link in quotes works.
function linkify(text) {
  var re = /https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]]/g, out = '', last = 0, m;
  text = String(text == null ? '' : text);
  while ((m = re.exec(text))) {
    var u = m[0], host = u.replace(/^https?:\/\//, '').split(/[\/?#]/)[0].replace(/^www\./, '');
    out += esc(text.slice(last, m.index)) + '<a class="lnk" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer" title="' + esc(u) + '">' + esc(host) + ' ↗</a>';
    last = m.index + u.length;
  }
  return out + esc(text.slice(last));
}
// Category colour (1–6 from the tag palette): its own, else its top category's, else picked from its id.
function catColor(cat) {
  if (!cat) return 0;
  var c = Number(cat.color); if (c >= 1 && c <= 6) return c;
  var top = topCat(cat); if (top && top !== cat) return catColor(top);
  return 1 + (hash(cat.id) % 6);
}
function colorOf(t) { var c = t.kind === 'category' ? t : topCat(t); return c ? catColor(c) : 0; }
function ccStyle(n) { return n ? ' style="--cc:var(--t' + n + 't)"' : ''; }
// Children of a category, with its tasks sorted the way the category says (others keep their place).
function sortedKids(list, parent) {
  var items = kids(list, parent), p = S.tasks[parent];
  if (!p || p.kind !== 'category' || !p.sort || p.sort === 'own') return items;
  var isT = function (t) { return t.kind === 'task' || t.kind === 'event'; };
  var key = {
    deadline: function (t) { return t.deadline || '9999'; }, day: function (t) { return t.day || '9999'; },
    created: function (t) { return t.created || ''; }, az: function (t) { return String(t.text).toLowerCase(); }
  }[p.sort];
  if (!key) return items;
  var tasks = items.filter(isT).sort(function (a, b) { var x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : Number(a.pos) - Number(b.pos); });
  var i = 0;
  return items.map(function (t) { return isT(t) ? tasks[i++] : t; });
}
// Done-ring for a block heading.
function ring(done, total) {
  var f = total ? done / total : 0;
  // All done: a filled green circle with a check, and "3/3 · All done" in green
  if (total && done === total) return '<svg class="ring" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7.25" fill="var(--done)"/>' +
    '<path d="M4.8 8.3l2.1 2.1 4.3-4.6" fill="none" stroke="var(--bg)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
    '<span class="ringtxt alldone">' + done + '/' + total + ' · All done</span>';
  return '<svg class="ring" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="var(--line)" stroke-width="2.5"/>' +
    '<circle cx="8" cy="8" r="6" fill="none" stroke="var(--done)" stroke-width="2.5" stroke-dasharray="' + (37.7 * f).toFixed(1) + ' 37.7" transform="rotate(-90 8 8)"/></svg>' +
    '<span class="ringtxt">' + done + '/' + total + '</span>';
}
// Look settings (mode, accent, must-do colour, density, texture) on the page.
function applyLook() {
  var de = document.documentElement, st = S.settings;
  de.dataset.mode = st.theme === 'light' ? 'light' : 'dark';
  de.dataset.accent = st.accent || 'orange';
  de.dataset.must = st.must_color || 'orange';
  de.dataset.density = st.density || 'normal';
  de.dataset.texture = st.texture || 'none';
}

// ---- Tree helpers (categories, headers, tasks) ------------------------
function kids(list, parent) {
  return all().filter(function (t) { return t.list === list && (t.parent || '') === (parent || ''); })
    .sort(function (a, b) { return Number(a.pos) - Number(b.pos); });
}
function topCat(t) {
  var p = S.tasks[t.parent], top = null, g = 0;
  while (p && g++ < 20) { if (p.kind === 'category') top = p; p = S.tasks[p.parent]; }
  return top;
}
function pathText(t) {
  var names = [], p = S.tasks[t.parent], g = 0;
  while (p && g++ < 20) { if (p.kind !== 'task') names.unshift(p.text); p = S.tasks[p.parent]; }
  return names.join(' › ');
}
// True when a is b, or sits somewhere inside b (rev3e, to refuse drops that would make a loop).
function within(a, b) { var g = 0; while (a && g++ < 50) { if (a === b) return true; a = S.tasks[a] ? S.tasks[a].parent : ''; } return false; }
function descendants(id) {
  var out = [];
  all().forEach(function (t) { if (t.parent === id) { out.push(t.id); out = out.concat(descendants(t.id)); } });
  return out;
}
function orderIndex() {
  var idx = {}, n = 0;
  Object.keys(LISTS).forEach(function (l) {
    (function walk(parent) { kids(l, parent).forEach(function (t) { idx[t.id] = n++; walk(t.id); }); })('');
  });
  return idx;
}
function categories(list) {
  var out = [];
  (function walk(parent, depth) {
    kids(list, parent).forEach(function (t) { if (t.kind === 'category') { out.push({ t: t, depth: depth }); walk(t.id, depth + 1); } });
  })('', 0);
  return out;
}

// ---- Loading and saving ------------------------------------------------
// Since rev3e (30 Dec 2026):
// - S.base holds each task as the sheet last had it. A save sends only what this device changed
//   since then, and the server merges it, so a newer change from another device isn't overwritten.
// - Changes not saved yet are also kept in this browser (tb_pending) until the server confirms them,
//   so closing the page, a reload or a lost connection doesn't lose them.
// - A copy of the board is kept in this browser (tb_cache, unless switched off in Settings), so the
//   board opens and works without a connection. Changes made offline are saved when you're back online.
var PEND_K = 'tb_pending', CACHE_K = 'tb_cache', OFF_K = 'tb_offline';
function offlineOn() { return store(OFF_K) !== 'off'; }
function savePending() {
  var rows = {}, base = {}, del = [];
  Object.keys(Object.assign({}, S.dirty, S.inflight || {}, S.deleted)).forEach(function (id) {
    if (S.tasks[id] && !S.deleted[id]) { rows[id] = S.tasks[id]; if (S.base[id]) base[id] = S.base[id]; }
    else del.push(id);
  });
  try {
    if (!Object.keys(rows).length && !del.length) localStorage.removeItem(PEND_K);
    else localStorage.setItem(PEND_K, JSON.stringify({ rows: rows, base: base, deleted: del }));
  } catch (e) { /* private window: kept in memory only */ }
}
// Takes the server's answer (or the copy saved in this browser) into the board.
function takeData(d, keep) {
  var old = S.tasks;
  S.tasks = {};
  d.tasks.forEach(function (t) { S.tasks[t.id] = t; S.base[t.id] = JSON.stringify(t); });
  // Tasks changed since the load started (or not saved yet) keep this device's version.
  Object.keys(keep || {}).forEach(function (id) { if (old[id]) S.tasks[id] = old[id]; else delete S.tasks[id]; });
  var prevToday = S.today;
  S.arrivals = d.arrivals || []; S.settings = d.settings || {}; S.today = d.today; S.lastRun = d.lastRun; S.health = d.health || null;
  if (!S.date) S.date = d.today;
  // New day while the board stayed open: move from yesterday to today.
  if (prevToday && prevToday !== S.today && S.date === prevToday) S.date = S.today;
}
// Changes left in this browser from last time (the page was closed or offline before they were saved).
function takePending() {
  if (S.pendingTaken) return;
  S.pendingTaken = true;
  var p = json(store(PEND_K), null); if (!p) return;
  Object.keys(p.rows || {}).forEach(function (id) { S.tasks[id] = p.rows[id]; if (p.base && p.base[id]) S.base[id] = p.base[id]; else delete S.base[id]; S.dirty[id] = true; });
  (p.deleted || []).forEach(function (id) { delete S.tasks[id]; delete S.dirty[id]; S.deleted[id] = true; });
  if (Object.keys(S.dirty).length || Object.keys(S.deleted).length) scheduleSave();
}
// On start: show the copy saved in this browser straight away (if there is one), then load.
function startFromCache() {
  var c = offlineOn() ? json(store(CACHE_K), null) : null;
  if (!c || !c.tasks) return;
  takeData(c, null);
  var lt = localToday(); if (lt > S.today) { S.today = lt; S.date = lt; }
  S.cacheAt = c.at; S.fromCache = true;
  takePending(); applyLook(); render();
}
function load(fresh) {
  var fn = fresh ? 'api_runUpdate' : 'api_getData';
  setSave(fresh ? 'Updating…' : 'Loading…');
  // Tasks changed while this load is on its way, or still waiting to be saved, keep this device's version.
  S.touched = Object.assign({}, S.dirty, S.deleted, S.inflight || {});
  google.script.run.withSuccessHandler(function (d) {
    var keep = Object.assign({}, S.touched || {}, S.dirty, S.deleted, S.inflight || {});
    var keepBase = {}; Object.keys(keep).forEach(function (id) { if (S.base[id]) keepBase[id] = S.base[id]; });
    S.touched = null;
    takeData(d, keep);
    Object.keys(keepBase).forEach(function (id) { S.base[id] = keepBase[id]; });
    takePending();
    S.loadedAt = Date.now(); S.offline = false; S.fromCache = false; S.loadErr = '';
    if (offlineOn()) { try { localStorage.setItem(CACHE_K, JSON.stringify({ at: Date.now(), today: d.today, lastRun: d.lastRun, tasks: d.tasks, arrivals: d.arrivals, settings: d.settings, health: d.health })); } catch (e) { /* too big or private window */ } }
    applyLook();
    setSave(Object.keys(S.dirty).length ? 'Unsaved' : '');
    render();   // render() opens the morning review card if it hasn't been shown today (maybeCard)
    if (Object.keys(S.dirty).length || Object.keys(S.deleted).length) scheduleSave();
  }).withFailureHandler(function (e) {
    S.touched = null; S.loadErr = e.message;
    if (S.today) { S.offline = true; setSave('Offline', true); render(); }
    else showLoadError(e.message);
  })[fn]();
}
// The first load failed and there is no copy on this device: say so, with a button to try again.
function showLoadError(msg) {
  var m = $('main'); setSave('Couldn\'t load', true);
  if (m) m.innerHTML = '<div class="warnline" role="alert">Couldn\'t load your tasks (' + esc(msg) + '). <button class="btn" data-act="reload">Try again</button></div>';
}
// Loads the Done archive once (for Stats and search), then runs cb.
function loadArchive(cb) {
  if (S.archive !== null) { if (cb) cb(); return; }
  if (S.archiveLoading) return;
  S.archiveLoading = true;
  google.script.run.withSuccessHandler(function (rows) {
    S.archive = rows || []; S.archiveLoading = false;
    if (S.view === 'stats') render();
    if (cb) cb();
  }).withFailureHandler(function (e) { S.archiveLoading = false; S.archive = []; setSave('Couldn\'t load the archive', true); if (S.view === 'stats') render(); }).api_getArchive();
}
var saveTimer = null;
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 700); setSave('Unsaved'); }
// The fields this device changed since the sheet's version (all fields for a new task).
function changedOf(t) {
  var b = S.base[t.id] ? json(S.base[t.id], null) : null;
  return Object.keys(t).filter(function (k) { return k !== 'updated' && (!b || String(b[k] == null ? '' : b[k]) !== String(t[k] == null ? '' : t[k])); });
}
function flush() {
  if (S.saving) { scheduleSave(); return; }
  var ids = Object.keys(S.dirty).filter(function (id) { return S.tasks[id]; }), del = Object.keys(S.deleted);
  if (!ids.length && !del.length) { S.dirty = {}; return; }
  // Offline: wait for the connection (the changes stay in this browser meanwhile).
  if (navigator.onLine === false) { setSave('Offline: saved on this device', true); return; }
  var items = ids.map(function (id) {
    var t = S.tasks[id], b = S.base[id] ? json(S.base[id], {}) : null;
    return { row: Object.assign({}, t), base: b ? b.updated || '' : '', changed: changedOf(t) };
  });
  S.dirty = {}; S.deleted = {}; S.saving = true; setSave('Saving…');
  S.inflight = {}; ids.concat(del).forEach(function (id) { S.inflight[id] = true; });
  savePending();
  google.script.run.withSuccessHandler(function (r) {
    S.saving = false; S.inflight = {}; S.offline = false;
    var redraw = false, msgs = [];
    r = r || {};
    (r.rows || []).forEach(function (row) {
      S.base[row.id] = JSON.stringify(row);
      // The sheet's version (merged with other changes) replaces this device's copy, unless it was changed again meanwhile.
      if (!S.dirty[row.id] && !S.deleted[row.id] && S.tasks[row.id]) {
        var mine = S.tasks[row.id], diff = Object.keys(row).some(function (k) { return k !== 'updated' && String(row[k]) !== String(mine[k] == null ? '' : mine[k]); });
        S.tasks[row.id] = row; if (diff) redraw = true;
      }
    });
    if (!r.rows) items.forEach(function (it) { S.base[it.row.id] = JSON.stringify(it.row); });   // an older server
    (r.gone || []).forEach(function (id) { if (!S.dirty[id]) { delete S.tasks[id]; delete S.base[id]; redraw = true; } });
    del.forEach(function (id) { if (!S.tasks[id]) delete S.base[id]; });
    if ((r.gone || []).length) msgs.push((r.gone.length === 1 ? 'A task was' : r.gone.length + ' tasks were') + ' deleted on another device, so not saved');
    if ((r.refused || []).length) msgs.push('A task can\'t be put inside itself, so it stayed where it was');
    if ((r.skipped || []).length) msgs.push(r.skipped.length + ' changed elsewhere, reload');
    savePending();
    setSave(msgs.length ? 'Saved (' + msgs.join('; ') + ')' : 'Saved', !!msgs.length);
    if (redraw) render();
    if (Object.keys(S.dirty).length || Object.keys(S.deleted).length) scheduleSave();
  }).withFailureHandler(function (e) {
    S.saving = false; S.inflight = {};
    // Put the changes back in the queue, but the newest action wins: a task deleted since stays
    // deleted, and a deletion that was undone since is sent as the task again.
    ids.forEach(function (id) { if (!S.deleted[id] && S.tasks[id]) S.dirty[id] = true; });
    del.forEach(function (id) { if (S.tasks[id]) S.dirty[id] = true; else S.deleted[id] = true; });
    savePending();
    S.offline = navigator.onLine === false || /No connection/.test(e.message);
    setSave(S.offline ? 'Offline: saved on this device' : 'Couldn\'t save, retrying', true);
    if (!S.offline) setTimeout(flush, 5000);
  }).api_save({ v: 2, items: items, deleted: del });
}
// Back online: send what was saved on this device, and load again.
window.addEventListener('online', function () { if (Object.keys(S.dirty).length || Object.keys(S.deleted).length) flush(); if (S.offline || S.fromCache) load(false); });
function setSave(txt, err) { var el = $('savestate'); if (el) { el.textContent = txt; el.className = 'savestate' + (err ? ' err' : ''); } }
// Closing the page: try to save, and ask first if something isn't saved yet (rev3e). The changes are
// also kept in this browser, so they are sent the next time the board opens here.
window.addEventListener('beforeunload', function (e) {
  savePending(); flush();
  if (Object.keys(S.dirty).length || S.saving || Object.keys(S.deleted).length) { e.preventDefault(); e.returnValue = ''; return ''; }
});
// The computer window often stays open overnight: check for a new day when the window gets focus,
// when it becomes visible again, and every 5 minutes, and reload once when the date has changed.
function localToday() { return nowIso().slice(0, 10); }
function quiet() { return !Object.keys(S.dirty).length && !S.saving; }
function newDayCheck() {
  var lt = localToday();
  if (S.today && lt !== S.today && S.dayReloadFor !== lt && quiet()) { S.dayReloadFor = lt; load(false); return true; }
  return false;
}
function onWake() {
  if (newDayCheck()) return;
  if (quiet() && Date.now() - S.loadedAt > 120000) load(false);
  CAL.wake();   // rev3e: the calendar is fetched again too
}
window.addEventListener('focus', onWake);
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') onWake(); });
setInterval(newDayCheck, 5 * 60000);

// ---- Changing tasks (every change can be undone with Ctrl+Z) -------------
function change(list) {
  // list = [[id, patch], ...]; patch null = delete (with its subtasks)
  list = followChanges(list);
  var entry = [], now = nowIso();
  list.forEach(function (pair) {
    var id = pair[0], patch = pair[1], t = S.tasks[id];
    if (patch === null) {
      [id].concat(descendants(id)).forEach(function (x) {
        if (!S.tasks[x]) return;
        if (S.touched) S.touched[x] = true;
        entry.push({ id: x, before: Object.assign({}, S.tasks[x]) });
        delete S.tasks[x]; delete S.dirty[x]; S.deleted[x] = true;
      });
      return;
    }
    entry.push({ id: id, before: t ? Object.assign({}, t) : null });
    if (S.touched) S.touched[id] = true;
    if (!t) { t = S.tasks[id] = blank(); t.id = id; t.created = now; delete S.deleted[id]; }
    Object.keys(patch).forEach(function (k) { t[k] = patch[k] == null ? '' : String(patch[k]); });
    if (patch.state === 'done' && !t.done_at) t.done_at = now;
    if (patch.state && patch.state !== 'done') t.done_at = '';
    t.updated = now; S.dirty[id] = true;
  });
  if (entry.length) { S.undo.push(entry); if (S.undo.length > 60) S.undo.shift(); }
  savePending(); scheduleSave(); render();
}
// Extra changes that go with a change (and are undone with it):
// - a task moves to another day → its unfinished subtasks that were on the same day move with it
//   (a subtask with its own, different day stays where it is);
// - a big task is ticked off or deleted → its unfinished "work on" sessions are removed.
function followChanges(list) {
  var seen = {}, extra = [];
  list.forEach(function (c) { seen[c[0]] = true; });
  var add = function (id, patch) { if (!seen[id]) { seen[id] = true; extra.push([id, patch]); } };
  list.forEach(function (c) {
    var id = c[0], patch = c[1], t = S.tasks[id];
    if (!t) return;
    var openSessions = function () { return all().filter(function (x) { return x.work_of === id && x.state !== 'done'; }); };
    if (patch === null) { openSessions().forEach(function (x) { add(x.id, null); }); return; }
    if (patch.day !== undefined && patch.backup_days === undefined && t.backup_days && patch.day !== t.day)
      patch.backup_days = patch.day ? backups(t).filter(function (b) { return b > patch.day; }).join(',') : '';
    // A task moved to another list takes its subtasks with it (rev3e), so none are left behind out of sight.
    if (patch.list !== undefined && patch.list !== t.list) descendants(id).forEach(function (d) { if (S.tasks[d]) add(d, { list: patch.list }); });
    if (patch.day !== undefined && patch.day !== t.day && t.day) {
      descendants(id).forEach(function (d) {
        var x = S.tasks[d];
        if (x && isTaskAll(x) && x.state !== 'done' && x.day === t.day) add(d, { day: patch.day, carried: '' });
      });
    }
    if (patch.state === 'done' && t.state !== 'done' && !t.work_of) openSessions().forEach(function (x) { add(x.id, null); });
    // Ticking a task ticks its open subtasks too (rev3e, Q4).
    if (patch.state === 'done' && t.state !== 'done') descendants(id).forEach(function (d) { var x = S.tasks[d]; if (x && isTaskAll(x) && x.state !== 'done') add(d, Number(x.count_of) > 0 ? { state: 'done', count: x.count_of } : { state: 'done' }); });
    // Moved to a weekday: no longer a whole-weekend task, whichever button did it (rev3e, D4).
    if (patch.day && patch.span === undefined && t.span === 'weekend' && dow(patch.day) !== 6 && dow(patch.day) !== 0) patch.span = '';
  });
  return list.concat(extra);
}
function undo() {
  var entry = S.undo.pop(); if (!entry) return;
  var now = nowIso();
  entry.slice().reverse().forEach(function (e) {
    if (S.touched) S.touched[e.id] = true;
    if (e.before) { S.tasks[e.id] = Object.assign({}, e.before, { updated: now }); S.dirty[e.id] = true; delete S.deleted[e.id]; }
    else { delete S.tasks[e.id]; delete S.dirty[e.id]; S.deleted[e.id] = true; }
  });
  savePending(); scheduleSave(); render(); toast('Undone');
}
function blank() {
  return { id: '', list: 'main', parent: '', kind: 'task', pos: String(Date.now()), text: '', day: '', time: '', span: '', deadline: '', must: '', state: 'open', count: '', count_of: '', tags: '', note: '', source: 'App', carried: '', created: '', updated: '', done_at: '', status: '', next: '', keep_days: '', details: '', sort: '', color: '', work_of: '', backup_days: '', bumped_from: '', bumped_on: '' };
}
function toast(msg) { setSave(msg); }

// Ticking: one click = done (or back to open). mode 'start' = started on/off (◐, Alt+click, long-press).
// Finishing all subtasks ticks the parent (confetti).
function cycle(id, mode) {
  var t = S.tasks[id]; if (!t) return;
  var cnt = Number(t.count_of) > 0, cur = t.state || 'open';
  var next = mode === 'start' ? (cur === 'started' ? 'open' : 'started') : (cur === 'done' ? 'open' : 'done');
  var patch = { state: next };
  if (cnt && mode !== 'start') patch = next === 'open' ? { state: 'open', count: '0' } : { state: 'done', count: t.count_of };
  // Done ahead of time (a future day): it moves to today. Done on a past day: it stays there and counts on that day.
  if (patch.state === 'done' && t.state !== 'done' && isTaskAll(t)) {
    if (t.day && t.day > S.today) { patch.day = S.today; patch.carried = ''; }
    else if (t.day && t.day < S.today) patch.done_at = t.day + 'T16:00:00';
    // No day yet (and not a subtask of a task): it goes on today, so it shows in today's Done
    else if (!t.day && !(t.parent && S.tasks[t.parent] && S.tasks[t.parent].kind === 'task')) { patch.day = S.today; patch.carried = ''; S.autoDay[id] = true; }
    if (t.backup_days) patch.backup_days = '';
  }
  // Unticked again before the page is reloaded: a task that got today only from the tick goes back to no day
  if (patch.state && patch.state !== 'done' && S.autoDay[id]) {
    if (t.day === S.today) patch.day = '';
    delete S.autoDay[id];
  }
  // Done (rev3e): the same shared rules as the review card and the selection bar (doneList below).
  if (next === 'done' && mode !== 'start' && t.state !== 'done') patch = doneList([id])[0][1];
  var cel = S.settings.celebrate || 'all';
  if (next === 'done' && cel !== 'off') {
    // Gentle effect on the task, which stays in place for a moment before moving to "Done".
    S.flash = id; S.linger[id] = true;
    setTimeout(function () {
      delete S.linger[id]; if (S.flash === id) S.flash = null;
      var a = document.activeElement;
      if (!(a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)))) render();
    }, 1300);
  }
  noteCat(id);
  var list = patch.state === 'done' && t.state !== 'done' ? doneList([id]) : [[id, patch]], burstEl = null;
  if (list.length > 1 && t.parent && list.some(function (c) { return c[0] === t.parent; })) burstEl = 'parent';
  if (patch.state === 'done' && kids(t.list, t.id).some(isTaskAll)) burstEl = 'parent';
  var row = document.querySelector('.task[data-id="' + id + '"]');
  var block = row && row.closest('.block');
  change(list);
  if (patch.state === 'done' && cel === 'all') {
    var nb = block && document.querySelector('.block[data-key="' + block.dataset.key + '"]');
    if (burstEl && nb) burst(nb);
    else if (nb && !nb.classList.contains('break') && !nb.querySelector('.task:not([data-s="done"])')) burst(nb);
  }
}
// Ticking off tasks (rev3e): one set of rules for the circle, the review card and the selection bar.
// - a task with a counter gets its counter filled;
// - done ahead of time (a future day) moves to today; done on a past day stays there and counts on that day;
//   no day yet (and not a subtask) goes on today, so it shows in today's Done;
// - its backup days are cleared;
// - the last open subtask ticks its parent too, and a "work on" session marks its big task as started.
// (Open subtasks of a ticked task are ticked too, in followChanges.) extra(id) adds fields, like a category.
function doneList(ids, extra) {
  var list = [], seen = {};
  ids.forEach(function (id) {
    var t = S.tasks[id]; if (!t) return;
    var patch = Object.assign({ state: 'done' }, extra ? extra(id) : {});
    if (Number(t.count_of) > 0) patch.count = t.count_of;
    if (isTaskAll(t) && t.state !== 'done') {
      if (patch.day === undefined && t.day && t.day > S.today) { patch.day = S.today; patch.carried = ''; }
      else if (patch.day === undefined && t.day && t.day < S.today && !patch.done_at) patch.done_at = t.day + 'T16:00:00';
      else if (patch.day === undefined && !t.day && !(t.parent && S.tasks[t.parent] && S.tasks[t.parent].kind === 'task')) { patch.day = S.today; patch.carried = ''; S.autoDay[id] = true; }
      if (t.backup_days) patch.backup_days = '';
    }
    seen[id] = true; list.push([id, patch]);
  });
  ids.forEach(function (id) {
    var t = S.tasks[id]; if (!t) return;
    var p = t.parent && S.tasks[t.parent];
    if (p && p.kind === 'task' && p.state !== 'done' && !seen[p.id] && kids(p.list, p.id).filter(isTaskAll).every(function (x) { return seen[x.id] || x.state === 'done'; })) { seen[p.id] = true; list.push([p.id, { state: 'done' }]); }
    var big = t.work_of && S.tasks[t.work_of];
    if (big && (big.state || 'open') === 'open' && !seen[big.id]) { seen[big.id] = true; list.push([big.id, { state: 'started' }]); }
  });
  return list;
}
function plusOne(id) {
  var t = S.tasks[id], n = Math.min(Number(t.count || 0) + 1, Number(t.count_of));
  change([[id, { count: n, state: n >= Number(t.count_of) ? 'done' : 'started' }]]);
}
function moveTo(ids, day, extra) {
  if (ids.length) noteCat(ids[0]);
  change(ids.map(function (id) { return [id, Object.assign({ day: day, carried: '' }, extra || {})]; }));
}
function nextWeekday(target, from) { var d = from || S.today; var n = (target - dow(d) + 7) % 7; return addDays(d, n === 0 ? 7 : n); }

// ---- Confetti -----------------------------------------------------------
function burst(el) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var cs = getComputedStyle(document.documentElement);
  var cols = ['--accent', '--started', '--done', '--t4t'].map(function (v) { return cs.getPropertyValue(v).trim(); });
  for (var i = 0; i < 28; i++) {
    var s = document.createElement('span');
    s.className = 'bit'; s.style.left = (20 + Math.random() * 60) + '%'; s.style.top = '30%';
    s.style.background = cols[i % cols.length];
    s.style.setProperty('--dx', (Math.random() * 240 - 120) + 'px');
    s.style.setProperty('--dy', (Math.random() * -130 - 20) + 'px');
    s.style.setProperty('--r', (Math.random() * 540) + 'deg');
    el.appendChild(s);
    setTimeout(function (n) { return function () { n.remove(); }; }(s), 950);
  }
}

// ---- Rendering: top bar, banner, tray, side panel, main ---------------------
function render() {
  if (!S.today) return;
  S.sessMap = null;
  renderTop(); renderBanner(); renderTray(); renderSide(); renderMain(); renderSel(); renderHint(); setTopHeight();
  maybeCard();
}
// The morning review card opens by itself the first time the Today view is shown each day
// (on this device). The day only counts as seen once the card has really opened.
function maybeCard() {
  if (S.view === 'day' && S.date === S.today && store('card:' + S.today) !== '1' && !$('triage')) openTriage();
}
function renderTop() {
  var title, sub;
  if (S.view === 'day') { title = longDate(S.date); sub = 'Week ' + isoWeek(S.date) + (S.date === S.today ? ' · Today' : ''); }
  else if (S.view === 'week') { title = 'Week ' + isoWeek(S.date); sub = shortDate(mondayOf(S.date)) + ' – ' + shortDate(addDays(mondayOf(S.date), 6)); }
  else if (S.view === 'weekend') { var sat = weekendSat(); title = 'Weekend ' + pd(sat).getUTCDate() + '–' + longDate(addDays(sat, 1)).split(' ').slice(1).join(' '); sub = 'Week ' + isoWeek(sat); }
  else if (S.view === 'lists' && S.replan) { title = 'Replan: ' + LISTS[S.list]; sub = 'Week ' + isoWeek(S.today) + ' · the rest of the week'; }
  else if (S.view === 'lists') { title = LISTS[S.list]; sub = 'Drag tasks onto a day on the right'; }
  else if (S.view === 'categories') { title = 'Categories'; sub = 'Status and what moved'; }
  else if (S.view === 'stats') { title = 'Stats'; sub = 'What you got done'; }
  else if (S.view === 'repeating') { title = 'Repeating tasks'; sub = 'From the Recurring tab of the hub sheet'; }   // rev3e
  else if (S.view === 'calendar') { title = CAL.title(); sub = 'Calendar'; }   // patch 23
  else { title = 'Settings'; sub = ''; }
  var arrows = ['day', 'week', 'weekend'].indexOf(S.view) !== -1;
  var todays = all().filter(function (t) { return isTask(t) && onDay(t, S.date); });
  var done = todays.filter(function (t) { return t.state === 'done'; }).length;
  var views = [['day', 'Today'], ['week', 'Week'], ['calendar', 'Calendar'], ['lists', 'Lists'], ['weekend', 'Weekend'], ['categories', 'Categories'], ['stats', 'Stats'], ['settings', ICON.gear]];
  var wkStart = mondayOf(S.today);
  var wkDone = all().filter(function (t) { return isTask(t) && t.state === 'done' && String(t.done_at).slice(0, 10) >= wkStart; }).length;
  $('top').classList.add('stack');   // every view: Today/Week bar on the right, tools under the heading (patch 21)
  $('top').innerHTML =
    '<div class="day">' + (arrows ? '<button class="iconbtn" data-act="prev" aria-label="Back">‹</button>' : '') +
    (arrows ? '<button class="jumpbtn" data-act="datejump" title="Go to another date or week"><small>' + esc(sub) + '</small><h1>' + esc(title) + '</h1></button>' : '<div><small>' + esc(sub) + '</small><h1>' + esc(title) + '</h1></div>') +
    (arrows ? '<button class="iconbtn" data-act="next" aria-label="Forward">›</button>' : '') + '</div>' +
    '<nav class="tabs">' + views.map(function (v) { return '<button data-act="view" data-v="' + v[0] + '" data-drop="tab" class="' + (S.view === v[0] ? 'on' : '') + '"' + (v[0] === 'settings' ? ' aria-label="Settings"' : '') + '>' + v[1] + '</button>'; }).join('') + '</nav>' +
    '<div class="tools"><button class="wk" data-act="view" data-v="stats" title="Tasks done since Monday">✓ <b>' + wkDone + '</b> this week</button>' + (S.view === 'day' ? '<div class="prog"><span>' + done + ' of ' + todays.length + ' done</span><div class="bar"><i style="width:' + (todays.length ? done / todays.length * 100 : 0) + '%"></i></div></div>' : '') +
    (S.view === 'calendar' ? CAL.tools() : '') +
    (S.view === 'day' ? '<button class="btn rpbtn" data-act="replan" title="Plan the rest of this week again">Replan week</button><button class="iconbtn" data-act="print" aria-label="Print" title="Print (A4)">⎙</button>' : '') +
    '<button class="iconbtn" data-act="reload" aria-label="Reload" title="Reload from the sheet">↻</button>' +
    '<input class="search" id="search" placeholder="Search all lists  /" autocomplete="off">' +
    (S.view === 'week' ? CAL.weekSwitch() : '') +   // Week view: Show/Hide calendar (patch 24)
    '<span class="savestate" id="savestate"></span></div>';
}
function setTopHeight() { var t = $('top'); if (t) document.documentElement.style.setProperty('--toph', t.offsetHeight + 'px'); }
window.addEventListener('resize', setTopHeight);
function renderBanner() {
  var b = $('banner'), lines = [];
  // Offline (rev3e): the board shows the copy saved on this device.
  if (S.offline || S.fromCache) {
    var at = S.cacheAt ? new Date(S.cacheAt) : null, tm = at ? ' from ' + shortDate(localDay(at)) + ' ' + ('0' + at.getHours()).slice(-2) + ':' + ('0' + at.getMinutes()).slice(-2) : '';
    lines.push(S.offline ? 'No connection: showing the copy saved on this device' + (S.fromCache ? tm : '') + '. Your changes are kept here and saved when you\'re back online. <button class="btn" data-act="reload">Try again</button>' : 'Loading… (showing the copy saved on this device' + tm + ')');
  }
  if (S.lastRun !== S.today && dow(S.today) !== 0 && !S.offline && !S.fromCache) lines.push('Today\'s morning update hasn\'t run yet (it runs between 07:00 and 08:00). <button class="btn" data-act="runupdate">Run update now</button>');
  // Warnings when a background job hasn't run (rev3e). Nothing is shown while all is well.
  var h = S.health;
  if (h && !S.offline && !S.fromCache) {
    if (h.morningError) lines.push('The morning update stopped with an error (' + esc(h.morningError) + '). <button class="btn" data-act="runupdate">Run update now</button>');
    if (h.snapDirty && h.snapAt && h.now - h.snapAt > 2 * 3600000) lines.push('Claude\'s copy of your lists hasn\'t been updated since ' + esc(shortDate(localDay(new Date(h.snapAt)))) + '. Claude may see old tasks.');
    if (h.backupAt && h.now - h.backupAt > 8 * 86400000) lines.push('The weekly backup hasn\'t run since ' + esc(shortDate(localDay(new Date(h.backupAt)))) + '.');
  }
  b.hidden = !lines.length;
  b.innerHTML = lines.map(function (l) { return '<div>' + l + '</div>'; }).join('');
}
function localDay(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function renderTray() {
  var tr = $('tray'), a = S.arrivals;
  tr.hidden = !a.length;
  if (!a.length) return;
  var shown = S.trayOpen ? a : a.slice(0, 3);
  tr.innerHTML = '<div class="tray-head"><span class="badge">' + a.length + '</span> new from your automations' +
    (a.length > 3 ? ' <button class="linkbtn" data-act="tray" style="margin-left:auto">' + (S.trayOpen ? 'Show fewer ▴' : 'Show all ▾') + '</button>' : '') + '</div>' +
    shown.map(function (x) {
      return '<div class="arr"><span>' + esc(x.text) + '</span><span class="src">' + esc(x.source) + ' · ' + esc(x.date ? shortDate(x.date) : '') + '</span>' +
        '<span class="btns"><button class="btn pri" data-act="arrtask" data-id="' + esc(x.id) + '">Make task</button><button class="btn" data-act="arrseen" data-id="' + esc(x.id) + '">OK</button></span></div>';
    }).join('');
}
function renderSide() {
  var html = '';
  $('app').classList.toggle('calmode', S.view === 'calendar');   // the calendar uses the whole width (patch 23)
  if (S.view === 'calendar') { $('side').innerHTML = ''; return; }
  if (S.view === 'lists') {
    html += '<div><h4>Lists</h4><ul>' + Object.keys(LISTS).map(function (l) { return '<li data-act="list" data-l="' + l + '" class="' + (S.list === l ? 'on' : '') + '">' + LISTS[l] + '<em>' + all().filter(function (t) { return t.list === l && isTask(t) && t.state !== 'done'; }).length + '</em></li>'; }).join('') + '</ul></div>';
    html += '<div><h4>Categories</h4><ul>' + categories(S.list).map(function (c) { return '<li class="d' + Math.min(c.depth, 3) + '" data-act="jump" data-id="' + c.t.id + '" data-drop="cat" data-cat="' + c.t.id + '"' + (c.depth === 0 ? ' style="box-shadow: inset 3px 0 0 var(--t' + catColor(c.t) + 't)"' : '') + '>' + esc(c.t.text) + '<em>' + openCount(c.t.id) + '</em></li>'; }).join('') + '</ul></div>';
  } else {
    var mon = mondayOf(S.date);
    var rows = [0, 1, 2, 3, 4].map(function (i) { return addDays(mon, i); });
    html += '<div><h4>Week ' + isoWeek(mon) + '</h4><ul>' + rows.map(function (d) {
      var ts = all().filter(function (t) { return isTask(t) && onDay(t, d); });
      var dn = ts.filter(function (t) { return t.state === 'done'; }).length;
      return '<li data-act="goday" data-d="' + d + '" data-drop="day" data-day="' + d + '" class="' + (S.view === 'day' && S.date === d ? 'on' : '') + '">' + shortDate(d) + (d === S.today ? ' · today' : '') +
        '<em>' + (d <= S.today ? dn + '/' + ts.length : ts.length) + '</em>' + (ts.length && d <= S.today ? '<span class="mbar"><i style="width:' + dn / ts.length * 100 + '%"></i></span>' : '') + '</li>';
    }).join('') +
      '<li data-act="weekend" data-drop="weekend" data-day="' + addDays(mon, 5) + '" class="' + (S.view === 'weekend' ? 'on' : '') + '">Weekend ' + pd(addDays(mon, 5)).getUTCDate() + '–' + pd(addDays(mon, 6)).getUTCDate() + '<em>' + all().filter(function (t) { return isTask(t) && (t.day === addDays(mon, 5) || t.day === addDays(mon, 6)); }).length + '</em></li>' +
      '<li data-drop="day" data-day="" title="Drop a task here to take it off the schedule">No date<em></em></li></ul></div>';
    html += '<div><h4>Lists</h4><ul>' + Object.keys(LISTS).map(function (l) { return '<li data-act="list" data-l="' + l + '">' + LISTS[l] + '<em>' + all().filter(function (t) { return t.list === l && isTask(t) && t.state !== 'done'; }).length + '</em></li>'; }).join('') + '</ul></div>';
  }
  $('side').innerHTML = html;
}
function openCount(catId) { return descendants(catId).filter(function (id) { var t = S.tasks[id]; return t && isTask(t) && t.state !== 'done' && !t.work_of; }).length; }
// "Work on" sessions by big task id (rebuilt on every render).
function sessionsOf(id) {
  if (!S.sessMap) { var m = {}; all().forEach(function (x) { if (x.work_of) (m[x.work_of] = m[x.work_of] || []).push(x); }); S.sessMap = m; }
  return S.sessMap[id] || [];
}
// Plan a "work on" session for a big task on a day: a separate task that only stands for that day's work.
function makeSession(mainId, day) {
  var m = S.tasks[mainId]; if (!m || !day) return;
  var keep = tagsOf(m).filter(function (x) { return ['work', 'personal'].indexOf(x.toLowerCase()) !== -1; });
  change([[newId(), { list: m.list, parent: nearestCat(m), kind: 'task', text: m.text, day: day, state: 'open', pos: String(Date.now()), source: 'App', work_of: m.id, tags: keep.join(', ') }]]);
  toast('Work session on ' + shortDate(day));
}
// ---- Backup days ("if not done, then on …") ----
// A task can have backup days: it shows faintly on them (and counts there); if it isn't done on its day,
// the morning update moves it to the next backup day instead of carrying it over. Done = gone from them all.
function backups(t) { return String((t && t.backup_days) || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean).sort(); }
function isBackupOn(t, d) { return !!d && isTask(t) && t.state !== 'done' && !!t.day && t.day !== d && backups(t).indexOf(d) !== -1; }
function onDay(t, d) { return t.day === d || isBackupOn(t, d); }
// Add day d as a backup day for these tasks (an earlier day than the task's own becomes its day instead).
function addBackup(ids, d) {
  var list = [];
  ids.forEach(function (id) {
    var t = S.tasks[id]; if (!t || !isTaskAll(t) || !d) return;
    if (!t.day) { list.push([id, { day: d, carried: '' }]); return; }
    if (d === t.day) return;
    var all2 = backups(t).concat([d, t.day]).filter(function (x, i, a) { return a.indexOf(x) === i; }).sort();
    var first = d < t.day ? d : t.day;
    list.push([id, { day: first, carried: d < t.day ? '' : t.carried, backup_days: all2.filter(function (x) { return x > first; }).join(',') }]);
  });
  if (list.length) change(list);
}
// A short message with a button (e.g. "Tue added as backup · Move instead").
function actionToast(msg, label, fn) {
  var old = $('atoast'); if (old) old.remove();
  var d = document.createElement('div'); d.id = 'atoast';
  d.innerHTML = '<span>' + esc(msg) + '</span><button class="btn">' + esc(label) + '</button>';
  d.querySelector('button').onclick = function () { d.remove(); fn(); };
  document.body.appendChild(d);
  setTimeout(function () { if (d.parentNode) d.remove(); }, 8000);
}
// Make tasks subtasks of a task (drag onto the middle of it, or "Subtask of" in ⋯). They take its day.
function nestInto(ids, targetId) {
  var target = S.tasks[targetId]; if (!target || !isTaskAll(target) || target.work_of) return;
  var ok = ids.filter(function (id) { var t = S.tasks[id]; return t && isTaskAll(t) && !t.work_of && id !== targetId && descendants(id).indexOf(targetId) === -1; });
  if (!ok.length) return;
  var list = ok.map(function (id, i) { return [id, { parent: targetId, list: target.list, pos: String(Date.now() + i), day: target.day, span: target.span, carried: '' }]; });
  ok.forEach(function (id) { descendants(id).forEach(function (d) { if (S.tasks[d].list !== target.list) list.push([d, { list: target.list }]); }); });
  change(list);
  toast((ok.length > 1 ? ok.length + ' tasks are' : 'Now a') + ' subtask' + (ok.length > 1 ? 's' : '') + ' of "' + target.text + '"');
}
function renderMain() {
  var m = $('main');
  if (S.view === 'day') m.innerHTML = dayView(S.date);
  else if (S.view === 'week') m.innerHTML = weekView();
  else if (S.view === 'lists') m.innerHTML = listView();
  else if (S.view === 'weekend') m.innerHTML = weekendView();
  else if (S.view === 'categories') m.innerHTML = catView();
  else if (S.view === 'stats') m.innerHTML = statsView();
  else if (S.view === 'repeating') m.innerHTML = repeatingView();
  else if (S.view === 'calendar') CAL.render();
  else m.innerHTML = settingsView();
}

// ---- A task row ------------------------------------------------------------
function tagColor(tag) {
  var map = json(S.settings.tag_colors, {});
  var k = tag.toLowerCase();
  if (map[k]) return map[k];
  var h = 0; for (var i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) % 997;
  return 1 + (h % 6);
}
function taskRow(t, level, opts) {
  opts = opts || {};
  var cnt = Number(t.count_of) > 0;
  var tags = shownTags(t).filter(function (x) { return !(opts.hideBreak && x.toLowerCase() === 'break'); });
  var bits = '';
  if (t.must && t.state !== 'done') bits += '<span class="tag g6">must do</span>';
  tags.forEach(function (x) { bits += '<span class="tag g' + tagColor(x) + '">' + esc(x) + '</span>'; });
  if (t.deadline) bits += '<span class="tag dl chip ' + (t.deadline < S.today && t.state !== 'done' ? 'late' : 'g2') + '" data-act="datechip" data-f="deadline" data-id="' + t.id + '" title="Change the deadline">due ' + esc(shortDate(t.deadline)) + '</span>';
  if (opts.showDay && t.day) bits += '<span class="meta chip" data-act="datechip" data-f="day" data-id="' + t.id + '" title="Change the day">' + esc(shortDate(t.day)) + (t.span === 'weekend' ? ' (weekend)' : '') + '</span>';
  if (opts.showPath) { var p = pathText(t); if (p) bits += '<span class="meta">' + esc(p) + '</span>'; }
  if (t.note && opts.showNote) bits += '<span class="meta">' + esc(t.note) + '</span>';
  if (cnt) bits += '<span class="cnt">' + (Number(t.count) || 0) + ' / ' + esc(t.count_of) + '</span><button class="plus" data-act="plus" data-id="' + t.id + '" aria-label="Add one">+</button>';
  if (!t.work_of) {
    var ses = sessionsOf(t.id);
    if (ses.length) {
      var sd = ses.filter(function (x) { return x.state === 'done'; }).map(function (x) { return x.day || (x.done_at || '').slice(0, 10); }).sort();
      var nx = ses.filter(function (x) { return x.state !== 'done' && x.day; }).map(function (x) { return x.day; }).sort();
      bits += '<span class="meta">' + sd.length + ' session' + (sd.length === 1 ? '' : 's') + (sd.length ? ' · last ' + esc(shortDate(sd[sd.length - 1])) : '') + (nx.length ? ' · next ' + esc(shortDate(nx[0])) : '') + '</span>';
    }
  }
  if (opts.ghost) bits += '<span class="meta">backup · only if not done ' + esc(shortDate(t.day)) + '</span>';
  else if (t.state !== 'done' && backups(t).length) bits += '<span class="meta">else ' + esc(backups(t).map(shortDate).join(', ')) + '</span>';
  if (opts.sub) bits += '<span class="meta" style="margin-left:auto">' + esc(opts.sub) + '</span>';
  var lv = Math.min(level || 0, 3);
  var hasDet = String(t.details || '').trim() !== '', detOpen = hasDet && S.openDet[t.id];
  var qa = '<span class="qa">' +
    '<button data-act="start" data-id="' + t.id + '" title="' + (t.state === 'started' ? 'Not started' : 'Mark as started') + ' (or Alt+click the circle)" aria-label="Mark as started">◐</button>' +
    '<button data-act="tmrw" data-id="' + t.id + '" title="Move to tomorrow" aria-label="Move to tomorrow">' + ICON.next + '</button>' +
    '<button data-act="datechip" data-f="day" data-id="' + t.id + '" title="Pick a day" aria-label="Pick a day">' + ICON.cal + '</button>' +
    '<button data-act="musttog" data-id="' + t.id + '" title="Must do on/off" aria-label="Must do on or off">!</button></span>';
  return '<li class="task l' + lv + (t.must ? ' must' : '') + (isIfTime(t) ? ' iftime' : '') + (S.sel[t.id] ? ' sel' : '') + (S.focus === t.id ? ' kfocus' : '') + (S.flash === t.id ? ' flash' : '') + (opts.ghost ? ' ghost' : '') + '" data-id="' + t.id + '" data-s="' + esc(t.state || 'open') + '"' + (opts.ghost ? ' draggable="false"' : ' draggable="true" data-drop="task"') + '>' +
    (cnt ? '<span class="counter" style="width:' + Math.min(100, (Number(t.count) || 0) / Number(t.count_of) * 100) + '%"></span>' : '') +
    '<button class="box" data-act="tick" data-id="' + t.id + '" aria-label="Tick off" title="Tick off (Alt+click: started)"></button>' +
    '<div class="tx">' + (t.work_of ? '<span class="wkon" title="A work session: ticking it off counts as worked on, the big task stays">Work on</span>' : '') + '<span class="t" data-act="edit" data-id="' + t.id + '">' + linkify(t.text) + '</span>' +
    (hasDet ? '<button class="det-btn' + (detOpen ? ' on' : '') + '" data-act="det" data-id="' + t.id + '" aria-expanded="' + (detOpen ? 'true' : 'false') + '">' + (detOpen ? '▾' : '▸') + ' details</button>' : '') + bits + '</div>' +
    qa + '<button class="more" data-act="menu" data-id="' + t.id + '" aria-label="More">⋯</button></li>' +
    (detOpen ? '<li class="details l' + lv + '">' + linkify(t.details) + '</li>' : '');
}

// ---- Day view ------------------------------------------------------------
function dayView(date) {
  var tasks = all().filter(function (t) { return t.day === date && (t.kind === 'task' || t.kind === 'event'); });
  var ghosts = all().filter(function (t) { return isBackupOn(t, date); }), isGhost = {};
  ghosts.forEach(function (t) { isGhost[t.id] = true; });
  var events = tasks.filter(function (t) { return t.kind === 'event'; }).sort(function (a, b) { return a.time < b.time ? -1 : 1; });
  var ord = orderIndex();
  var onDay = {}; tasks.forEach(function (t) { onDay[t.id] = true; });
  var html = '<div class="printhead"><h2>' + esc(longDate(date)) + '</h2><p>' + CAL.printLine(date) + '</p></div>';   // the day's calendar (patch 24)
  html += CAL.notice();   // rev3e: the calendar didn't load, or a change isn't saved yet

  // Morning review bar (today only): carried-over and unsorted tasks not yet reviewed
  if (date === S.today && !S.triage) {
    var pend = triageItems().length;
    if (pend) html += '<div class="triagebar"><span><b>' + pend + '</b> to review (carried over, unsorted or deadlines)</span><button class="btn pri" data-act="triage">Review now</button></div>';
  }
  if (date === S.today) html += bumpedNote();

  // Must-do strip: all of the day's must-do tasks in one row
  var musts = tasks.filter(function (t) { return isTask(t) && t.must && t.state !== 'done'; });
  if (musts.length) html += '<div class="muststrip"><span class="lbl">Must do' + (date === S.today ? ' today' : '') + '</span>' +
    musts.map(function (t) { return '<button class="mchip' + (t.state === 'done' ? ' done' : '') + '" data-act="hit" data-id="' + t.id + '">' + esc(t.text) + '</button>'; }).join('') + '</div>';

  // Calendar (patch 24, replaces Fixed times): the day's events side by side, wrapping to a new row when needed
  // (hidden when empty, unless guidance texts are on)
  var calh = CAL.chips(date);
  if (calh || guide()) html += '<div class="block calblock"><div class="bh">Calendar</div><div class="c-row2">' +
    (calh || '<span class="empty">Nothing in the calendar. Add one with a time, like "Meeting 13:00".</span>') +
    (CAL.connected() ? '<span class="c-addl" role="button" tabindex="0" data-c="add" data-day="' + date + '">+ Add</span>' : '') + '</div></div>';

  // Group the day's tasks: carried over, not sorted yet, then one block per top category.
  // Done tasks stay where they are in their block (faded and struck through).
  var groups = {}, order = [], doneList = [];
  function group(key, title) { if (!groups[key]) { groups[key] = { title: title, list: [], done: 0 }; order.push(key); } return groups[key]; }
  tasks.filter(isTask).concat(ghosts).sort(function (a, b) { return (ord[a.id] || 0) - (ord[b.id] || 0); }).forEach(function (t) {
    if (t.parent && onDay[t.parent] && !isGhost[t.id]) return;
    var c = topCat(t);
    var g = (t.carried && t.carried < date && t.state !== 'done') ? group('carried', 'Carried over') : (!c ? group('unsorted', 'Not sorted yet') : group(c.id, c.text));
    g.list.push(t);
  });

  // Block order: saved order for this day, otherwise the categories' standard order
  var saved = json(store('order:' + date), null);
  var catKeys = order.filter(function (k) { return k !== 'carried' && k !== 'unsorted'; });
  catKeys.sort(function (a, b) {
    if (saved) { var ia = saved.indexOf(a), ib = saved.indexOf(b); if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib); }
    return Number(S.tasks[a].pos) - Number(S.tasks[b].pos);
  });
  var keys = (groups.carried ? ['carried'] : []).concat(groups.unsorted && groups.unsorted.list.length ? ['unsorted'] : []).concat(catKeys);
  html += '<div class="blocks">';
  if (!keys.length) html += '<div class="empty">Nothing planned for ' + esc(longDate(date)) + '. Add a task below or drag one here from Lists.</div>';
  keys.forEach(function (k) {
    var g = groups[k], isCatBlock = k !== 'carried' && k !== 'unsorted';
    var doneN = g.done + g.list.filter(function (t) { return t.state === 'done'; }).length, total = g.done + g.list.length;
    var grouped = isCatBlock && (json(store('grp'), {}) || {})[k];
    var ctl = isCatBlock ? '<span class="ctl"><button data-act="grp" data-k="' + k + '" title="Show subheadings for subcategories in this block">' + (grouped ? 'Ungroup' : 'Group by subcategory') + '</button><button data-act="up" data-k="' + k + '" aria-label="Move block up">↑</button><button data-act="down" data-k="' + k + '" aria-label="Move block down">↓</button></span>' :
      (k === 'carried' ? '<span class="ctl"><button data-act="carryall">Move all to ' + (date === S.today ? 'tomorrow' : 'today') + '</button></span>' : '');
    html += '<div class="block" data-key="' + k + '" data-drop="block" data-cat="' + (isCatBlock ? k : '') + '"' + (isCatBlock ? ccStyle(catColor(S.tasks[k])) : '') + '><div class="bh">' +
      '<span>' + esc(g.title) + '</span>' + (isCatBlock ? ring(doneN, total) : '') + ctl + '</div><ul class="tasks">';
    // With "Group by subcategory" on: tasks sorted under a subheading per subcategory (path below the top category).
    var rows = g.list, lastSub = null;
    if (grouped) rows = g.list.slice().sort(function (a, b) { var x = subPath(a), y = subPath(b); return x === y ? 0 : (x === '' ? -1 : y === '' ? 1 : (x < y ? -1 : 1)); });
    // "If time" tasks go last (within each subheading when grouped)
    rows = rows.map(function (t, i) { return [t, i]; }).sort(function (a, b) {
      if (grouped) { var x = subPath(a[0]), y = subPath(b[0]); if (x !== y) return a[1] - b[1]; }
      return (isIfTime(a[0]) ? 1 : 0) - (isIfTime(b[0]) ? 1 : 0) || a[1] - b[1];
    }).map(function (p) { return p[0]; });
    rows.forEach(function (t) {
      if (grouped) { var sp = subPath(t); if (sp !== lastSub) { lastSub = sp; if (sp) html += '<li class="subhdr">' + esc(sp) + '</li>'; } }
      html += taskRow(t, 0, { showPath: !isCatBlock, hideBreak: true, ghost: isGhost[t.id] });
      if (!isGhost[t.id]) (function subs(parent, level) {
        kids(parent.list, parent.id).forEach(function (s) {
          if (!isTask(s)) return;
          if (s.day && s.day !== date) return;
          html += taskRow(s, level, { hideBreak: true });
          subs(s, level + 1);
        });
      })(t, 1);
    });
    html += '</ul></div>';
  });
  html += '</div>';

  // (The "Done today" list was removed on 5 Nov: done tasks stay in their blocks.)
  if (false && doneList.length) {
    html += '<div class="block donelist" data-key="done"><div class="bh"><button class="fold" data-act="donetoggle" aria-expanded="' + (S.doneOpen ? 'true' : 'false') + '"><span class="car">' + (S.doneOpen ? '▾' : '▸') + '</span>' + (date === S.today ? 'Done today' : 'Done') + ' (' + doneList.length + ')</button></div>';
    if (S.doneOpen) html += '<ul class="tasks">' + doneList.map(function (t) { return taskRow(t, 0, { showPath: true, hideBreak: true }); }).join('') + '</ul>';
    html += '</div>';
  }

  // Break tasks: a few random ones (the same ones all day), set apart
  var n = Number(S.settings.break_count || 3);
  var pool = all().filter(function (t) { return isTask(t) && hasTag(t, 'break') && t.state !== 'done' && !onDay[t.id]; });
  var seed = Number(date.replace(/-/g, ''));
  pool.sort(function (a, b) { return hash(a.id + seed) - hash(b.id + seed); });
  if (pool.length && n > 0) html += '<div class="block break" data-key="break"><div class="bh">For a break</div><ul class="tasks">' + pool.slice(0, n).map(function (t) { return taskRow(t, 0, { hideBreak: true }); }).join('') + '</ul></div>';
  return html;
}

// The category path of a task below its top category ("Publications" or "Publications › Drafts"); '' if directly in it.
function subPath(t) {
  var names = [], p = S.tasks[t.parent], g = 0;
  while (p && g++ < 20) { if (p.kind !== 'task') names.unshift(p.text); p = S.tasks[p.parent]; }
  return names.slice(1).join(' › ');
}
// ---- Morning review (all tasks at once, with the coming days next to them) ---------
// What needs a decision today: carried-over or unsorted tasks on today, overdue deadlines,
// and deadlines in the next 2 days that aren't planned before the deadline.
function reviewHandled() { return json(store('triaged:' + S.today), []) || []; }
function reviewItems() {
  var handled = reviewHandled(), soon = addDays(S.today, 2), out = [];
  all().forEach(function (t) {
    if (!isTask(t) || t.state === 'done' || handled.indexOf(t.id) !== -1) return;
    if (S.triage && S.triage.skipped[t.id]) return;
    var why = '', sub = t.parent && S.tasks[t.parent] && S.tasks[t.parent].kind === 'task';
    if (t.deadline && t.deadline < S.today) why = 'Overdue: was due ' + shortDate(t.deadline);
    else if (t.day === S.today && t.carried && t.carried < S.today) why = 'Carried over since ' + shortDate(t.carried);
    else if (t.day === S.today && !topCat(t)) why = 'Not sorted into a category yet';
    else if (t.deadline && t.deadline <= soon && (!t.day || t.day > t.deadline)) why = 'Due ' + shortDate(t.deadline) + (t.day ? ', but planned ' + shortDate(t.day) : ', not planned yet');
    // Subtasks only come up for their own deadline (rev3e), so an overdue subtask isn't missed.
    if (sub && !(t.deadline && t.deadline <= soon)) return;
    if (why) out.push({ t: t, why: why });
  });
  return out;
}
function triageItems() { return reviewItems(); }
function markReviewed(ids) {
  var h = reviewHandled();
  ids.forEach(function (id) { if (h.indexOf(id) === -1) h.push(id); });
  store('triaged:' + S.today, JSON.stringify(h));
}
function openTriage() {
  store('card:' + S.today, '1');
  S.triage = { skipped: {}, sel: {} };
  render(); renderTriage();
  setTimeout(function () { var mt = $('rv_mt_text'); if (mt && !reviewItems().length) mt.focus(); }, 30);
}
// The days shown on the left: today to Friday, Saturday, Sunday (on a weekend: today and Sunday).
function reviewDays() {
  var days = [], d = S.today, g = 0;
  while (g++ < 8) { days.push(d); if (dow(d) === 0) break; d = addDays(d, 1); }
  return days;
}
function renderTriage() {
  var old = $('triage'), keepScroll = old ? [old.querySelector('.rv-days') && old.querySelector('.rv-days').scrollTop, old.querySelector('.rv-list') && old.querySelector('.rv-list').scrollTop] : null;
  if (old) old.remove();
  var tr = S.triage; if (!tr) return;
  var items = reviewItems();
  Object.keys(tr.sel).forEach(function (id) { if (!items.some(function (x) { return x.t.id === id; })) delete tr.sel[id]; });
  var nSel = Object.keys(tr.sel).length;
  var reviewIds = {}; items.forEach(function (x) { reviewIds[x.t.id] = true; });

  // Left: the coming days with what's already planned (drop a task on a day to move it there)
  var left = reviewDays().map(function (d) {
    var ts = all().filter(function (t) { return (isTask(t) || t.kind === 'event') && onDay(t, d) && t.state !== 'done' && !reviewIds[t.id]; })
      .sort(function (a, b) { return (a.kind === 'event' ? 0 : 1) - (b.kind === 'event' ? 0 : 1) || (a.time < b.time ? -1 : 1) || Number(a.pos) - Number(b.pos); });
    var musts = ts.filter(function (t) { return t.must; }).length;
    return '<div class="rv-day' + (d === S.today ? ' today' : '') + '" data-drop="day" data-day="' + d + '"><h4>' + (d === S.today ? 'Today · ' : '') + esc(shortDate(d)) +
      '<em>' + ts.filter(isTask).length + ' tasks' + (musts ? ' · ' + musts + ' must' : '') + '</em></h4>' +
      (ts.length ? '<ul>' + ts.map(function (t) {
        return '<li class="' + (t.must ? 'must' : '') + (t.kind === 'event' ? ' ev' : '') + '"' + (colorOf(t) ? ' style="border-left-color:var(--t' + colorOf(t) + 't)"' : '') + '>' + (t.time ? '<b>' + timeText(t.time) + '</b> ' : '') + esc(t.text) + '</li>';
      }).join('') + '</ul>' : '<span class="empty">Nothing planned</span>') + '</div>';
  }).join('') +
    '<div class="rv-day nodate" data-drop="day" data-day=""><h4>No date<em>stays in the list</em></h4></div>';

  // Right: everything to review, each with the same buttons
  var right = items.length ? items.map(function (x) {
    var t = x.t, c = topCat(t);
    return '<div class="rv-item' + (tr.sel[t.id] ? ' sel' : '') + '" draggable="true" data-id="' + t.id + '" data-dl="' + esc(t.deadline) + '">' +
      '<div class="rv-top"><input type="checkbox" data-tgsel="' + t.id + '"' + (tr.sel[t.id] ? ' checked' : '') + ' aria-label="Select"><div class="rv-text"><b>' + linkify(t.text) + '</b>' +
      '<span class="meta">' + esc(x.why) + (c ? ' · ' + esc(pathText(t)) : '') + (t.deadline && x.why.indexOf('ue ') === -1 ? ' · due ' + esc(shortDate(t.deadline)) : '') + '</span></div></div>' +
      (!c ? '<label class="meta rv-cat">Category <select data-tgcat="' + t.id + '"><option value="">(none)</option>' + categories(t.list).map(function (k) { return '<option value="' + k.t.id + '">' + '· '.repeat(k.depth) + esc(k.t.text) + '</option>'; }).join('') + '</select></label>' : '') +
      '<div class="row">' +
      '<button class="btn pri" data-tg="today" data-id="' + t.id + '">' + (t.day === S.today ? 'Keep today' : 'Today') + '</button><button class="btn" data-tg="tomorrow" data-id="' + t.id + '">Tomorrow</button><button class="btn" data-tg="mon" data-id="' + t.id + '">Next Mon</button><button class="btn" data-tg="weekend" data-id="' + t.id + '">This weekend</button><button class="btn" data-tg="wknext" data-id="' + t.id + '">Next weekend</button>' +
      dIn('data-tgdate="' + t.id + '" data-ok="tg" aria-label="Pick a day"', '', 'Day') + '<button class="btn" data-dateok>OK</button><button class="btn" data-tg="nodate" data-id="' + t.id + '">No date</button>' +
      '<button class="btn" data-tg="done" data-id="' + t.id + '">Done</button>' + (t.carried || (t.day && t.day < S.today) ? '<button class="btn" data-tg="doneprev" data-id="' + t.id + '" title="Ticked off as done on ' + esc(shortDate(prevWorkday())) + '">' + prevWorkdayLabel() + '</button>' : '') + '<button class="btn warn" data-tg="delete" data-id="' + t.id + '">Delete</button><button class="linkbtn" data-tg="skip" data-id="' + t.id + '">Skip</button></div></div>';
  }).join('') : '<div class="empty rv-empty">All reviewed ✓</div>';

  var d = document.createElement('div'); d.className = 'overlay'; d.id = 'triage';
  d.innerHTML = '<div class="card rv" role="dialog" aria-modal="true" aria-label="Morning review">' +
    '<div class="cardhead"><b>Morning review</b><span class="meta">' + items.length + ' to review · drag a task onto a day, or use its buttons</span><button class="btn pri" data-tg="close">' + (items.length ? 'Finish later' : 'Close') + '</button></div>' +
    '<div class="rv-grid"><div class="rv-days">' +
    '<div class="rv-meet"><h4>Meetings today</h4><div class="row"><input type="time" id="rv_mt_time" aria-label="Starts"><input type="time" id="rv_mt_end" aria-label="Ends (optional)"><input type="text" id="rv_mt_text" placeholder="Meeting"><button class="btn pri" data-tg="meet">Add</button></div></div>' +
    left + '</div><div class="rv-side">' +
    (nSel ? '<div class="rv-bulk"><b>' + nSel + ' selected:</b><button class="btn" data-tgbulk="today">Today</button><button class="btn" data-tgbulk="tomorrow">Tomorrow</button><button class="btn" data-tgbulk="mon">Next Mon</button><button class="btn" data-tgbulk="weekend">This weekend</button><button class="btn" data-tgbulk="wknext">Next weekend</button><button class="btn" data-tgbulk="nodate">No date</button><button class="btn" data-tgbulk="doneprev">' + prevWorkdayLabel() + '</button><button class="btn" data-tgbulk="done">Done</button><button class="btn warn" data-tgbulk="delete">Delete</button><button class="linkbtn" data-tgbulk="clear">Clear</button></div>' :
      (items.length > 1 ? '<div class="rv-bulk meta"><button class="linkbtn" data-tgbulk="all">Select all</button></div>' : '')) +
    '<div class="rv-list">' + right + bumpedNote() + '</div></div></div></div>';
  document.body.appendChild(d);
  if (keepScroll) { var a = d.querySelector('.rv-days'), b = d.querySelector('.rv-list'); if (a) a.scrollTop = keepScroll[0] || 0; if (b) b.scrollTop = keepScroll[1] || 0; }
}
// Tasks the morning update moved to their backup day today (instead of carrying them over).
function bumpedNote() {
  var b = all().filter(function (t) { return isTask(t) && t.bumped_on === S.today && t.state !== 'done' && t.bumped_from; });
  if (!b.length) return '';
  // OK hides it for the rest of the day (saved in Settings, so on every device); a task moved later that day brings it back.
  var ok = String(S.settings.bknote_ok || '').split('|');
  if (ok[0] === S.today && b.every(function (t) { return ok.indexOf(t.id) !== -1; })) return '';
  return '<div class="bknote">Moved to their backup day instead of carried over: ' + b.map(function (t) { return '<b>' + esc(t.text) + '</b> (' + esc(shortDate(t.bumped_from)) + ' → ' + esc(shortDate(t.day)) + ')'; }).join(', ') +
    ' <button class="linkbtn" data-act="bkok" data-ids="' + b.map(function (t) { return t.id; }).join('|') + '">OK</button></div>';
}
// The last working day: yesterday, or Friday when today is Saturday, Sunday or Monday.
function prevWorkday() { var w = dow(S.today); return addDays(S.today, w === 6 ? -1 : w === 0 ? -2 : w === 1 ? -3 : -1); }
function prevWorkdayLabel() { var w = dow(S.today); return 'Done ' + (w === 6 || w === 0 || w === 1 ? 'Friday' : 'yesterday'); }
// One review action on one task (or, with ids, on several).
function triageAct(a, val, id, ids) {
  var tr = S.triage; if (!tr) return;
  if (a === 'close') { S.triage = null; renderTriage(); render(); return; }
  if (a === 'meet') {
    // Adds a meeting to today's calendar (patch 24; used to be Fixed times)
    var mt = $('rv_mt_time').value, me = $('rv_mt_end').value, mx = $('rv_mt_text').value.trim();
    if (!mt || !mx) { toast('Add a start time and a name'); return; }
    if (!CAL.quick(S.today, mt + (me ? '-' + me : ''), mx)) return;
    renderTriage();
    setTimeout(function () { var f = $('rv_mt_text'); if (f) f.focus(); }, 30);
    return;
  }
  ids = ids || [id];
  if (a === 'skip') { ids.forEach(function (x) { tr.skipped[x] = true; }); renderTriage(); return; }
  var list = [];
  ids.forEach(function (x) {
    var t = S.tasks[x]; if (!t) return;
    var catEl = document.querySelector('[data-tgcat="' + x + '"]'), cat = catEl ? catEl.value : '';
    var extra = cat && S.tasks[cat] ? { parent: cat, list: S.tasks[cat].list } : {};
    var day = { today: S.today, tomorrow: addDays(S.today, 1), mon: nextWeekday(1), nodate: '', date: val }[a];
    if (a === 'done') list = list.concat(doneList([x], function () { return extra; }).filter(function (c) { return !list.some(function (l) { return l[0] === c[0]; }); }));
    // Done on the last working day: the task is ticked off on that day (it counts there in the done log)
    else if (a === 'doneprev') { var pw = prevWorkday(); list.push([x, Object.assign({ state: 'done', day: pw, carried: '', done_at: pw + 'T16:00:00' }, extra)]); }
    else if (a === 'delete') list.push([x, null]);
    // Weekend: "This weekend (either day)" of the coming weekend (today if it's Saturday or Sunday)
    else if (a === 'weekend' || a === 'wknext') list.push([x, Object.assign({ day: weekendDay(a === 'wknext'), carried: '', span: 'weekend' }, extra)]);
    else if (day !== undefined) list.push([x, Object.assign({ day: day, carried: '', span: '' }, extra)]);
  });
  if (list.length) change(list);
  markReviewed(ids);
  ids.forEach(function (x) { delete tr.sel[x]; });
  renderTriage();
}
// Deadline hint: while the mouse is on a task with a deadline, days after it are greyed out.
document.addEventListener('mouseover', function (e) {
  var it = e.target.closest('.rv-item'), box = $('triage'); if (!box) return;
  var dl = it ? it.dataset.dl : '';
  box.querySelectorAll('.rv-day[data-day]').forEach(function (dEl) {
    dEl.classList.toggle('late', !!(dl && dEl.dataset.day && dEl.dataset.day > dl));
  });
});

// ---- Small date picker (date chips and the calendar button) -----------------------
function openDatePop(id, field, anchor) {
  closeMenu();
  var t = S.tasks[id]; if (!t) return;
  var m = document.createElement('div');
  m.className = 'menu'; m.id = 'menu'; m.style.width = '260px';
  m.innerHTML = '<label>' + (field === 'deadline' ? 'Deadline' : 'Day') + ' (dd.mm.yyyy, then OK or Enter)</label><div class="row">' + dIn('id="dp_in" data-ok="dp"', t[field]) + '<button class="btn pri" data-dateok>OK</button></div>' +
    '<div class="row"><button class="btn" data-dp="today">Today</button><button class="btn" data-dp="tomorrow">Tomorrow</button><button class="btn" data-dp="mon">Next Mon</button><button class="btn" data-dp="wkthis">This weekend</button><button class="btn" data-dp="wknext">Next weekend</button><button class="btn" data-dp="">' + (field === 'deadline' ? 'No deadline' : 'No date') + '</button></div>';
  document.body.appendChild(m);
  var r = anchor.getBoundingClientRect();
  m.style.top = fitTop(m, r) + 'px';
  m.style.left = Math.max(8, Math.min(window.scrollX + r.left - 100, document.documentElement.clientWidth - 270)) + 'px';
  m.dataset.id = id; m.dataset.f = field;
  var inp = $('dp_in'); inp.focus(); inp.select();
  openCal(inp, t[field], function (iso) { applyDate(id, field, iso); });   // the calendar opens too: a click on a day saves it
}
// ---- Duplicate (⋯ menu, patch 21) ---------------------------------------------------
// A copy right under the original: same text, list, category, day, deadline, must, tags, note, details;
// always not done, no backup days. Subtasks are copied too (not done). Returns the copy's id.
function duplicateTask(id) {
  var src = S.tasks[id], list = [];
  var KEEP = ['list', 'kind', 'text', 'day', 'time', 'span', 'deadline', 'must', 'tags', 'note', 'details', 'count_of', 'color', 'sort', 'work_of'];
  function copyOf(t, parent, pos) {
    var nid = newId(), o = { parent: parent, pos: pos, state: 'open', source: 'App' };
    KEEP.forEach(function (k) { if (t[k]) o[k] = t[k]; });
    if (o.count_of) o.count = '0';
    list.push([nid, o]);
    kids(t.list, t.id).forEach(function (k) { if (k.kind === 'task' || k.kind === 'event') copyOf(k, nid, k.pos); });
    return nid;
  }
  // Position: halfway between the original and the next one in the same place
  var sibs = kids(src.list, src.parent), i = sibs.map(function (x) { return x.id; }).indexOf(id), a = Number(src.pos) || Date.now();
  var nx = sibs[i + 1], pos = nx ? (a + Number(nx.pos)) / 2 : a + 1;
  var first = copyOf(src, src.parent || '', String(pos));
  change(list);
  return first;
}
function applyDate(id, field, value, weekend) {
  // This/Next weekend as a deadline = that weekend's Sunday (the end of it); as a day = a whole-weekend task
  if (field === 'deadline') change([[id, { deadline: weekend && value ? addDays(value, dow(value) === 6 ? 1 : 0) : value }]]);
  else moveTo([id], value, weekend ? { span: 'weekend' } : undefined);
  closeMenu();
}

// ---- Archived task (from search) ---------------------------------------------------
function openArchived(id, anchor) {
  closeMenu();
  var t = (S.archive || []).filter(function (x) { return x.id === id; })[0]; if (!t) return;
  var m = document.createElement('div'); m.className = 'menu'; m.id = 'menu';
  var path = (function () { var names = [], p = S.tasks[t.parent], g = 0; while (p && g++ < 20) { if (p.kind !== 'task') names.unshift(p.text); p = S.tasks[p.parent]; } return names.join(' › '); })();
  m.innerHTML = '<b>' + linkify(t.text) + '</b><div class="meta">Done ' + esc(t.done_at ? shortDate(String(t.done_at).slice(0, 10)) : '') + (path ? ' · ' + esc(path) : '') + (t.tags ? ' · ' + esc(t.tags) : '') + '</div>' +
    (t.note ? '<div class="meta">' + esc(t.note) + '</div>' : '') + (t.details ? '<div class="meta" style="white-space:pre-wrap">' + linkify(t.details) + '</div>' : '') +
    '<div class="row"><button class="btn pri" data-act="readd" data-id="' + esc(t.id) + '">Add again for today</button><button class="linkbtn" data-mact="close">Close</button></div>';
  document.body.appendChild(m);
  var r = anchor.getBoundingClientRect();
  m.style.top = fitTop(m, r) + 'px';
  m.style.left = Math.max(8, Math.min(window.scrollX + r.left, document.documentElement.clientWidth - 310)) + 'px';
}
function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) % 100003; return h; }

// ---- Week view -----------------------------------------------------------------
function weekView() {
  var mon = mondayOf(S.date), html = CAL.notice() + '<div class="week">';
  for (var i = 0; i < 7; i++) {
    var d = addDays(mon, i);
    // With "Show calendar" on, the day's events (and old fixed times) sit at the top of the column (patch 24)
    var calOn = CAL.weekOn() && CAL.connected();
    var ts = all().filter(function (t) { return (isTask(t) || (t.kind === 'event' && !calOn)) && onDay(t, d); }).sort(function (a, b) { return (a.kind === 'event' ? 0 : 1) - (b.kind === 'event' ? 0 : 1) || (a.time < b.time ? -1 : 1); });
    html += '<div class="wcol' + (d === S.today ? ' today' : '') + '" data-drop="day" data-day="' + d + '"><h3 data-act="goday" data-d="' + d + '">' + shortDate(d) + '<em>' + ts.filter(isTask).length + '</em></h3>' + (calOn ? CAL.stack(d) : '') +
      ts.map(function (t) { var n = colorOf(t), bk = t.day !== d; return '<div class="wt' + (t.must ? ' must' : '') + (t.state === 'done' ? ' done' : '') + (t.kind === 'event' ? ' ev' : '') + (bk ? ' bk' : '') + '" draggable="' + (bk ? 'false' : 'true') + '" data-id="' + t.id + '" data-act="menu"' + (bk ? ' title="Backup day: only if not done ' + esc(shortDate(t.day)) + '"' : '') + (n ? ' style="border-left:3px solid var(--t' + n + 't)"' : '') + '>' + (t.time ? timeText(t.time) + ' ' : '') + esc(t.text) + (bk ? ' (backup)' : '') + '</div>'; }).join('') + '</div>';
  }
  return html + '</div>';
}

// ---- Weekend view (Saturday, Sunday, whole weekend, leftovers) ---------------------
function weekendSat() { var d = S.date; var w = dow(d); return w === 6 ? d : (w === 0 ? addDays(d, -1) : addDays(d, 6 - w)); }
function weekendView() {
  var sat = weekendSat(), sun = addDays(sat, 1);
  function col(title, list, drop) {
    return '<div class="wcol' + (drop.wide ? ' wide' : '') + '" data-drop="' + drop.kind + '" data-day="' + drop.day + '" data-wk="' + drop.key + '"><h3>' + title + '</h3>' + (drop.wide ? '' : CAL.stack(drop.day)) + '<ul class="tasks">' + list.map(function (t) { return taskRow(t, 0, { showPath: true }); }).join('') + '</ul></div>';
  }
  var sTasks = all().filter(function (t) { return isTask(t) && t.day === sat && t.span !== 'weekend'; });
  var suTasks = all().filter(function (t) { return isTask(t) && t.day === sun && t.span !== 'weekend'; });
  var both = all().filter(function (t) { return isTask(t) && (t.day === sat || t.day === sun) && t.span === 'weekend'; });
  var mon = addDays(sat, -5);
  var left = all().filter(function (t) {
    if (!isTask(t) || t.list !== 'main' || t.state === 'done' || !t.day || t.day < mon || t.day >= sat) return false;
    var c = topCat(t); var p = pathText(t).toLowerCase();
    return hasTag(t, 'personal') || p.indexOf('personal') !== -1 || (c && c.text.toLowerCase().indexOf('personal') !== -1);
  });
  return '<div class="wkend plain">' + col('Saturday ' + pd(sat).getUTCDate(), wkSort(sat, 'sat', sTasks), { kind: 'day', day: sat, key: 'sat' }) + col('Sunday ' + pd(sun).getUTCDate(), wkSort(sat, 'sun', suTasks), { kind: 'day', day: sun, key: 'sun' }) +
    col('This weekend (either day)', wkSort(sat, 'both', both), { kind: 'weekend', day: sat, wide: true, key: 'both' }) + '</div>' +
    (left.length ? '<div class="block"><div class="bh">Left over from the week (personal)</div><ul class="tasks">' + left.map(function (t) { return taskRow(t, 0, { showDay: true }); }).join('') + '</ul></div>' : '') +
    '<div class="block ideasblk"><div class="bh">Ideas</div><ul class="tasks">' + all().filter(function (t) { return t.list === 'ideas' && isTask(t) && t.state !== 'done' && !t.day; }).sort(function (a, b) { return Number(a.pos) - Number(b.pos); }).slice(0, 12).map(function (t) { return taskRow(t, 0); }).join('') + '</ul></div>';
}

// Your own order in the weekend columns, saved in Settings ("wkorder") so it's the same on every device.
// Tasks you haven't moved come after the ones you have, in their usual order.
function wkOrderAll() { return json(S.settings.wkorder || '', {}) || {}; }
function wkSort(sat, key, list) {
  var o = (wkOrderAll()[sat] || {})[key] || [];
  return list.slice().sort(function (a, b) {
    var ia = o.indexOf(a.id), ib = o.indexOf(b.id);
    if (ia === -1 && ib === -1) return Number(a.pos) - Number(b.pos);
    if (ia === -1) return 1; if (ib === -1) return -1; return ia - ib;
  });
}
// Dropped on a task in a weekend column: put it there (moving it to that day if needed), above or below that task.
function wkDrop(ids, tgt, below) {
  var wc = tgt.closest('.wcol'), key = wc.dataset.wk, sat = weekendSat(), sun = addDays(sat, 1);
  var span = key === 'both' ? 'weekend' : '', day = key === 'sun' ? sun : sat;
  var mv = ids.filter(function (id) { var x = S.tasks[id]; return x && ((x.span || '') !== span || (key === 'both' ? (x.day !== sat && x.day !== sun) : x.day !== day)); });
  if (mv.length) moveTo(mv, day, { span: span });
  var order = Array.prototype.map.call(wc.querySelectorAll('.task[data-id]'), function (r) { return r.dataset.id; }).filter(function (id) { return ids.indexOf(id) === -1; });
  var at = order.indexOf(tgt.dataset.id); at = at === -1 ? order.length : at + (below ? 1 : 0);
  order.splice.apply(order, [at, 0].concat(ids));
  var all = wkOrderAll(), keep = {};
  Object.keys(all).forEach(function (k) { if (k >= addDays(sat, -7)) keep[k] = all[k]; });   // forget old weekends
  keep[sat] = keep[sat] || {}; keep[sat][key] = order;
  saveSetting('wkorder', JSON.stringify(keep));
  S.sel = {}; render();
}

// ---- Replan the rest of the week -----------------------------------------------
// The Lists view filtered to one list's unfinished tasks on today or a later day this week (and older
// ones waiting to be carried over), with a column for each day left. "Clear and start over" takes them
// all off their days (fixed-time tasks stay); you drag back what fits. Leftovers keep no date.
function weekEndDay() { var w = dow(S.today); return addDays(S.today, w === 0 ? 0 : 7 - w); }
// Last day in the replan: Friday, unless "Include weekend" is ticked (on Sat/Sun the weekend is the rest of the week)
function replanEnd() { var w = dow(S.today); return (w >= 1 && w <= 5 && !S.replanWk) ? addDays(S.today, 5 - w) : weekEndDay(); }
function inReplan(t) {
  if (!t || !isTask(t) || t.state === 'done' || t.work_of || t.list !== S.list) return false;
  if (S.replanPool && S.replanPool[t.id]) return true;
  var end = replanEnd();
  if (t.day && t.day <= end) return true;
  return backups(t).some(function (b) { return b >= S.today && b <= end; });
}
function replanClear() {
  var end = replanEnd();
  var ids = all().filter(function (t) { return inReplan(t) && t.day && t.day <= end && !t.time; }).map(function (t) { return t.id; });
  if (!ids.length) { toast('Nothing to clear'); return; }
  if (!confirm('Take ' + ids.length + ' task' + (ids.length > 1 ? 's' : '') + ' off their days so you can plan the rest of the week again?\nFixed-time tasks stay. Ctrl+Z undoes it.')) return;
  ids.forEach(function (id) { S.replanPool[id] = true; });
  change(ids.map(function (id) { return [id, { day: '', carried: '', backup_days: '', span: '' }]; }));
  toast('Cleared ' + ids.length + ': drag back what fits');
}
function replanView() {
  var hasMatch = function (id) { return descendants(id).some(function (x) { var t = S.tasks[x]; return inReplan(t) && !t.must; }); };
  var row = function (t, lv) { return taskRow(t, lv, { showDay: true, showNote: false }).replace('class="task ', 'class="task ' + (t.day >= S.today ? 'placed ' : 'unplaced ')); };
  var mine = all().filter(inReplan);
  var left = mine.filter(function (t) { return !(t.day >= S.today); }).length;
  var html = '<div class="listwrap replan"><div>';
  html += '<div class="listbar"><b class="rptitle">Replan the rest of the week</b><button class="btn" data-act="replanclear" title="Take this list\'s tasks off their days (fixed times stay)">Clear and start over</button>' +
    (dow(S.today) >= 1 && dow(S.today) <= 5 ? '<label class="rpwk"><input type="checkbox" data-act="replanwk"' + (S.replanWk ? ' checked' : '') + '> Include weekend</label>' : '') +
    '<button class="btn pri" data-act="replanclose">Done</button></div>';
  html += '<p class="rpnote">' + mine.length + ' task' + (mine.length === 1 ? '' : 's') + ' in ' + esc(LISTS[S.list]) + (left ? ' · <b>' + left + ' without a day</b>' : '') + '. Placed ones are dimmed. What you leave without a day stays in the list.</p>';
  var musts = mine.filter(function (t) { return t.must; });
  if (musts.length) html += '<div class="rpmust"><h4>Must do · place these first</h4><ul class="tasks">' + musts.map(function (t) { return row(t, 0); }).join('') + '</ul></div>';
  (function walk(parent, depth, level) {
    var items = sortedKids(S.list, parent);
    items = items.filter(function (t) { return t.kind !== 'category'; }).concat(items.filter(function (t) { return t.kind === 'category'; }));
    items.forEach(function (t) {
      if (t.kind === 'category') {
        if (!hasMatch(t.id)) return;
        html += '<div class="cat d' + Math.min(depth, 3) + '" data-drop="cat" data-cat="' + t.id + '"' + ccStyle(catColor(t)) + '><div class="bh"><span class="rpcat">' + esc(t.text) + '</span></div><ul class="tasks">';
        walk(t.id, depth + 1, 0);
        html += '</ul></div>';
      } else if (t.kind === 'header') {
        if (hasMatch(t.id)) { html += '<li class="hdr">' + esc(t.text) + '</li>'; walk(t.id, depth, level); }
      } else if (t.kind === 'task') {
        if (inReplan(t) && !t.must) html += row(t, level);
        walk(t.id, depth, level + 1);
      }
    });
  })('', 0, 0);
  if (!mine.length) html += '<div class="empty">No unfinished tasks in this list for the rest of the week.</div>';
  html += '</div>' + replanColumns() + '</div>';
  return html;
}
// Same narrow column of day boxes as the normal Lists view, but only the days left this week.
function replanColumns() {
  var w = dow(S.today), days = [], d = S.today, end = weekEndDay();
  var weekday = w >= 1 && w <= 5;
  while (d <= (weekday ? addDays(S.today, 5 - w) : end)) { days.push(d); d = addDays(d, 1); }
  var cols = days.map(function (d) { return { day: d, kind: 'day', title: shortDate(d), days: [d] }; });
  if (weekday && S.replanWk) cols.push({ day: addDays(S.today, 6 - w), kind: 'weekend', title: 'Weekend', days: [addDays(S.today, 6 - w), end] });
  var html = '<div class="dropcol"><h4>Drop on a day</h4>';
  cols.forEach(function (c) {
    var on = function (t) { return c.days.some(function (x) { return onDay(t, x); }); };
    // This list's tasks; the calendar's events (and old fixed times) are shown above them (patch 24)
    var ts = all().filter(function (t) { return t.state !== 'done' && on(t) && isTask(t) && (t.list === S.list || t.time); })
      .sort(function (a, b) { return (a.time ? 0 : 1) - (b.time ? 0 : 1) || (a.time < b.time ? -1 : a.time > b.time ? 1 : 0) || (a.must ? 0 : 1) - (b.must ? 0 : 1); });
    var n = ts.filter(function (t) { return isTask(t) && !t.time; }).length;
    html += '<div class="dbox' + (c.day === S.today ? ' today' : '') + '" data-drop="' + c.kind + '" data-day="' + c.day + '"><b>' + c.title + '<em>' + n + '</em></b>' +
      (function () { var h = c.days.map(function (x) { return CAL.chips(x); }).join(''); return h ? '<div class="c-cal">' + h + '</div>' : ''; })() +
      ts.slice(0, 3).map(function (t) { return '<span' + (t.must ? ' class="m"' : '') + '>' + (t.time ? timeText(t.time) + ' ' : '') + esc(t.text) + '</span>'; }).join('') +
      (ts.length > 3 ? '<span>+' + (ts.length - 3) + ' more</span>' : '') + '</div>';
  });
  return html + '<div class="dbox" data-drop="day" data-day="' + addDays(end, 1) + '"><b>Next Monday<em></em></b></div><div class="dbox" data-drop="day" data-day=""><b>No date<em></em></b></div></div>';
}

// ---- Lists view (outline on the left, day boxes on the right) -----------------------
// ---- The Repeating page (rev3e, 30 Dec 2026) ----------------------------------------
// Lists the rows of the Recurring tab: each repeating task with its rule and next date, with
// Edit, Pause/Resume and Delete, and "+ New". Saved straight to the Recurring tab (app.gs).
var RP_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
function rpRule(r) {
  var v = String(r.value || '').trim(), n = parseInt(v, 10) || 1;
  if (r.repeat === 'days') return n === 1 ? 'Every day' : 'Every ' + n + ' days';
  if (r.repeat === 'weekly') return 'Every ' + (v ? v.charAt(0).toUpperCase() + v.slice(1).toLowerCase() : '?');
  if (r.repeat === 'monthly') return 'On the ' + v + '. each month';
  if (r.repeat === 'months') return n === 12 ? 'Once a year' : n === 1 ? 'Every month' : 'Every ' + n + ' months';
  return r.repeat || '?';
}
function rpLoad() {
  S.rp = { loading: true, rows: [], ready: true, edit: null };
  google.script.run.withSuccessHandler(function (d) { S.rp = { rows: d.rows || [], ready: d.ready, edit: null }; if (S.view === 'repeating') render(); })
    .withFailureHandler(function (e) { S.rp = { rows: [], ready: true, edit: null, err: e.message }; if (S.view === 'repeating') render(); }).api_getRecurring();
}
function repeatingView() {
  if (!S.rp) rpLoad();
  var rp = S.rp;
  if (rp.loading) return '<p class="meta">Loading your repeating tasks…</p>';
  if (rp.err) return '<div class="warnline">Couldn\'t load the repeating tasks (' + esc(rp.err) + '). <button class="btn" data-rp="reload">Try again</button></div>';
  if (!rp.ready) return '<div class="warnline">This page needs a one-time setup: run setupApp once in the hub\'s Apps Script editor, then reload.</div>';
  var h = '<div class="listbar"><button class="btn pri" data-rp="new">+ New repeating task</button><button class="btn" data-act="view" data-v="lists">Back to Lists</button></div>';
  if (rp.edit === 'new') h += rpForm(null);
  var rows = rp.rows.slice().sort(function (a, b) { return ((a.paused ? 1 : 0) - (b.paused ? 1 : 0)) || (String(a['next date'] || '9999') < String(b['next date'] || '9999') ? -1 : 1); });
  h += '<div class="rp-list">' + (rows.length ? rows.map(function (r) {
    if (rp.edit === r.id) return rpForm(r);
    var where = [LISTS[r.list] && r.list !== 'main' ? LISTS[r.list] : '', r.category].filter(Boolean).join(' › ');
    return '<div class="rp-row' + (r.paused ? ' paused' : '') + '"><div><b>' + esc(r.task) + '</b><div class="meta">' + esc(rpRule(r)) +
      (r.paused ? ' · paused' : r['next date'] ? ' · next ' + esc(shortDate(r['next date'])) : '') + (where ? ' · ' + esc(where) : '') + '</div></div>' +
      '<div class="rp-btns"><button class="btn" data-rp="edit" data-id="' + esc(r.id) + '">Edit</button><button class="btn" data-rp="pause" data-id="' + esc(r.id) + '">' + (r.paused ? 'Resume' : 'Pause') + '</button><button class="btn" data-rp="del" data-id="' + esc(r.id) + '">Delete</button></div></div>';
  }).join('') : '<p class="meta">No repeating tasks yet.</p>') + '</div>';
  return h + '<p class="meta">Pausing stops new copies; tasks already on the board stay. Changes are saved in the Recurring tab of the hub sheet.</p>';
}
function rpForm(r) {
  r = r || { id: '', task: '', repeat: 'weekly', value: 'friday', 'next date': '', list: '', category: '' };
  var rep = r.repeat || 'weekly';
  var cats = categories('main').concat(categories('weekend')).concat(categories('ideas')).map(function (c) { return c.t.text; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
  return '<form class="rp-form" data-rpform="' + esc(r.id) + '"><label>Task<input id="rp_task" value="' + esc(r.task) + '" maxlength="300" required></label>' +
    '<div class="rp-fr"><label>Repeats<select id="rp_rep">' + [['days', 'Every few days'], ['weekly', 'Every week'], ['monthly', 'Every month on a date'], ['months', 'Every few months']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === rep ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
    '<label id="rp_vl">' + rpValueField(rep, r.value) + '</label>' +
    '<label>Next date' + dIn('id="rp_next"', r['next date'], 'empty = worked out from the rule') + '</label></div>' +
    '<div class="rp-fr"><label>List<select id="rp_list">' + [['', 'Main to-do list'], ['weekend', 'Weekend list'], ['ideas', 'Ideas']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === (r.list === 'main' ? '' : r.list || '') ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
    '<label>Category (optional)<input id="rp_cat" list="rp_cats" value="' + esc(r.category) + '"><datalist id="rp_cats">' + cats.map(function (c) { return '<option value="' + esc(c) + '">'; }).join('') + '</datalist></label></div>' +
    '<div class="rp-btns"><button class="btn pri" type="submit">Save</button><button class="btn" type="button" data-rp="cancel">Cancel</button></div></form>';
}
function rpValueField(rep, v) {
  if (rep === 'weekly') return 'On<select id="rp_val">' + RP_DAYS.map(function (d) { return '<option value="' + d + '"' + (String(v || '').toLowerCase().slice(0, 3) === d.slice(0, 3) ? ' selected' : '') + '>' + d.charAt(0).toUpperCase() + d.slice(1) + '</option>'; }).join('') + '</select>';
  if (rep === 'monthly') return 'Day of the month<input id="rp_val" type="number" min="1" max="31" value="' + esc(v || 1) + '">';
  return (rep === 'days' ? 'Number of days' : 'Number of months (12 = once a year)') + '<input id="rp_val" type="number" min="1" max="999" value="' + esc(v || 1) + '">';
}
function rpSave(item) {
  setSave('Saving…');
  google.script.run.withSuccessHandler(function (rec) {
    var i = S.rp.rows.map(function (x) { return x.id; }).indexOf(rec.id);
    if (i === -1) S.rp.rows.push(rec); else S.rp.rows[i] = Object.assign({}, S.rp.rows[i], rec);
    S.rp.edit = null; setSave('Saved'); render();
  }).withFailureHandler(function (e) { setSave('Couldn\'t save: ' + e.message, true); }).api_saveRecurring(item);
}
document.addEventListener('click', function (e) {
  var el = e.target.closest('[data-rp]'); if (!el || !S.rp) return;
  e.preventDefault();
  var a = el.dataset.rp, r = S.rp.rows.filter(function (x) { return x.id === el.dataset.id; })[0];
  if (a === 'reload') { S.rp = null; render(); }
  else if (a === 'new') { S.rp.edit = 'new'; render(); var f = $('rp_task'); if (f) f.focus(); }
  else if (a === 'edit') { S.rp.edit = r.id; render(); }
  else if (a === 'cancel') { S.rp.edit = null; render(); }
  else if (a === 'pause' && r) rpSave(Object.assign({}, r, { paused: r.paused ? '' : 'yes' }));
  else if (a === 'del' && r && confirm('Delete the repeating task "' + r.task + '"? Tasks already on the board stay.')) {
    google.script.run.withSuccessHandler(function () { S.rp.rows = S.rp.rows.filter(function (x) { return x.id !== r.id; }); setSave('Deleted'); render(); })
      .withFailureHandler(function (err) { setSave('Couldn\'t delete: ' + err.message, true); }).api_deleteRecurring(r.id);
  }
});
document.addEventListener('change', function (e) { if (e.target.id === 'rp_rep') $('rp_vl').innerHTML = rpValueField(e.target.value, ''); });
document.addEventListener('submit', function (e) {
  var f = e.target.closest('[data-rpform]'); if (!f) return;
  e.preventDefault();
  var next = readD('rp_next'); if (next === null) return;
  var old = S.rp.rows.filter(function (x) { return x.id === f.dataset.rpform; })[0] || {};
  rpSave(Object.assign({}, old, { id: f.dataset.rpform, task: $('rp_task').value.trim(), repeat: $('rp_rep').value, value: $('rp_val').value, 'next date': next, list: $('rp_list').value, category: $('rp_cat').value.trim() }));
});

// Open tasks whose chain of parents doesn't lead to a list (a missing parent, or a parent loop).
function lostTasks() {
  var ok = {};
  Object.keys(LISTS).forEach(function (l) { (function walk(p, g) { if (g > 30) return; kids(l, p).forEach(function (t) { if (!ok[t.id]) { ok[t.id] = true; walk(t.id, g + 1); } }); })('', 0); });
  return all().filter(function (t) { return !ok[t.id] && isTaskAll(t) && t.state !== 'done' && !t.work_of; });
}
function listView() {
  if (S.replan) return replanView();
  if (S.hiddenPg) return hiddenView();
  var folded = json(store('folded'), {}) || {};
  var html = '<div class="listwrap' + (S.plan ? ' plan' : '') + '"><div>';
  html += '<div class="listbar"><button class="btn" data-act="addcat" data-p="">+ Category</button><button class="btn" data-act="toggledone">' + (S.showDone ? 'Hide done' : 'Show done') + '</button>' +
    '<button class="btn" data-act="foldall">Fold all</button><button class="btn" data-act="openall">Open all</button>' +
    '<button class="btn' + (S.plan ? ' pri' : '') + '" data-act="plan">' + (S.plan ? 'Close plan mode' : 'Plan the week') + '</button>' +
    '<button class="btn" data-act="replan" title="Only this list\'s tasks for the rest of this week, with the days left">Replan week</button>' +
    '<button class="btn" data-act="hiddenpg">Hidden (' + hiddenTop(S.list).length + ')</button>' +
    '<button class="btn" data-act="repeating" title="Your repeating tasks: see, pause and change them">Repeating</button></div>';
  // Tasks that can't be reached from a list (a missing parent or a loop) are shown first (rev3e), so they can be dragged back.
  var lost = lostTasks().filter(function (t) { return t.list === S.list; });
  if (lost.length) html += '<div class="lostbox"><h3>These tasks lost their place</h3><span class="meta">Drag each one onto a category or task where it belongs.</span><ul class="tasks">' +
    lost.map(function (t) { return taskRow(t, 0, { showDay: true }); }).join('') + '</ul></div>';
  (function walk(parent, depth, level) {
    // A category's own tasks and labels come first, right under its heading; its subcategories after them
    // (otherwise the own tasks were drawn below the last subcategory and looked like they belonged to it).
    var items = sortedKids(S.list, parent);
    items = items.filter(function (t) { return t.kind !== 'category'; }).concat(items.filter(function (t) { return t.kind === 'category'; }));
    items.forEach(function (t) {
      if (t.kind === 'category') {
        var open = openCount(t.id);
        html += '<div class="cat d' + Math.min(depth, 3) + (folded[t.id] ? ' folded' : '') + '" id="c_' + t.id + '" data-drop="cat" data-cat="' + t.id + '"' + ccStyle(catColor(t)) + '>' +
          '<div class="bh" draggable="true" data-id="' + t.id + '"><button class="fold" data-act="fold" data-id="' + t.id + '" aria-expanded="' + (folded[t.id] ? 'false' : 'true') + '"><span class="car">▾</span><span>' + esc(t.text) + '</span><span class="cnt2">' + open + ' open</span></button>' +
          (t.sort && t.sort !== 'own' && SORTS[t.sort] ? '<span class="cnt2">· sorted by ' + SORTS[t.sort] + '</span>' : '') +
          '<span class="ctl"><button data-act="addtask" data-p="' + t.id + '">+ task</button><button data-act="addcat" data-p="' + t.id + '">+ sub</button><button data-act="addhdr" data-p="' + t.id + '">+ label</button><button data-act="menu" data-id="' + t.id + '">⋯</button></span></div><ul class="tasks">';
        walk(t.id, depth + 1, 0);
        html += '</ul><div class="addline" hidden id="al_' + t.id + '"><input data-addto="' + t.id + '" placeholder="New task in ' + esc(t.text) + ', Enter to add"></div></div>';
      } else if (t.kind === 'header') {
        html += '<li class="hdr" data-drop="cat" data-cat="' + t.id + '">' + esc(t.text) + '<button class="more" data-act="addtask" data-p="' + t.id + '">+ task</button><button class="more" data-act="menu" data-id="' + t.id + '">⋯</button></li>';
        walk(t.id, depth, level);
        html += '<div class="addline" hidden id="al_' + t.id + '"><input data-addto="' + t.id + '" placeholder="New task under ' + esc(t.text) + '"></div>';
      } else if (t.kind === 'task' || t.kind === 'event') {
        // A done task is hidden, unless something under it is still open (rev3e): then it shows, with its open subtasks.
        if (t.state === 'done' && !S.showDone && !descendants(t.id).some(function (d) { var x = S.tasks[d]; return x && isTaskAll(x) && x.state !== 'done'; })) return;
        if (t.work_of) return;   // "work on" sessions only show on their days
        if (hid(t)) return;      // hidden until its show date (see the Hidden page)
        html += taskRow(t, level, { showDay: true, showNote: false });
        walk(t.id, depth, level + 1);
      }
    });
  })('', 0, 0);
  html += '</div>';
  html += S.plan ? planColumns() : dropColumn();
  return html + '</div>';
}

// Hidden tasks of a list (patch 25): the ones hidden themselves (their subtasks come along under them), soonest first.
function hiddenTop(list) {
  return all().filter(function (t) { var p = S.tasks[t.parent]; return t.list === list && t.kind === 'task' && t.hidden === 'yes' && t.state !== 'done' && hid(t) && !t.work_of && !(p && p.kind === 'task' && hid(p)); })
    .sort(function (a, b) { var x = showFrom(a) || '9999', y = showFrom(b) || '9999'; return x < y ? -1 : x > y ? 1 : Number(a.pos) - Number(b.pos); });
}
// The Hidden page (Lists → Hidden): every hidden task of this list, with when it shows up.
function hiddenView() {
  var ts = hiddenTop(S.list);
  var html = '<div class="listwrap"><div><div class="listbar"><button class="btn" data-act="hiddenpg">Back to ' + esc(LISTS[S.list]) + '</button></div>' +
    '<h3 class="hidh">Hidden tasks</h3>';
  if (!ts.length) html += '<p class="empty">No hidden tasks in this list. Use "Hide until relevant" in a task\'s ⋯ menu to hide one.</p>';
  ts.forEach(function (t) {
    var sf = showFrom(t);
    html += '<div class="hidrow"><div class="hidmeta"><span>' + (sf ? 'Shows from ' + esc(shortDate(sf)) : 'Hidden until you show it') + '</span>' +
      '<button class="linkbtn" data-act="unhide" data-id="' + t.id + '">Show now</button></div><ul class="tasks">' + taskRow(t, 0, { showDay: true, showPath: true, showNote: false });
    (function subs(pid, level) { kids(t.list, pid).forEach(function (k) { if (k.kind !== 'task' || (k.state === 'done' && !S.showDone)) return; html += taskRow(k, level, { showDay: true }); subs(k.id, level + 1); }); })(t.id, 1);
    html += '</ul></div>';
  });
  return html + '</div></div>';
}

// Day boxes to drop onto: this week (from the day you're on) and next week's Monday
function dropColumn() {
  var mon = mondayOf(S.date);
  var html = '<div class="dropcol"><h4>Drop on a day</h4>';
  for (var i = 0; i < 7; i++) {
    var d = addDays(mon, i);
    var ts = all().filter(function (t) { return isTask(t) && onDay(t, d) && t.state !== 'done'; });
    html += '<div class="dbox' + (d === S.today ? ' today' : '') + '" data-drop="day" data-day="' + d + '"><b>' + shortDate(d) + '<em>' + ts.length + '</em></b>' + ts.slice(0, 3).map(function (t) { return '<span>' + esc(t.text) + '</span>'; }).join('') + '</div>';
  }
  return html + '<div class="dbox" data-drop="day" data-day="' + addDays(mon, 7) + '"><b>Next Monday<em></em></b></div><div class="dbox" data-drop="day" data-day=""><b>No date<em></em></b></div></div>';
}

// Plan mode: five full weekday columns next to the list (drag tasks across)
function planColumns() {
  if (!S.planMon) S.planMon = dow(S.today) >= 1 && dow(S.today) <= 5 ? mondayOf(S.today) : nextWeekday(1);
  var mon = S.planMon;
  var html = '<div class="plancol"><div class="planhead"><button class="iconbtn" data-act="planprev" aria-label="Previous week">‹</button><b>Week ' + isoWeek(mon) + ' · ' + shortDate(mon) + ' – ' + shortDate(addDays(mon, 4)) + '</b><button class="iconbtn" data-act="plannext" aria-label="Next week">›</button></div><div class="plancols">';
  for (var i = 0; i < 5; i++) {
    var d = addDays(mon, i);
    var ts = all().filter(function (t) { return isTask(t) && onDay(t, d) && t.state !== 'done'; })
      .sort(function (a, b) { return (a.kind === 'event' ? 0 : 1) - (b.kind === 'event' ? 0 : 1) || (a.time < b.time ? -1 : 1); });
    var musts = ts.filter(function (t) { return t.must; }).length;
    html += '<div class="pcol' + (d === S.today ? ' today' : '') + '" data-drop="day" data-day="' + d + '"><h3 data-act="goday" data-d="' + d + '">' + shortDate(d) + '<em>' + ts.filter(isTask).length + ' tasks' + (musts ? ' · ' + musts + ' must' : '') + '</em></h3>' + CAL.stack(d) +
      ts.map(function (t) { var n = colorOf(t), bk = t.day !== d; return '<div class="wt' + (t.must ? ' must' : '') + (t.kind === 'event' ? ' ev' : '') + (bk ? ' bk' : '') + '" draggable="' + (bk ? 'false' : 'true') + '" data-id="' + t.id + '" data-act="menu"' + (bk ? ' title="Backup day: only if not done ' + esc(shortDate(t.day)) + '"' : '') + (n ? ' style="border-left:3px solid var(--t' + n + 't)"' : '') + '>' + (t.time ? timeText(t.time) + ' ' : '') + esc(t.text) + (bk ? ' (backup)' : '') + '</div>'; }).join('') + '</div>';
  }
  return html + '</div><div class="planextra"><div class="dbox" data-drop="weekend" data-day="' + addDays(mon, 5) + '"><b>Weekend<em></em></b></div><div class="dbox" data-drop="day" data-day="' + addDays(mon, 7) + '"><b>Next Monday<em></em></b></div><div class="dbox" data-drop="day" data-day=""><b>No date<em></em></b></div></div></div>';
}

// ---- Stats (done per week, per category, per tag, per weekday) --------------------------
function statsView() {
  if (S.archive === null) { loadArchive(); return '<div class="loading">Loading the archive…</div>'; }
  var seen = {}, done = [];
  all().concat(S.archive).forEach(function (t) {
    if (seen[t.id] || t.kind === 'category' || t.kind === 'header' || !t.done_at) return;
    if (S.tasks[t.id] && S.tasks[t.id].state !== 'done') return;
    seen[t.id] = true; done.push(t);
  });
  var byId = {}; S.archive.forEach(function (t) { byId[t.id] = t; }); all().forEach(function (t) { byId[t.id] = t; });
  function top(t) { var p = byId[t.parent], c = null, g = 0; while (p && g++ < 20) { if (p.kind === 'category') c = p; p = byId[p.parent]; } return c; }
  var thisMon = mondayOf(S.today), weeks = [];
  for (var i = 7; i >= 0; i--) weeks.push(addDays(thisMon, -7 * i));
  var perWeek = weeks.map(function () { return 0; });
  var since4 = addDays(thisMon, -21), since8 = weeks[0];
  var cats = {}, tags = {}, wd = [0, 0, 0, 0, 0, 0, 0];
  done.forEach(function (t) {
    var d = String(t.done_at).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    var wi = weeks.indexOf(mondayOf(d)); if (wi !== -1) perWeek[wi]++;
    if (d >= since8) wd[(dow(d) + 6) % 7]++;
    if (d >= since4) {
      var c = top(t), name = c ? c.text : 'No category';
      cats[name] = (cats[name] || 0) + 1;
      tagsOf(t).forEach(function (x) { var k = x.toLowerCase(); tags[k] = (tags[k] || 0) + 1; });
    }
  });
  var full = perWeek.slice(0, 7), avg = full.reduce(function (a, b) { return a + b; }, 0) / 7, best = Math.max.apply(null, full.concat([0]));
  function hbars(obj, limit, keepOrder) {
    var rows = Object.keys(obj).map(function (k) { return [k, obj[k]]; });
    if (!keepOrder) rows.sort(function (a, b) { return b[1] - a[1]; });
    rows = rows.slice(0, limit);
    if (!rows.length) return '<div class="empty">Nothing done yet in this period.</div>';
    var mx = Math.max.apply(null, rows.map(function (r) { return r[1]; }).concat([1]));
    return '<div class="hbars">' + rows.map(function (r) { return '<div class="hb" title="' + esc(r[0]) + ': ' + r[1] + ' done"><span>' + esc(r[0]) + '</span><div><i style="width:' + (r[1] / mx * 100) + '%"></i></div><b>' + r[1] + '</b></div>'; }).join('') + '</div>';
  }
  var mxW = Math.max.apply(null, perWeek.concat([1]));
  var html = '<div class="stats">' +
    '<div class="tiles"><div class="tile"><b>' + perWeek[7] + '</b><span>done this week</span></div><div class="tile"><b>' + perWeek[6] + '</b><span>done last week</span></div>' +
    '<div class="tile"><b>' + (Math.round(avg * 10) / 10) + '</b><span>per week (last 7 weeks)</span></div><div class="tile"><b>' + best + '</b><span>best week (last 7 weeks)</span></div></div>' +
    '<section><h3>Done per week</h3><div class="vbars">' + perWeek.map(function (n, i) { return '<div class="vb' + (i === 7 ? ' now' : '') + '" title="Week ' + isoWeek(weeks[i]) + ': ' + n + ' done' + (i === 7 ? ' so far' : '') + '"><b>' + n + '</b><i style="height:' + (n / mxW * 130) + 'px"></i></div>'; }).join('') + '</div>' +
    '<div class="vlabels">' + weeks.map(function (w, i) { return '<span>' + (i === 7 ? 'This week' : 'W' + isoWeek(w)) + '</span>'; }).join('') + '</div></section>' +
    '<div class="two"><section><h3>By category (last 4 weeks)</h3>' + hbars(cats, 10) + '</section><section><h3>By tag (last 4 weeks)</h3>' + hbars(tags, 10) + '</section></div>' +
    '<section><h3>By weekday (last 8 weeks)</h3>' + hbars({ Monday: wd[0], Tuesday: wd[1], Wednesday: wd[2], Thursday: wd[3], Friday: wd[4], Saturday: wd[5], Sunday: wd[6] }, 7, true) + '</section>' +
    '<p class="meta">Counts tasks ticked off, including the Done archive. Subtasks count as tasks too.</p></div>';
  return html;
}

// ---- Categories view (status pills, next step, last moved) ---------------------------
function catView() {
  var pills = String(S.settings.pills || 'Moving, Behind, Waiting, Quiet, Paused').split(',').map(function (x) { return x.trim(); });
  var html = '<div class="cats"><div class="catrow head"><span>Category</span><span>Status</span><span>Next step</span><span>Last moved</span><span>Keep going (days)</span></div>';
  ['main', 'weekend'].forEach(function (l) {
    categories(l).filter(function (c) { return c.depth <= 1; }).forEach(function (c) {
      var t = c.t, ids = descendants(t.id), last = '', open = 0;
      ids.forEach(function (id) { var x = S.tasks[id]; if (!x || !isTask(x)) return; if (x.updated > last) last = x.updated; if (x.state !== 'done') open++; });
      var lastDay = last.slice(0, 10), days = lastDay ? Math.round((pd(S.today) - pd(lastDay)) / 864e5) : null;
      var keep = Number(t.keep_days || 0);
      var warn = keep > 0 && (open === 0 ? 'No open tasks' : (days === null || days > keep ? 'Nothing moved for ' + (days === null ? 'a while' : days + ' days') : ''));
      var pi = pills.indexOf(t.status);
      html += '<div class="catrow' + (c.depth ? ' sub' : '') + '"><span>' + esc(t.text) + (l === 'weekend' && !c.depth ? ' <span class="meta">weekend</span>' : '') + '</span>' +
        '<span><button class="pill ' + (pi === -1 ? 'pn' : 'p' + Math.min(pi, 4)) + '" data-act="pill" data-id="' + t.id + '">' + esc(t.status || 'Set') + '</button></span>' +
        '<span><input data-field="next" data-id="' + t.id + '" value="' + esc(t.next) + '" placeholder="Next step"></span>' +
        '<span class="' + (warn ? 'warnline' : 'meta') + '">' + (warn ? esc(warn) : (lastDay ? (days === 0 ? 'Today' : days === 1 ? 'Yesterday' : days + ' days ago') : '–')) + '</span>' +
        '<span><input data-field="keep_days" data-id="' + t.id + '" value="' + esc(t.keep_days) + '" placeholder="–" inputmode="numeric"></span></div>';
    });
  });
  return html + '</div>';
}

// ---- Settings view -----------------------------------------------------------------
var SHORTCUT_NAMES = { newTask: 'New task', today: 'Go to today', prev: 'Previous day', next: 'Next day', week: 'Week view', lists: 'Lists view', weekend: 'Weekend view', categories: 'Categories view', stats: 'Stats view', search: 'Search', print: 'Print today',
  navDown: 'Next task', navUp: 'Previous task', tick: 'Tick off (picked task)', start: 'Started on/off', must: 'Must do on/off', defer: 'Move to tomorrow', edit: 'Edit text', details: 'Open details', menu: 'Open the ⋯ menu' };
// Choices in Settings → Look (the colour dot shows the dark-mode colour).
var LOOK = {
  accent: { label: 'Accent colour', opts: [['orange', 'Orange', '#F0954F'], ['burgundy', 'Burgundy', '#E07A8C'], ['jade', 'Jade', '#6FC2A4'], ['khaki', 'Khaki', '#CDBA7A'], ['plum', 'Plum', '#C29AD8'], ['blue', 'Blue', '#8FB0F0']] },
  must_color: { label: 'Must-do colour', opts: [['orange', 'Orange', '#F5A86A'], ['burgundy', 'Burgundy', '#F08FA0'], ['gold', 'Gold', '#E6C66E'], ['ink', 'Bold only', '']] },
  density: { label: 'Spacing', opts: [['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy']] },
  texture: { label: 'Background texture', opts: [['none', 'None'], ['dots', 'Dots'], ['lines', 'Fine lines'], ['grain', 'Grain']] },
  celebrate: { label: 'When you tick off', opts: [['all', 'Gentle + confetti'], ['soft', 'Gentle only'], ['off', 'Nothing']] }
};
var LOOK_DEFAULT = { accent: 'orange', must_color: 'orange', density: 'normal', texture: 'none', celebrate: 'all' };
function settingsView() {
  var sc = shortcuts(), colors = json(S.settings.tag_colors, {});
  var tags = {};
  all().forEach(function (t) { shownTags(t).forEach(function (x) { tags[x.toLowerCase()] = true; }); });
  Object.keys(colors).forEach(function (k) { tags[k] = true; });
  return '<div class="settings">' +
    '<section><h3>Look</h3><div class="srow"><label>Mode</label><button class="btn" data-act="mode">' + (S.settings.theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode') + '</button></div>' +
    Object.keys(LOOK).map(function (k) {
      var cur = S.settings[k] || LOOK_DEFAULT[k];
      return '<div class="srow"><label>' + LOOK[k].label + '</label><span class="look">' + LOOK[k].opts.map(function (o) {
        return '<button class="' + (cur === o[0] ? 'on' : '') + '" data-look="' + k + '" data-v="' + o[0] + '">' + (o[2] ? '<i style="background:' + o[2] + '"></i>' : '') + o[1] + '</button>';
      }).join('') + '</span></div>';
    }).join('') + '</section>' +
    '<section><h3>Day view</h3><div class="srow"><label for="s_break">Break tasks shown</label><input type="number" id="s_break" min="0" max="10" value="' + esc(S.settings.break_count || 3) + '" data-setting="break_count"></div>' +
    '<div class="srow"><label for="s_pills">Status pill names</label><input type="text" id="s_pills" style="flex:1" value="' + esc(S.settings.pills || '') + '" data-setting="pills"></div>' +
    '<div class="srow"><label for="s_arr">Sources that go to the tray</label><input type="text" id="s_arr" style="flex:1" value="' + esc(S.settings.arrival_sources || '') + '" data-setting="arrival_sources"></div>' +
    '<div class="srow"><label>Guidance texts</label><button class="btn" data-act="guidance">' + (guide() ? 'On · turn off' : 'Off · turn on') + '</button></div></section>' +
    // Block order: the standard order of the category blocks in the day view
    '<section><h3>Block order (day view)</h3>' + categories('main').filter(function (c) { return c.depth === 0; }).map(function (c, i, arr) {
      return '<div class="bo-row"><span>' + esc(c.t.text) + '</span><button class="btn" data-act="bo" data-id="' + c.t.id + '" data-dir="-1"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move up">↑</button><button class="btn" data-act="bo" data-id="' + c.t.id + '" data-dir="1"' + (i === arr.length - 1 ? ' disabled' : '') + ' aria-label="Move down">↓</button></div>';
    }).join('') + '</section>' +
    '<section><h3>Tag colours</h3>' + Object.keys(tags).sort().map(function (k) {
      var c = colors[k] || tagColor(k);
      return '<div class="srow"><label><span class="tag g' + c + '">' + esc(k) + '</span></label><span class="swatches">' + [1, 2, 3, 4, 5, 6].map(function (n) { return '<button class="g' + n + (n === c ? ' on' : '') + '" data-act="tagcolor" data-tag="' + esc(k) + '" data-n="' + n + '" aria-label="Colour ' + n + '"></button>'; }).join('') + '</span></div>';
    }).join('') + '</section>' +
    '<section><h3>Keyboard shortcuts</h3>' + Object.keys(SHORTCUT_NAMES).map(function (k) {
      return '<div class="srow"><label>' + SHORTCUT_NAMES[k] + '</label><button class="keycap' + (S.waitKey === k ? ' wait' : '') + '" data-act="setkey" data-k="' + k + '">' + (S.waitKey === k ? 'Press a key…' : esc(sc[k] || '–')) + '</button></div>';
    }).join('') +
    (guide() ? '<div class="srow"><label>Always</label><span class="meta">Ctrl+Z undo · Alt+click a circle: started · ↓/↑ also move between tasks once one is picked · Esc closes menus · Ctrl/Cmd-click selects several tasks · Shift+click selects a range</span></div>' : '') + '</section>' +
    CAL.settingsHtml() +
    // Download backup: the whole Hub sheet as an Excel file (remote.gs makes it).
    '<section><h3>Backup</h3><div class="srow"><label>Your tasks as an Excel file</label><button class="btn" data-act="dlbackup"' + (S.dlBusy ? ' disabled' : '') + '>' + (S.dlBusy ? 'Making the file…' : 'Download backup') + '</button></div>' +
      '<div class="srow"><label></label><span class="meta">Saved in your browser\'s download folder. The calendar is not included.</span></div></section>' +
    // This device (rev3e): the offline copy, and (GitHub Pages version) forget everything on this device.
    '<section><h3>This device</h3><div class="srow"><label>Offline copy</label><button class="btn" data-act="offlinetog">' + (offlineOn() ? 'On · turn off' : 'Off · turn on') + '</button></div>' +
      '<div class="srow"><label></label><span class="meta">' + (offlineOn() ? 'A copy of your board is kept in this browser, so it opens and works without a connection. Changes made offline are saved when you\'re back online.' : 'No copy is kept in this browser. The board needs a connection to open. Changes not saved yet are still kept until they are saved.') + '</span></div>' +
    (window.TB_REMOTE ? '<div class="srow"><label>Connection</label><button class="btn" data-act="forget">Forget everything on this device</button></div>' +
      '<div class="srow"><label></label><span class="meta">Removes the hub link, the app key, the calendar link and key, and the copy of your board from this browser, so this device can no longer open your tasks or your calendar. Use it on a shared or borrowed computer. To connect again you need the links and keys.</span></div>' : '') + '</section>' +
    '</div>';
}
// Download backup: saves any waiting changes first, then gets the Excel file from the hub and
// hands it to the browser as a normal download.
function downloadBackup(tries) {
  tries = tries || 0;
  if (!tries) { if (S.dlBusy) return; S.dlBusy = true; if (S.view === 'settings') render(); }
  function end(msg, err) { S.dlBusy = false; setSave(msg, err); if (S.view === 'settings') { render(); setSave(msg, err); } }
  // Changes not saved yet: save them and look again in a second (gives up after 20 seconds).
  if (!quiet()) {
    if (tries >= 20) { end('No backup made: your last changes aren\'t saved yet', true); return; }
    if (!S.saving) flush();
    setTimeout(function () { downloadBackup(tries + 1); }, 1000);
    return;
  }
  setSave('Making the backup…');
  google.script.run.withSuccessHandler(function (f) {
    try {
      saveB64File(f.name, f.data);
      end('Backup downloaded');
    } catch (e) { end('Couldn\'t save the backup: ' + e.message, true); }
  }).withFailureHandler(function (e) { end('Couldn\'t make the backup: ' + e.message, true); }).api_downloadBackup();
}
// The file arrives as text (base64); turn it back into a real Excel file and download it.
function saveB64File(name, data) {
  var bin = atob(data), bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  var url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  var a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
}
function saveSetting(k, v) {
  S.settings[k] = String(v);
  google.script.run.withFailureHandler(function (e) { setSave('Couldn\'t save setting', true); }).api_saveSettings((function () { var o = {}; o[k] = String(v); return o; })());
}

// ---- Selection bar (several tasks at once) -----------------------------------------
function renderSel() {
  var ids = Object.keys(S.sel).filter(function (id) { return S.tasks[id]; });
  var bar = $('selbar');
  document.body.classList.toggle('selmode', !!S.selMode);
  bar.hidden = !ids.length && !S.selMode;
  if (bar.hidden) return;
  bar.innerHTML = '<b>' + ids.length + ' selected</b>' + (S.selMode ? '<button class="btn" data-act="selall">Select all</button>' : '') +
    (ids.length ? '<button class="btn" data-act="bulkmenu" title="Change details for all selected tasks">⋯ Edit all</button><button class="btn" data-act="bulkcat" title="Move all selected tasks to a category">Category</button>' : '') +
    '<button class="btn" data-act="bulk" data-to="today">Today</button><button class="btn" data-act="bulk" data-to="tomorrow">Tomorrow</button>' +
    '<button class="btn" data-act="bulk" data-to="mon">Next Monday</button><button class="btn" data-act="bulk" data-to="week">+1 week</button>' +
    '<button class="btn" data-act="bulk" data-to="wkthis">This weekend</button><button class="btn" data-act="bulk" data-to="wknext">Next weekend</button><button class="btn" data-act="bulk" data-to="">No date</button>' +
    dIn('id="bulkdate" data-ok="bulk" aria-label="Move to date"', '', 'Date') + '<button class="btn" data-dateok>OK</button><button class="btn" data-act="bulk" data-to="must">Must do</button>' +
    '<button class="btn" data-act="bulk" data-to="done">Done</button><button class="btn warn" data-act="bulk" data-to="delete">Delete</button><button class="linkbtn" data-act="clearsel">' + (S.selMode ? 'Cancel' : 'Clear') + '</button>';
}
// Select mode (phone): opened by a long-press on a task. Ends after a move, on Cancel, Esc or the phone's back swipe.
function startSelMode(id) {
  S.selMode = true; S.sel = {}; S.sel[id] = true;
  try { history.pushState({ tbSel: 1 }, ''); S.selPushed = true; } catch (err) { S.selPushed = false; }
  render();
}
function endSelMode(fromBack) {
  var was = S.selMode;
  S.selMode = false; S.sel = {};
  if (was && S.selPushed && !fromBack) { S.selPushed = false; try { history.back(); } catch (err) {} }
  S.selPushed = false;
  render();
}
window.addEventListener('popstate', function () { if (S.selMode) { S.selPushed = false; endSelMode(true); } });
// Select all: every open task shown in the current view (not the done list or break ideas).
function selectAllShown() {
  Array.prototype.forEach.call(document.querySelectorAll('.main .task[data-id]'), function (r) {
    if (r.closest('.donelist') || r.closest('.break') || r.dataset.s === 'done') return;
    S.sel[r.dataset.id] = true;
  });
  render();
}
function bulkTarget(to) {
  if (to === 'today') return S.today;
  if (to === 'tomorrow') return addDays(S.today, 1);
  if (to === 'mon') return nextWeekday(1);
  if (to === 'wkthis' || to === 'wknext') return weekendDay(to === 'wknext');
  if (to === 'week') return null;
  return to;
}
function renderHint() {
  var sc = shortcuts();
  var key = function (k) { return '<code>' + esc(k === 'ArrowLeft' ? '←' : k === 'ArrowRight' ? '→' : k || '–') + '</code>'; };
  var box = $('kbdhelp'); if (!box) return;
  box.innerHTML = '<b>Keys</b><table>' +
    '<tr><td>' + key(sc.newTask) + '</td><td>jump to quick add (when you\'re not typing)</td></tr>' +
    '<tr><td><code>Tab</code></td><td>pick the next #suggestion (Shift+Tab: back)</td></tr>' +
    '<tr><td>' + key(sc.prev) + ' ' + key(sc.next) + '</td><td>previous / next day</td></tr>' +
    '<tr><td><code>Ctrl+Z</code></td><td>undo the last change</td></tr>' +
    '<tr><td><code>Esc</code></td><td>close menus, clear the selection</td></tr></table>' +
    'All shortcuts can be changed in Settings.';
  renderQaCat();
}

// ---- The ⋯ menu (move, edit, tags, deadline, counter, subtask, delete) --------------
function openMenu(id, anchor) {
  closeMenu();
  var t = S.tasks[id]; if (!t) return;
  var m = document.createElement('div');
  m.className = 'menu'; m.id = 'menu';
  var isCat = t.kind === 'category' || t.kind === 'header';
  m.innerHTML = (isCat ? '' :
    // Top: "Done yesterday" (Done Friday on Sat–Mon), like the review card; only for tasks
    (t.kind === 'task' ? '<div class="row"><button class="btn" data-mact="doneprev" title="Ticked off as done on ' + esc(shortDate(prevWorkday())) + '">' + prevWorkdayLabel() + '</button></div>' : '') +
    '<div class="row"><button class="btn" data-mv="today">Today</button><button class="btn" data-mv="tomorrow">Tomorrow</button><button class="btn" data-mv="mon">Next Mon</button><button class="btn" data-mv="week">+1 week</button><button class="btn" data-mv="wkthis">This weekend</button><button class="btn" data-mv="wknext">Next weekend</button><button class="btn" data-mv="">No date</button></div>' +
    '<div class="two"><label>Day' + dIn('id="m_day"', t.day) + '</label>' + (t.kind === 'event' ? '<label>Starts (fixed time)<input type="time" id="m_time" value="' + esc(String(t.time).split('-')[0]) + '"></label>' : '<span></span>') + '</div>' +   // times only on old fixed times (patch 24)
    (t.kind === 'task' ? '<label>Backup days (only if not done by then)</label><input type="hidden" id="m_bk" value="' + esc(backups(t).join(',')) + '"><div class="bkchips" id="m_bkl">' + bkChips(backups(t)) + '</div>' +
      '<div class="row">' + dIn('id="m_bkd"', '') + '<button class="btn" data-mact="bkadd">Add backup day</button></div>' : '') +
    (t.kind === 'event' ? '<div class="two"><span></span><label>Ends (optional)<input type="time" id="m_end" value="' + esc(String(t.time).split('-')[1] || '') + '"></label></div>' : '')) +
    '<label>Text<textarea id="m_text" rows="2">' + esc(t.text) + '</textarea></label>' +
    (isCat ? '<label>' + (t.kind === 'category' ? 'Inside (parent category)' : 'Label inside') + '<select id="m_parent">' + (t.kind === 'category' ? '<option value="">(Top level)</option>' : '') +
      categories(t.list).filter(function (c) { return c.t.id !== t.id && descendants(t.id).indexOf(c.t.id) === -1; }).map(function (c) { return '<option value="' + c.t.id + '"' + (t.parent === c.t.id ? ' selected' : '') + '>' + '· '.repeat(c.depth) + esc(c.t.text) + '</option>'; }).join('') + '</select></label>' : '') +
    (t.kind === 'category' ? '<label>Sort tasks by<select id="m_sort">' + Object.keys(SORTS).map(function (k) { return '<option value="' + k + '"' + ((t.sort || 'own') === k ? ' selected' : '') + '>' + SORTS[k] + '</option>'; }).join('') + '</select></label>' +
      '<label>Colour</label><span class="swatches">' + [1, 2, 3, 4, 5, 6].map(function (n) { return '<button class="g' + n + (catColor(t) === n ? ' on' : '') + '" data-mcolor="' + n + '" aria-label="Colour ' + n + '"></button>'; }).join('') + '</span>' : '') +
    (isCat ? '' :
      '<div class="two"><label>Deadline' + dIn('id="m_dl"', t.deadline) + '</label><label>Counter (out of)<input type="number" id="m_cnt" min="0" value="' + esc(t.count_of) + '"></label></div>' +
      (t.kind === 'task' ? '<div class="two"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="m_hid" ' + (t.hidden === 'yes' ? 'checked' : '') + ' style="width:auto"> Hide until relevant</label>' +
        '<label>Show from' + dIn('id="m_sf"', t.show_from) + '</label></div><p class="mhint">Empty "Show from": 1 week before the day, or 2 weeks before the deadline.</p>' : '') +
      '<label>Tags (comma separated)<input id="m_tags" value="' + esc(shownTags(t).join(', ')) + '"></label>' +
      '<label>Note (short, shown in Claude\'s files)<input id="m_note" value="' + esc(t.note) + '"></label>' +
      '<label>Details (only shown when you open them; left out of Claude\'s daily lists, but kept in the hub sheet, which Claude can open)<textarea id="m_det" rows="3" placeholder="Where to go, contact info, links…">' + esc(t.details) + '</textarea></label>' +
      '<div class="row"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="m_must" ' + (t.must ? 'checked' : '') + ' style="width:auto"> Must do</label>' +
      '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="m_if" ' + (isIfTime(t) ? 'checked' : '') + ' style="width:auto"> If time</label>' +
      '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="m_wk" ' + (t.span === 'weekend' ? 'checked' : '') + ' style="width:auto"> Whole weekend</label></div>' +
      '<label>List<select id="m_list">' + Object.keys(LISTS).map(function (l) { return '<option value="' + l + '"' + (t.list === l ? ' selected' : '') + '>' + LISTS[l] + '</option>'; }).join('') + '</select></label>' +
      '<label>Category<select id="m_cat"><option value="">(none)</option>' + categories(t.list).map(function (c) { return '<option value="' + c.t.id + '"' + (topOrParent(t) === c.t.id ? ' selected' : '') + '>' + '· '.repeat(c.depth) + esc(c.t.text) + '</option>'; }).join('') + '</select></label>' +
      (t.work_of ? '<p class="mhint">Work session for "' + esc(S.tasks[t.work_of] ? S.tasks[t.work_of].text : t.text) + '". Ticking it off or deleting it leaves the big task as it is.</p>' : subOfField(t) +
        '<label>Work on it (a session for one day; the task itself stays)</label><div class="row"><button class="btn" data-mact="workon" data-d="today">Today</button><button class="btn" data-mact="workon" data-d="tomorrow">Tomorrow</button>' +
        dIn('id="m_wod"', '') + '<button class="btn" data-mact="workon" data-d="pick">Add</button></div>')) +
    '<div class="row"><button class="btn pri" data-mact="save">Save</button>' + (isCat ? '' : '<button class="btn" data-mact="sub">+ Subtask</button><button class="btn" data-mact="dup">Duplicate</button>') + '<button class="btn warn" data-mact="del">Delete</button><button class="linkbtn" data-mact="close">Close</button></div>';
  document.body.appendChild(m);
  var r = anchor.getBoundingClientRect();
  m.style.top = fitTop(m, r) + 'px';
  m.style.left = Math.max(8, Math.min(window.scrollX + r.right - 300, document.documentElement.clientWidth - 310)) + 'px';
  m.dataset.id = id;
  var first = m.querySelector('textarea'); if (first) first.focus();
}
// "Subtask of" in the ⋯ menu: open tasks in the same category (change the category first to pick from another one).
function subOfField(t) {
  var cur = S.tasks[t.parent] && S.tasks[t.parent].kind === 'task' ? t.parent : '', cat = nearestCat(t), mine = descendants(t.id);
  var opts = all().filter(function (x) { return isTaskAll(x) && !x.work_of && x.id !== t.id && x.list === t.list && mine.indexOf(x.id) === -1 && nearestCat(x) === cat && (x.state !== 'done' || x.id === cur); })
    .sort(function (a, b) { return Number(a.pos) - Number(b.pos); });
  return '<label>Subtask of<select id="m_subof"><option value="">(not a subtask)</option>' + opts.map(function (x) {
    var txt = String(x.text); return '<option value="' + x.id + '"' + (x.id === cur ? ' selected' : '') + '>' + esc(txt.length > 60 ? txt.slice(0, 58) + '…' : txt) + '</option>'; }).join('') + '</select></label>' +
    (cur ? '<p class="mhint">Moves with the main task when it is on the same day. Give it its own day to keep it separate.</p>' : '');
}
function bkChips(list) { return list.map(function (d) { return '<span>' + esc(shortDate(d)) + '<button data-mact="bkrm" data-d="' + d + '" aria-label="Remove backup day">×</button></span>'; }).join(''); }
// Places a pop-up under its button, or higher up if it would run off the bottom of the window.
function fitTop(m, r) {
  var h = m.offsetHeight, vh = window.innerHeight, top = r.bottom + 4;
  if (top + h > vh - 8) top = Math.max(8, vh - h - 8);
  return window.scrollY + top;
}
// ⋯ for several tasks: each field shows the shared value (blank when they differ); only changed fields are saved.
function openBulkMenu(ids, anchor) {
  closeMenu(); if (!ids.length) return;
  var ts = ids.map(function (x) { return S.tasks[x]; });
  var same = function (f) { var v = f(ts[0]); return ts.every(function (t) { return f(t) === v; }) ? v : null; };
  var day = same(function (t) { return t.day || ''; }), dl = same(function (t) { return t.deadline || ''; });
  var must = same(function (t) { return t.must ? 'yes' : 'no'; }), ift = same(function (t) { return isIfTime(t) ? 'yes' : 'no'; });
  var list = same(function (t) { return t.list; }), cat = same(function (t) { return topOrParent(t); });
  var shared = shownTags(ts[0]).filter(function (x) { return ts.every(function (t) { return shownTags(t).map(function (y) { return y.toLowerCase(); }).indexOf(x.toLowerCase()) !== -1; }); });
  var yn = function (id, cur, label) { return '<label>' + label + '<select id="' + id + '"><option value=""' + (cur === null ? ' selected' : '') + '>' + (cur === null ? '(mixed)' : '(keep)') + '</option><option value="yes"' + (cur === 'yes' ? ' selected' : '') + '>Yes</option><option value="no"' + (cur === 'no' ? ' selected' : '') + '>No</option></select></label>'; };
  var m = document.createElement('div'); m.className = 'menu'; m.id = 'menu';
  m.innerHTML = '<b>' + ids.length + ' tasks</b>' +
    '<div class="two"><label>Day' + dIn('id="b_day"', day || '', day === null ? 'mixed' : '') + '</label><label>Deadline' + dIn('id="b_dl"', dl || '') + '</label></div>' +
    '<div class="two">' + yn('b_must', must, 'Must do') + yn('b_if', ift, 'If time') + '</div>' +
    '<label>Tags shared by all (add or remove)<input id="b_tags" value="' + esc(shared.join(', ')) + '"></label>' +
    '<label>List<select id="b_list"><option value="">' + (list === null ? '(mixed)' : '(keep)') + '</option>' + Object.keys(LISTS).map(function (l) { return '<option value="' + l + '"' + (list === l ? ' selected' : '') + '>' + LISTS[l] + '</option>'; }).join('') + '</select></label>' +
    '<label>Category<select id="b_cat"><option value="">' + (cat === null ? '(mixed)' : '(keep)') + '</option>' + Object.keys(LISTS).map(function (l) {
      return categories(l).map(function (c) { return '<option value="' + c.t.id + '"' + (cat === c.t.id ? ' selected' : '') + '>' + esc(LISTS[l]) + ' › ' + '· '.repeat(c.depth) + esc(c.t.text) + '</option>'; }).join('');
    }).join('') + '</select></label>' +
    '<div class="row"><button class="btn pri" data-mact="bulksave">Save for all</button><button class="linkbtn" data-mact="close">Close</button></div>';
  document.body.appendChild(m);
  m.dataset.bulk = ids.join(',');
  m.dataset.init = JSON.stringify({ day: day, dl: dl, list: list, cat: cat, tags: shared });
  var r = anchor.getBoundingClientRect();
  m.style.top = fitTop(m, r) + 'px';
  m.style.left = Math.max(8, Math.min(window.scrollX + r.right - 300, document.documentElement.clientWidth - 310)) + 'px';
}
// Category picker for the selection bar: every category in every list ("Main › PhD › PhD admin"), with a filter box.
function catPath(c) { var names = [], p = c, g = 0; while (p && g++ < 10) { names.unshift(p.text); p = S.tasks[p.parent]; } return names.join(' › '); }
function openCatPicker(ids, anchor) {
  closeMenu(); if (!ids.length) return;
  var m = document.createElement('div'); m.className = 'menu'; m.id = 'menu';
  m.innerHTML = '<b>Move ' + ids.length + ' task' + (ids.length > 1 ? 's' : '') + ' to</b>' +
    '<input id="c_find" placeholder="Filter categories" autocomplete="off">' +
    '<div class="catpick">' + Object.keys(LISTS).map(function (l) {
      return categories(l).map(function (c) { var path = esc(LISTS[l]) + ' › ' + esc(catPath(c.t)); return '<button class="catopt" data-mact="catpick" data-cat="' + c.t.id + '" data-q="' + path.toLowerCase() + '">' + path + '</button>'; }).join('');
    }).join('') + '</div>' +
    '<div class="row"><button class="linkbtn" data-mact="close">Close</button></div>';
  document.body.appendChild(m);
  m.dataset.bulk = ids.join(',');
  var r = anchor.getBoundingClientRect();
  m.style.top = fitTop(m, r) + 'px';
  m.style.left = Math.max(8, Math.min(window.scrollX + r.left, document.documentElement.clientWidth - 310)) + 'px';
  $('c_find').addEventListener('input', function () {
    var q = this.value.trim().toLowerCase();
    Array.prototype.forEach.call(m.querySelectorAll('.catopt'), function (b) { b.hidden = !!q && b.dataset.q.indexOf(q) === -1; });
  });
  $('c_find').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { var first = m.querySelector('.catopt:not([hidden])'); if (first) first.click(); e.preventDefault(); }
  });
  if (!matchMedia('(pointer: coarse)').matches) $('c_find').focus();
}
function catPickSave(cat) {
  var m = $('menu'); if (!m || !m.dataset.bulk || !S.tasks[cat]) return;
  var ids = m.dataset.bulk.split(',').filter(function (x) { return S.tasks[x]; }), list = S.tasks[cat].list;
  var changes = ids.filter(function (id) { var t = S.tasks[id]; return topOrParent(t) !== cat || t.list !== list; })
    .map(function (id) { return [id, { parent: cat, list: list, pos: String(Date.now()) }]; });
  var extra = [];
  changes.forEach(function (c) { if (S.tasks[c[0]].list !== list) descendants(c[0]).forEach(function (d) { extra.push([d, { list: list }]); }); });
  if (changes.length) change(changes.concat(extra));
  closeMenu();
  if (S.selMode) endSelMode(); else { S.sel = {}; render(); }
  toast(changes.length ? 'Moved ' + changes.length + ' to ' + S.tasks[cat].text : 'Already there');
}
function bulkSave() {
  var m = $('menu'); if (!m || !m.dataset.bulk) return;
  var ids = m.dataset.bulk.split(',').filter(function (x) { return S.tasks[x]; }), init = JSON.parse(m.dataset.init);
  if (badDates(m)) return;
  var v = function (x) { var el = $(x); return el.classList.contains('dfield') ? parseNo(el.value) : el.value; };
  var lower = function (a) { return a.map(function (x) { return x.toLowerCase(); }); };
  var newTags = v('b_tags').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  var added = newTags.filter(function (x) { return lower(init.tags).indexOf(x.toLowerCase()) === -1; });
  var removed = lower(init.tags.filter(function (x) { return lower(newTags).indexOf(x.toLowerCase()) === -1; }));
  var cat = v('b_cat'), list = v('b_list'), list0 = init.list, cat0 = init.cat;
  var changes = ids.map(function (id) {
    var t = S.tasks[id], p = {};
    if (v('b_day') !== (init.day || '')) { p.day = v('b_day'); p.carried = ''; }
    if (v('b_dl') !== (init.dl || '')) p.deadline = v('b_dl');
    if (v('b_must')) p.must = v('b_must') === 'yes' ? 'yes' : '';
    var tags = tagsOf(t).filter(function (x) { return removed.indexOf(x.toLowerCase()) === -1; });
    added.forEach(function (x) { if (lower(tags).indexOf(x.toLowerCase()) === -1) tags.push(x); });
    if (v('b_if') === 'yes' && !isIfTime(t)) tags.push('if time');
    if (v('b_if') === 'no') tags = tags.filter(function (x) { return x.toLowerCase() !== 'if time'; });
    if (tags.join(', ') !== tagsOf(t).join(', ')) p.tags = tags.join(', ');
    // Category wins over list (it decides the list too); a new list alone puts them at its top level
    if (cat && cat !== (cat0 || '')) { p.parent = cat; p.list = S.tasks[cat].list; p.pos = String(Date.now()); }
    else if (list && list !== (list0 || '')) { p.list = list; p.parent = ''; }
    return [id, p];
  }).filter(function (c) { return Object.keys(c[1]).length; });
  // Subtasks follow their parent to a new list
  var extra = [];
  changes.forEach(function (c) { if (c[1].list) descendants(c[0]).forEach(function (d) { extra.push([d, { list: c[1].list }]); }); });
  if (changes.length) change(changes.concat(extra));
  closeMenu();
  if (S.selMode) endSelMode(); else { S.sel = {}; render(); }
  toast(changes.length ? 'Changed ' + changes.length + ' task' + (changes.length > 1 ? 's' : '') : 'Nothing changed');
}
function topOrParent(t) { var p = S.tasks[t.parent]; return p && p.kind === 'category' ? p.id : (p && p.kind !== 'task' ? p.id : ''); }
function closeMenu() { var m = $('menu'); if (m) m.remove(); }
function menuSave(id) {
  if (badDates($('menu'))) return;
  var t = S.tasks[id], v = function (x) { var el = $(x); return el ? (el.classList.contains('dfield') ? parseNo(el.value) : el.value) : undefined; };
  var patch = { text: v('m_text').trim() || t.text };
  if (t.kind === 'task' || t.kind === 'event') {
    patch.day = v('m_day'); patch.time = v('m_time') ? v('m_time') + (v('m_end') ? '-' + v('m_end') : '') : ''; patch.kind = v('m_time') ? 'event' : 'task';
    patch.deadline = v('m_dl'); patch.count_of = Number(v('m_cnt')) > 0 ? v('m_cnt') : '';
    if (patch.count_of && !t.count) patch.count = '0';
    // Tags: what you typed, plus the hidden work/personal tag, plus "if time" when ticked
    var keep = tagsOf(t).filter(function (x) { return ['work', 'personal'].indexOf(x.toLowerCase()) !== -1; });
    patch.tags = v('m_tags').split(',').map(function (x) { return x.trim(); }).filter(Boolean).concat(keep).concat($('m_if').checked ? ['if time'] : []).join(', ');
    patch.note = v('m_note'); patch.details = v('m_det');
    if ($('m_bk')) {
      // Backup days: only days after the task's day; one before it becomes the day itself
      var bl = v('m_bk') ? v('m_bk').split(',') : [];
      if (patch.day && bl.some(function (x) { return x < patch.day; })) { bl.push(patch.day); bl.sort(); patch.day = bl.shift(); }
      patch.backup_days = patch.day ? bl.filter(function (x, i, a) { return x > patch.day && a.indexOf(x) === i; }).join(',') : '';
    }
    patch.must = $('m_must').checked ? 'yes' : ''; patch.span = $('m_wk').checked ? 'weekend' : '';
    if ($('m_hid')) { patch.hidden = $('m_hid').checked ? 'yes' : ''; patch.show_from = patch.hidden ? v('m_sf') : ''; }
    if (patch.day !== t.day) patch.carried = '';
    var newList = v('m_list'), newCat = v('m_cat');
    var curSub = S.tasks[t.parent] && S.tasks[t.parent].kind === 'task' ? t.parent : '', subOf = v('m_subof');
    if (subOf !== undefined && subOf !== curSub) {
      if (subOf) { var P = S.tasks[subOf]; patch.parent = subOf; patch.list = P.list; patch.pos = String(Date.now()); if (patch.day === t.day) { patch.day = P.day; patch.span = P.span; } }
      else { patch.parent = nearestCat(t); patch.pos = String(Date.now()); }
    }
    else if (newList !== t.list) { patch.list = newList; patch.parent = ''; }
    else if (newCat !== topOrParent(t) && !(S.tasks[t.parent] && S.tasks[t.parent].kind === 'task')) { patch.parent = newCat; patch.pos = String(Date.now()); }
    var list = [[id, patch]], wasHidden = t.hidden === 'yes';   // read before the change (rev3e), so the message below shows
    if (patch.list) descendants(id).forEach(function (d) { list.push([d, { list: newList }]); });
    change(list);
    noteCat(id);
    // Ticked "Hide until relevant" but the show date has already come: say so (patch 25)
    if (patch.hidden === 'yes' && S.tasks[id] && !hid(S.tasks[id])) toast('Its show date (' + shortDate(showFrom(S.tasks[id])) + ') has already come, so it still shows');
    else if (patch.hidden === 'yes' && !wasHidden) toast('Hidden until ' + (showFrom(S.tasks[id]) ? shortDate(showFrom(S.tasks[id])) : 'you show it') + ' (Lists → Hidden)');
  } else {
    if ($('m_sort')) patch.sort = v('m_sort');
    if ($('m_parent') && v('m_parent') !== (t.parent || '')) { patch.parent = v('m_parent'); patch.pos = String(Date.now()); }
    change([[id, patch]]);
  }
  closeMenu();
}

// ---- Quick add ---------------------------------------------------------------------
// The list the quick-add box belongs to (patch 27): the Weekend tab = Weekend list, the Lists view = the list
// that is open. Other views (Today, Week …) belong to no list, so they suggest categories from every list.
function qaListName(l) { return l === 'ideas' ? 'Ideas list' : LISTS[l]; }
function qaHomeList() { return S.view === 'weekend' ? 'weekend' : (S.view === 'lists' ? S.list : ''); }
function parseQuick(text) {
  var o = { text: [], day: S.view === 'lists' ? '' : S.date, time: '', must: '', deadline: '', tags: [], parent: '', list: S.view === 'lists' ? S.list : 'main', span: '' };
  if (S.view === 'weekend') { o.day = weekendSat(); o.list = 'weekend'; o.span = 'weekend'; }
  var dayWord = false, elseNext = false;
  o.backups = [];
  // "else thu" / "else 20/11": a backup day (if not done by then). Several are fine: "tue, else thu, else mon".
  var setDay = function (d) { if (elseNext) { if (d) o.backups.push(d); elseNext = false; } else { o.day = d; dayWord = true; } };
  var words = text.split(/\s+/);
  var cats = categories('main').concat(categories('weekend')).concat(categories('ideas')), home = qaHomeList();
  for (var i = 0; i < words.length; i++) {
    var w = words[i], lw = w.toLowerCase();
    // "\tomorrow": a backslash keeps the word as plain text (the backslash itself is removed)
    if (w.charAt(0) === '\\' && w.length > 1) { o.text.push(w.slice(1)); continue; }
    if (lw === 'else' || lw === ',else') { elseNext = true; continue; }
    // a day word followed by a comma ("tue,") still counts as a day word
    if (/^(today|tomorrow|mon|tue|wed|thu|fri|sat|sun)[a-z]*,$|^\d{1,2}[\/.]\d{1,2}([\/.]\d{2,4})?,$/.test(lw)) { w = w.slice(0, -1); lw = lw.slice(0, -1); }
    var wd = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(lw.slice(0, 3));
    if (w === '!') { o.must = 'yes'; continue; }
    if (w === '~') { o.tags.push('if time'); continue; }
    // A time is hh:mm with a colon (rev3e), so "15.11" is a date, not 15:11. An end time can follow
    // with any dash ("14:00-15:30", "14:00–15:30"). "kl 14" or "kl. 14:30" is a time too.
    if (/^\d{1,2}:\d{2}([-–—]\d{1,2}:\d{2})?$/.test(w)) { o.time = w.replace(/[–—]/, '-'); continue; }
    if ((lw === 'kl' || lw === 'kl.') && words[i + 1] && /^\d{1,2}(:\d{2})?([-–—]\d{1,2}(:\d{2})?)?$/.test(words[i + 1])) {
      o.time = words[i + 1].replace(/[–—]/, '-').split('-').map(function (x) { return x.indexOf(':') === -1 ? x + ':00' : x; }).join('-'); i++; continue;
    }
    // A date on its own ("15/11", "15.11", "15/11/2027") puts the task on that day (rev3e). Use \15/11 to keep it as text.
    if (/^\d{1,2}[\/.]\d{1,2}([\/.]\d{2,4})?$/.test(w) && parseDay(w) && parseNo(w)) { setDay(parseDay(w)); continue; }
    if (lw === 'today') { setDay(S.today); continue; }
    if (lw === 'tomorrow') { setDay(addDays(S.today, 1)); continue; }
    if (lw === 'nodate') { o.day = ''; dayWord = true; continue; }
    if (wd !== -1 && /^(mon|tue|wed|thu|fri|sat|sun)[a-z]*$/.test(lw) && lw.length <= 9 && ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'tues', 'thur', 'thurs'].indexOf(lw) !== -1) {
      setDay(wd === dow(S.today) ? S.today : nextWeekday(wd)); continue;
    }
    // "on 20/11" (or 20/11/2026, 2026-11-20): put the task on that day
    if (lw === 'on' && words[i + 1]) { var od = parseDay(words[i + 1]); if (od) { setDay(od); i++; continue; } }
    if (elseNext && parseDay(lw)) { setDay(parseDay(lw)); continue; }
    if (lw === 'due' && words[i + 1]) { var dd = parseDay(words[i + 1]); if (dd) { o.deadline = dd; i++; continue; } }
    if (w.charAt(0) === '#' && w.length > 1) {
      var name = w.slice(1).replace(/[-_]/g, ' ').toLowerCase(), c = null;
      // "#Admin/PhD": the PhD category inside Admin
      if (name.indexOf('/') !== -1) {
        var parts = name.split('/'), last = parts.pop().trim(), up = parts.pop().trim();
        c = cats.filter(function (x) { var pp = S.tasks[x.t.parent]; return x.t.text.toLowerCase() === last && pp && pp.text.toLowerCase() === up; })[0] || null;
      }
      // Same name in several places: one in the box's own list wins (patch 27), then the one highest up (top level first)
      var byDepth = function (a, b) { return ((a.t.list === home ? 0 : 1) - (b.t.list === home ? 0 : 1)) || (a.depth - b.depth); };
      if (!c) c = cats.filter(function (x) { return x.t.text.toLowerCase() === name; }).sort(byDepth)[0] || cats.filter(function (x) { return x.t.text.toLowerCase().indexOf(name) === 0; }).sort(byDepth)[0];
      if (c) { o.parent = c.t.id; o.list = c.t.list; } else o.tags.push(name);
      continue;
    }
    o.text.push(w);
  }
  o.text = o.text.join(' ').trim();
  // A day word (today, sunday, on 20/11 …) means that exact day, not "either day this weekend"
  if (dayWord) o.span = '';
  // A #category from another list moves the task to that list: remember which, so quick add can ask first (patch 27)
  o.otherList = home && o.list !== home ? o.list : '';
  o.backups = o.backups.filter(function (d, i, a) { return o.day && d > o.day && a.indexOf(d) === i; }).sort();
  return o;
}
function parseDay(s) {
  // Only real dates (rev3e): "31/11" is not a date.
  if (/^\d{1,2}[\/.]\d{1,2}([\/.]\d{2,4})?$/.test(s)) return parseNo(s.replace(/\//g, '.')) || '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return '';
}
function quickAdd(text, parentOverride, box) {
  var o = parseQuick(text);
  if (!o.text) return;
  // A time makes it a calendar event (patch 24; fixed times are gone). false = keep the text in the box.
  // rev3e: a small line at the bottom says so, with Undo (removes the event and puts the text back in the box).
  if (o.time) {
    var cid = CAL.quick(o.day || S.today, o.time, o.text);
    if (!cid) return false;
    undoLine('Added to the calendar' + (o.day && o.day !== S.today ? ' on ' + shortDate(o.day) : ''), function () {
      CAL.unquick(cid);
      var b = box || $('qa');
      if (b) { b.value = text; if (b.closest('[hidden]')) { var al = b.closest('[hidden]'); al.hidden = false; } b.focus(); }
    });
    return;
  }
  // Weekend tab / Lists view with a category from another list: ask before the task goes there (patch 27).
  // Cancel keeps the text in the box, so you can remove the #category and press Enter again.
  if (o.otherList && o.parent && S.tasks[o.parent] && !confirm('The category "' + S.tasks[o.parent].text + '" is on the ' + qaListName(o.otherList) + ', so the task will go there, not on the ' + qaListName(qaHomeList()) + '.\n\nAdd it anyway?')) return false;
  var id = newId();
  // No #category: use the last category you used (if it is in the same list)
  if (!parentOverride && !o.parent) { var lc = lastCatFor(o.list); if (lc) o.parent = lc; }
  var row = { list: o.list, parent: parentOverride || o.parent, kind: o.time ? 'event' : 'task', pos: String(Date.now()), text: o.text, day: o.day, time: o.time, must: o.must, deadline: o.deadline, tags: o.tags.join(', '), state: 'open', source: 'App', span: o.span, backup_days: (o.backups || []).join(',') };
  if (parentOverride) { var p = S.tasks[parentOverride]; row.list = p.list; if (!/(today|tomorrow|mon|tue|wed|thu|fri|sat|sun|\bon \d)/i.test(text)) row.day = ''; }
  change([[id, row]]);
  noteCat(id);
  toast('Added' + (row.day ? ' to ' + shortDate(row.day) : '') + (row.parent && S.tasks[row.parent] ? ' in ' + S.tasks[row.parent].text : ''));
}
// A small line at the bottom of the screen with an Undo button, for 8 seconds (rev3e).
function undoLine(msg, fn) {
  var old = $('undoline'); if (old) old.remove();
  var d = document.createElement('div'); d.id = 'undoline'; d.className = 'undoline'; d.setAttribute('role', 'status');
  d.innerHTML = '<span>' + esc(msg) + '</span> · <button type="button">Undo</button>';
  d.querySelector('button').onclick = function () { d.remove(); fn(); };
  document.body.appendChild(d);
  setTimeout(function () { if (d.parentNode) d.remove(); }, 8000);
}
function lastCatFor(list) { var lc = store('lastcat'); return lc && S.tasks[lc] && S.tasks[lc].list === list ? lc : ''; }
// The small "→ Category" label next to quick add: where the task will go.
function renderQaCat() {
  var el = $('qacat'), q = $('qa'); if (!el || !q) return;
  var o = parseQuick(q.value || ''), c = o.parent || lastCatFor(o.list);
  // A category from another list also names that list (patch 27): "→ Work (Main to-do list)"
  el.textContent = c && S.tasks[c] ? '→ ' + S.tasks[c].text + (o.otherList ? ' (' + LISTS[o.otherList] + ')' : '') : '';
}
function renderSugg(val) {
  var m = val.match(/#([^\s#]*)$/), box = $('sugg');
  S.suggPick = -1;
  renderQaCat();
  if (!m) { box.innerHTML = ''; return; }
  var q = m[1].replace(/[-_]/g, ' ').toLowerCase(), seen = {}, out = [];
  // Categories; when a name is used more than once, the deeper ones are shown with their parent ("Admin › PhD").
  // In the Weekend tab and the Lists view, only the categories of that list are suggested (patch 27).
  var home = qaHomeList();
  var allCats = home ? categories(home) : categories('main').concat(categories('weekend')).concat(categories('ideas')), count = {};
  allCats.forEach(function (c) { var k = c.t.text.toLowerCase(); count[k] = (count[k] || 0) + 1; });
  allCats.slice().sort(function (a, b) { return a.depth - b.depth; }).forEach(function (c) {
    var n = c.t.text, k = n.toLowerCase(); if (k.indexOf(q) !== 0) return;
    if (!seen['c:' + k]) { seen['c:' + k] = 1; seen[n] = 1; out.push(['cat', n, n]); return; }
    var pp = S.tasks[c.t.parent]; if (count[k] > 1 && pp) out.push(['cat', pp.text + '/' + n, pp.text + ' › ' + n]);
  });
  all().forEach(function (t) { shownTags(t).forEach(function (x) { if (x.toLowerCase().indexOf(q) === 0 && !seen[x]) { seen[x] = 1; out.push(['tag', x]); } }); });
  box.innerHTML = out.slice(0, 10).map(function (x) { return '<button class="tag ' + (x[0] === 'cat' ? 'g4' : 'g' + tagColor(x[1])) + '" data-act="sugg" data-v="' + esc(x[1]) + '">' + (x[0] === 'cat' ? '▸ ' : '') + esc(x[2] || x[1]) + '</button>'; }).join('');
}

// ---- Search ------------------------------------------------------------------------
function showResults(q) {
  var old = $('results'); if (old) old.remove();
  q = q.trim().toLowerCase(); if (q.length < 2) return;
  var match = function (t) { return (t.text + ' ' + t.tags + ' ' + t.note + ' ' + (t.details || '')).toLowerCase().indexOf(q) !== -1; };
  var hits = all().filter(match).slice(0, 40);
  // The Done archive is loaded the first time you search, then searched too.
  if (S.archive === null) loadArchive(function () { var sb = $('search'); if (sb && sb.value.trim().length >= 2) showResults(sb.value); });
  var old2 = (S.archive || []).filter(function (t) { return !S.tasks[t.id] && t.kind !== 'category' && t.kind !== 'header' && match(t); })
    .sort(function (a, b) { return String(b.done_at) < String(a.done_at) ? -1 : 1; }).slice(0, 20);
  var d = document.createElement('div'); d.className = 'results'; d.id = 'results';
  d.innerHTML = (hits.length || old2.length) ? hits.map(function (t) { return '<div data-act="hit" data-id="' + t.id + '"><span>' + (t.state === 'done' ? '✓ ' : '') + esc(t.text) + '</span><small>' + esc(LISTS[t.list] || '') + (pathText(t) ? ' › ' + esc(pathText(t)) : '') + (t.day ? ' · ' + shortDate(t.day) : '') + (hid(t) ? ' · ' + hidLabel(t) : '') + '</small></div>'; }).join('') +
    old2.map(function (t) { return '<div data-act="archhit" data-id="' + esc(t.id) + '"><span>✓ ' + esc(t.text) + '</span><small>Archive · done ' + esc(t.done_at ? shortDate(String(t.done_at).slice(0, 10)) : '') + '</small></div>'; }).join('') +
    (S.archive === null ? '<div><small>Searching the archive too…</small></div>' : '') : '<div><small>' + (S.archive === null ? 'Searching…' : 'Nothing found') + '</small></div>';
  document.body.appendChild(d);
}

// ---- Clicks (one listener for the whole page) ---------------------------------------
document.addEventListener('mousedown', function (e) { if (e.shiftKey && e.target.closest('.main .task[data-id]')) e.preventDefault(); });
document.addEventListener('click', function (e) {
  // The small calendar: month arrows, a day (or week number), clicks inside it touch nothing else
  var cp = $('calpop');
  if (cp && e.target.closest('#calpop')) {
    var cb = e.target.closest('[data-cal],[data-calday]');
    if (cb && cb.dataset.cal) { var cd = new Date(Date.UTC(+cp._ym.slice(0, 4), +cp._ym.slice(5, 7) - 1 + Number(cb.dataset.cal), 1)); cp._ym = cd.toISOString().slice(0, 7); drawCal(cp); }
    else if (cb) { var pick = cp._pick; closeCal(); pick(cb.dataset.calday); }
    return;
  }
  if (cp && !e.target.closest('.dfield')) closeCal();
  // OK next to a date field
  var okb = e.target.closest('[data-dateok]');
  if (okb) { var okf = okb.parentElement.querySelector('.dfield[data-ok]'); if (okf) dateOk(okf); return; }
  // A click in a date field opens the calendar under it (a day picked there fills the field;
  // fields that act straight away, like the review card's, then act as if OK was pressed)
  var dfc = e.target.closest('.dfield');
  if (dfc && !(dfc.id === 'dp_in' && cp)) openCal(dfc, parseNo(dfc.value) || '', function (iso) { dfc.value = noDate(iso); dfc.classList.remove('bad'); if (dfc.dataset.ok) dateOk(dfc); });
  var el = e.target.closest('[data-act],[data-mv],[data-mact],[data-dp],[data-tg],[data-tgbulk],[data-look],[data-mcolor]');
  var menu = $('menu');
  if (menu && !e.target.closest('#menu') && !(el && el.dataset.act === 'menu')) closeMenu();
  if (!e.target.closest('#results') && e.target.id !== 'search') { var r = $('results'); if (r) r.remove(); }
  var hp = document.querySelector('details.help[open]'); if (hp && !e.target.closest('details.help')) hp.open = false;
  if (e.target.closest('a.lnk')) return;   // links open normally
  // Select mode: tapping a task (circle or text) selects or unselects it; nothing else happens on the row
  var selRow = S.selMode && e.target.closest('.main .task[data-id]');
  if (selRow) { e.preventDefault(); if (Date.now() - S.suppressClick < 700) return; toggleSel(selRow.dataset.id); return; }
  // Several tasks selected: a plain click on empty space or a task's text clears the selection (buttons work as usual)
  if (!S.selMode && Object.keys(S.sel).length && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
      !e.target.closest('#selbar, .menu, .overlay, button, a, input, select, textarea, label, summary, .chip, .tag, [data-act]:not([data-act="edit"])')) {
    S.sel = {}; render(); return;
  }
  if (!el) return;

  // Morning review card
  if (el.dataset.tg) { triageAct(el.dataset.tg, null, el.dataset.id); return; }
  if (el.dataset.tgbulk && S.triage) {
    var tb = el.dataset.tgbulk, selIds = Object.keys(S.triage.sel);
    if (tb === 'clear') { S.triage.sel = {}; renderTriage(); }
    else if (tb === 'all') { reviewItems().forEach(function (x) { S.triage.sel[x.t.id] = true; }); renderTriage(); }
    else if (selIds.length) triageAct(tb, null, null, selIds);
    return;
  }
  // Date picker buttons
  if (el.dataset.dp !== undefined && menu) { applyDate(menu.dataset.id, menu.dataset.f, bulkTarget(el.dataset.dp), /^wk(this|next)$/.test(el.dataset.dp)); return; }
  // Look settings
  if (el.dataset.look) { saveSetting(el.dataset.look, el.dataset.v); applyLook(); render(); return; }
  // Category colour in the ⋯ menu (saved straight away)
  if (el.dataset.mcolor && menu) {
    change([[menu.dataset.id, { color: el.dataset.mcolor }]]);
    menu.querySelectorAll('[data-mcolor]').forEach(function (b) { b.classList.toggle('on', b === el); });
    return;
  }

  // Buttons inside the ⋯ menu
  if (el.dataset.mv !== undefined && menu) {
    var mid = menu.dataset.id, to = el.dataset.mv;
    if (to === 'week') moveTo([mid], addDays(S.tasks[mid].day || S.today, 7));
    else if (to === 'wkthis' || to === 'wknext') moveTo([mid], weekendDay(to === 'wknext'), { span: 'weekend' });
    else moveTo([mid], bulkTarget(to));
    closeMenu(); return;
  }
  if (el.dataset.mact && menu) {
    var id0 = menu.dataset.id, a = el.dataset.mact;
    if (a === 'bulksave') { bulkSave(); return; }
    if (a === 'catpick') { catPickSave(el.dataset.cat); return; }
    if (a === 'save') menuSave(id0);
    if (a === 'close') closeMenu();
    if (a === 'del') {
      var dt0 = S.tasks[id0], inside = descendants(id0).filter(function (x) { return S.tasks[x] && isTaskAll(S.tasks[x]); }).length;
      if ((dt0.kind === 'category' || dt0.kind === 'header') && inside && !confirm('Delete "' + dt0.text + '" and the ' + inside + ' task(s) inside it? (Ctrl+Z undoes it.)')) return;
      change([[id0, null]]); closeMenu(); toast('Deleted (Ctrl+Z to undo)');
    }
    if (a === 'bkadd' || a === 'bkrm') {
      var hv = $('m_bk'), cur = hv.value ? hv.value.split(',') : [];
      if (a === 'bkadd') { var nd = readD('m_bkd'); if (nd === null) return; if (!nd) { $('m_bkd').focus(); return; } if (cur.indexOf(nd) === -1) cur.push(nd); $('m_bkd').value = ''; }
      else cur = cur.filter(function (x) { return x !== el.dataset.d; });
      cur.sort(); hv.value = cur.join(','); $('m_bkl').innerHTML = bkChips(cur); return;
    }
    // Done on the last working day: ticked off and placed on that day (counts there in the done log)
    if (a === 'doneprev') {
      var dp = S.tasks[id0], pw0 = prevWorkday(), dpatch = { state: 'done', day: pw0, carried: '', done_at: pw0 + 'T16:00:00', backup_days: '' };
      if (Number(dp.count_of) > 0) dpatch.count = dp.count_of;
      delete S.autoDay[id0];
      change([[id0, dpatch]]); closeMenu(); toast(prevWorkdayLabel() + ' (Ctrl+Z to undo)'); return;
    }
    if (a === 'workon') { var wd = el.dataset.d === 'pick' ? readD('m_wod') : bulkTarget(el.dataset.d); if (wd === null) return; if (!wd) { $('m_wod').focus(); return; } makeSession(id0, wd); closeMenu(); return; }
    if (a === 'dup') { var nd0 = duplicateTask(id0); closeMenu(); toast('Duplicated (Ctrl+Z to undo)'); setTimeout(function () { startEdit(nd0); }, 30); return; }
    if (a === 'sub') { var p = S.tasks[id0], nid = newId(); change([[nid, { list: p.list, parent: p.id, kind: 'task', text: 'New subtask', day: p.day, state: 'open', pos: String(Date.now()), source: 'App' }]]); closeMenu(); setTimeout(function () { startEdit(nid); }, 30); }
    return;
  }

  var act = el.dataset.act, id = el.dataset.id;
  if (act === 'tick') {
    if (e.ctrlKey || e.metaKey) { toggleSel(id); return; }
    if (e.shiftKey) { rangeSel(id); return; }
    if (Date.now() - S.suppressClick < 700) return;   // the click right after a long-press
    S.focus = id;
    cycle(id, e.altKey ? 'start' : '');
  }
  else if (act === 'start') { S.focus = id; cycle(id, 'start'); }
  else if (act === 'tmrw') { moveTo([id], addDays(S.today, 1)); toast('Moved to tomorrow'); }
  else if (act === 'musttog') change([[id, { must: S.tasks[id].must ? '' : 'yes' }]]);
  else if (act === 'datechip') openDatePop(id, el.dataset.f || 'day', el);
  else if (act === 'det') { S.openDet[id] = !S.openDet[id]; render(); }
  else if (act === 'fold') { var fo = json(store('folded'), {}) || {}; if (fo[id]) delete fo[id]; else fo[id] = 1; store('folded', JSON.stringify(fo)); render(); }
  else if (act === 'foldall') { var fa = {}; categories(S.list).forEach(function (c) { fa[c.t.id] = 1; }); store('folded', JSON.stringify(fa)); render(); }
  else if (act === 'openall') { store('folded', '{}'); render(); }
  else if (act === 'plan') { S.plan = !S.plan; render(); }
  else if (act === 'planprev' || act === 'plannext') { S.planMon = addDays(S.planMon, act === 'planprev' ? -7 : 7); render(); }
  else if (act === 'donetoggle') { S.doneOpen = !S.doneOpen; render(); }
  else if (act === 'triage') openTriage();
  else if (act === 'archhit') { var rr0 = $('results'); if (rr0) rr0.remove(); openArchived(id, $('search') || el); }
  else if (act === 'readd') {
    var at = (S.archive || []).filter(function (x) { return x.id === id; })[0];
    if (at) { change([[newId(), { list: at.list || 'main', parent: S.tasks[at.parent] ? at.parent : '', kind: 'task', text: at.text, day: S.today, state: 'open', tags: at.tags, details: at.details, pos: String(Date.now()), source: 'App' }]]); toast('Added for today'); }
    closeMenu();
  }
  else if (act === 'plus') plusOne(id);
  else if (act === 'menu') { if (e.ctrlKey || e.metaKey) { toggleSel(id); return; } S.focus = id; openMenu(id, el); }
  else if (act === 'edit') { if (e.ctrlKey || e.metaKey) { toggleSel(id); return; } if (e.shiftKey) { rangeSel(id); return; } }
  else if (act === 'guidance') { saveSetting('guidance', guide() ? 'off' : 'on'); render(); }
  else if (act === 'bo') { moveStdBlock(id, Number(el.dataset.dir)); }
  else if (act === 'bkok') { saveSetting('bknote_ok', S.today + '|' + el.dataset.ids); if (S.triage) renderTriage(); render(); }
  else if (act === 'replan') { S.list = S.view === 'lists' ? S.list : 'main'; S.view = 'lists'; S.replan = true; S.plan = false; S.replanPool = {}; S.replanWk = false; render(); window.scrollTo(0, 0); }
  else if (act === 'replanwk') { S.replanWk = el.checked; render(); }
  else if (act === 'replanclose') { S.replan = false; S.replanPool = {}; S.view = 'day'; S.date = S.today; render(); window.scrollTo(0, 0); }   // Done: back to today
  else if (act === 'replanclear') replanClear();
  else if (act === 'view') { S.replan = false; S.view = el.dataset.v; if (S.view === 'day' && !e.shiftKey) S.date = S.today; if (S.view === 'calendar') CAL.enter(); render(); }   // Today = today (Shift keeps the day you were on)
  else if (act === 'gotoday') { S.date = S.today; render(); }
  else if (act === 'datejump') openCal(el, S.date, function (iso) { S.date = iso; render(); }, 'nav');   // the heading's calendar ("jump" = categories in the sidebar)
  else if (act === 'prev' || act === 'next') { var step = S.view === 'day' ? 1 : 7; S.date = addDays(S.date, act === 'prev' ? -step : step); render(); }
  else if (act === 'goday') { S.date = el.dataset.d; S.view = 'day'; render(); }
  else if (act === 'weekend') { S.view = 'weekend'; render(); }
  else if (act === 'list') { S.list = el.dataset.l; S.view = 'lists'; S.hiddenPg = false; render(); }
  else if (act === 'hiddenpg') { S.hiddenPg = !S.hiddenPg; S.replan = false; render(); }
  else if (act === 'unhide') { change([[id, { hidden: '', show_from: '' }]]); toast('Shown on the board again'); }
  else if (act === 'jump') { var c = $('c_' + id); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  else if (act === 'tray') { S.trayOpen = !S.trayOpen; renderTray(); }
  else if (act === 'arrseen' || act === 'arrtask') {
    var arr = S.arrivals.filter(function (x) { return x.id === id; })[0];
    S.arrivals = S.arrivals.filter(function (x) { return x.id !== id; });
    if (act === 'arrtask' && arr) { var tid = newId(); change([[tid, { list: 'main', kind: 'task', text: arr.text, day: S.view === 'day' ? S.date : S.today, state: 'open', source: arr.source, pos: String(Date.now()) }]]); setTimeout(function () { var b = document.querySelector('.more[data-id="' + tid + '"]'); if (b) openMenu(tid, b); }, 50); }
    else render();
    google.script.run.api_resolveArrival(id);
  }
  else if (act === 'runupdate') load(true);
  else if (act === 'reload') { flush(); setTimeout(function () { load(false); }, 400); CAL.load(true); }
  else if (act === 'print') window.print();
  else if (act === 'up' || act === 'down') moveBlock(el.dataset.k, act === 'up' ? -1 : 1);
  else if (act === 'grp') { var gp = json(store('grp'), {}) || {}; if (gp[el.dataset.k]) delete gp[el.dataset.k]; else gp[el.dataset.k] = 1; store('grp', JSON.stringify(gp)); render(); }
  else if (act === 'saveorder') saveOrder();
  else if (act === 'carryall') {
    var target = S.date === S.today ? addDays(S.today, 1) : S.today;
    var ids = all().filter(function (t) { return isTask(t) && t.day === S.date && t.carried && t.carried < S.date && t.state !== 'done'; }).map(function (t) { return t.id; });
    moveTo(ids, target);
  }
  else if (act === 'addcat' || act === 'addhdr') {
    var nid2 = newId();
    change([[nid2, { list: S.list, parent: el.dataset.p || '', kind: act === 'addcat' ? 'category' : 'header', text: act === 'addcat' ? 'New category' : 'New label', pos: String(Date.now()), source: 'App' }]]);
    setTimeout(function () { var b = document.querySelector('[data-act="menu"][data-id="' + nid2 + '"]'); if (b) openMenu(nid2, b); }, 30);
  }
  else if (act === 'addtask') { var al = $('al_' + el.dataset.p); if (al) { al.hidden = false; al.querySelector('input').focus(); } }
  else if (act === 'toggledone') { S.showDone = !S.showDone; render(); }
  else if (act === 'pill') {
    var pills = String(S.settings.pills || 'Moving, Behind, Waiting, Quiet, Paused').split(',').map(function (x) { return x.trim(); });
    var cur = pills.indexOf(S.tasks[id].status);
    change([[id, { status: cur + 1 >= pills.length ? '' : pills[cur + 1] }]]);
  }
  else if (act === 'dlbackup') downloadBackup();
  else if (act === 'forget') { if (window.TB_forget) window.TB_forget(Object.keys(S.dirty).length + Object.keys(S.deleted).length + Object.keys(S.inflight || {}).length); }
  else if (act === 'offlinetog') {
    if (offlineOn()) { store(OFF_K, 'off'); try { localStorage.removeItem(CACHE_K); } catch (e2) { /* nothing to remove */ } setSave('The copy on this device was removed'); }
    else { store(OFF_K, 'on'); load(false); }
    render();
  }
  else if (act === 'repeating') { S.view = 'repeating'; S.rp = null; render(); }
  else if (act === 'mode') { var lt = S.settings.theme !== 'light'; saveSetting('theme', lt ? 'light' : 'dark'); applyLook(); render(); }
  else if (act === 'tagcolor') { var cols = json(S.settings.tag_colors, {}); cols[el.dataset.tag] = Number(el.dataset.n); saveSetting('tag_colors', JSON.stringify(cols)); render(); }
  else if (act === 'setkey') { S.waitKey = el.dataset.k; render(); }
  else if (act === 'bulk') {
    var sel = Object.keys(S.sel).filter(function (x) { return S.tasks[x]; }), to2 = el.dataset.to;
    if (to2 === 'delete') change(sel.map(function (x) { return [x, null]; }));
    else if (to2 === 'done') change(doneList(sel));
    else if (to2 === 'must') change(sel.map(function (x) { return [x, { must: 'yes' }]; }));
    else if (to2 === 'week') change(sel.map(function (x) { return [x, { day: addDays(S.tasks[x].day || S.today, 7), carried: '' }]; }));
    else moveTo(sel, bulkTarget(to2), /^wk(this|next)$/.test(to2) ? { span: 'weekend' } : undefined);
    if (S.selMode) endSelMode(); else { S.sel = {}; render(); }
  }
  else if (act === 'clearsel') { if (S.selMode) endSelMode(); else { S.sel = {}; render(); } }
  else if (act === 'selall') selectAllShown();
  else if (act === 'bulkcat') openCatPicker(Object.keys(S.sel).filter(function (x) { return S.tasks[x]; }), el);
  else if (act === 'bulkmenu') openBulkMenu(Object.keys(S.sel).filter(function (x) { return S.tasks[x]; }), el);
  else if (act === 'sugg') { var q = $('qa'); q.value = q.value.replace(/#[^\s#]*$/, '#' + el.dataset.v.replace(/\s+/g, '-') + ' '); q.focus(); renderSugg(''); }
  else if (act === 'hit') {
    var t = S.tasks[id]; var rr = $('results'); if (rr) rr.remove();
    if (hid(t)) { S.list = t.list; S.view = 'lists'; S.hiddenPg = true; S.replan = false; }   // hidden: show it on the Hidden page
    else if (t.day) { S.date = t.day; S.view = 'day'; } else { S.list = t.list; S.view = 'lists'; S.hiddenPg = false; S.showDone = t.state === 'done'; }
    render();
    setTimeout(function () { var row = document.querySelector('.task[data-id="' + id + '"]'); if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('sel'); setTimeout(function () { row.classList.remove('sel'); }, 1500); } }, 50);
  }
});
document.addEventListener('change', function (e) {
  var el = e.target;
  // Date fields no longer save on change: they wait for OK or Enter (patch 17)
  if (el.dataset.tgsel && S.triage) { if (el.checked) S.triage.sel[el.dataset.tgsel] = true; else delete S.triage.sel[el.dataset.tgsel]; renderTriage(); }
  if (el.dataset.setting) { saveSetting(el.dataset.setting, el.value); }
  if (el.dataset.field) { var p = {}; p[el.dataset.field] = el.value; change([[el.dataset.id, p]]); }
});
document.addEventListener('dblclick', function (e) { var el = e.target.closest('.t[data-id]'); if (el) startEdit(el.dataset.id); });
function toggleSel(id) { if (S.sel[id]) delete S.sel[id]; else S.sel[id] = true; S.anchor = id; render(); }
// Shift+click: select every task shown between the last clicked one and this one.
function rangeSel(id) {
  var rows = Array.prototype.map.call(document.querySelectorAll('.main .task[data-id]'), function (r) { return r.dataset.id; });
  var a = rows.indexOf(S.anchor), b = rows.indexOf(id);
  if (a === -1 || b === -1) { toggleSel(id); return; }
  rows.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(function (x) { S.sel[x] = true; });
  render();
}
// Settings → Block order: swap a top category with its neighbour (saved as the standard day-view order).
function moveStdBlock(id, dir) {
  var cats = categories('main').filter(function (c) { return c.depth === 0; }).map(function (c) { return c.t.id; });
  var i = cats.indexOf(id), j = i + dir; if (i === -1 || j < 0 || j >= cats.length) return;
  cats[i] = cats[j]; cats[j] = id;
  change(cats.map(function (c, k) { return [c, { pos: String((k + 1) * 1000) }]; }));
  render();
}

// Editing the text in place (double-click; Enter saves, Esc cancels)
function startEdit(id) {
  var el = document.querySelector('.t[data-id="' + id + '"]'); if (!el) return;
  el.textContent = S.tasks[id].text;
  // Firefox can't place the cursor with the mouse inside a draggable row, so the row stops being draggable while you edit
  var row = el.closest('.task'); if (row) row.draggable = false;
  el.contentEditable = 'true'; el.focus();
  var range = document.createRange(); range.selectNodeContents(el); var s = window.getSelection(); s.removeAllRanges(); s.addRange(range);
  function done(save) {
    el.removeEventListener('keydown', key); el.removeEventListener('blur', blur);
    el.contentEditable = 'false'; if (row) row.draggable = true;
    var v = el.textContent.trim();
    if (save && v && v !== S.tasks[id].text) change([[id, { text: v }]]); else render();
  }
  function key(e) { if (e.key === 'Enter') { e.preventDefault(); done(true); } if (e.key === 'Escape') done(false); e.stopPropagation(); }
  function blur() { done(true); }
  el.addEventListener('keydown', key); el.addEventListener('blur', blur);
}

// Block order in the day view (kept per day in this browser; "save as standard" updates the categories)
function currentBlockOrder() { return Array.prototype.map.call(document.querySelectorAll('.blocks .block[data-cat]'), function (b) { return b.dataset.cat; }).filter(Boolean); }
function moveBlock(k, dir) {
  var o = currentBlockOrder(), i = o.indexOf(k), j = i + dir;
  if (i === -1 || j < 0 || j >= o.length) return;
  o.splice(j, 0, o.splice(i, 1)[0]);
  store('order:' + S.date, JSON.stringify(o)); render();
}
function saveOrder() {
  var o = currentBlockOrder(), cats = categories('main').filter(function (c) { return c.depth === 0; }).map(function (c) { return c.t.id; });
  var rest = cats.filter(function (id) { return o.indexOf(id) === -1; });
  var full = [], ri = 0;
  cats.forEach(function (id) { if (o.indexOf(id) !== -1) full.push(o.shift()); else full.push(rest[ri++]); });
  change(full.filter(Boolean).map(function (id, i) { return [id, { pos: String((i + 1) * 1000) }]; }));
  toast('Saved as the standard order');
}

// ---- Drag and drop ---------------------------------------------------------------------
var dragId = null, tabTimer = null, tabTimerV = '';
document.addEventListener('dragstart', function (e) {
  var el = e.target.closest('[data-id][draggable="true"]'); if (!el) return;
  dragId = el.dataset.id; el.classList.add('dragging');
  try { e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'copyMove'; } catch (x) {}
});
document.addEventListener('dragend', function (e) { dragId = null; clearTimeout(tabTimer); tabTimerV = ''; document.querySelectorAll('.dragging,.over').forEach(function (x) { x.classList.remove('dragging', 'over', 'after', 'inside'); }); });
document.addEventListener('dragover', function (e) {
  if (!dragId) return;
  var tgt = e.target.closest('[data-drop]'); if (!tgt) return;
  e.preventDefault();
  document.querySelectorAll('.over').forEach(function (x) { if (x !== tgt) x.classList.remove('over', 'after', 'inside'); });
  tgt.classList.add('over');
  if (tgt.dataset.drop === 'task') { var z = dropZone(tgt, e); tgt.classList.toggle('after', z === 'after'); tgt.classList.toggle('inside', z === 'inside'); }
  // Holding a task over a tab for a moment opens that view, so you can drop it on the exact day.
  if (tgt.dataset.drop === 'tab' && tgt.dataset.v !== S.view && tabTimerV !== tgt.dataset.v) {
    clearTimeout(tabTimer); tabTimerV = tgt.dataset.v;
    tabTimer = setTimeout(function () { S.view = tabTimerV; tabTimerV = ''; render(); }, 600);
  }
});
// Where on a task row the drop lands: top part = above, bottom part = below, middle = inside (subtask).
function dropZone(tgt, e) {
  var r = tgt.getBoundingClientRect(), f = (e.clientY - r.top) / (r.height || 1);
  var t = S.tasks[tgt.dataset.id], d = S.tasks[dragId];
  var canNest = t && isTaskAll(t) && !t.work_of && d && isTaskAll(d) && !d.work_of && !tgt.closest('#triage');
  if (canNest && f > 0.3 && f < 0.7) return 'inside';
  return f >= 0.5 ? 'after' : 'before';
}
document.addEventListener('drop', function (e) {
  if (!dragId) return;
  var tgt = e.target.closest('[data-drop]'); if (!tgt) return;
  e.preventDefault();
  var ids = S.sel[dragId] ? Object.keys(S.sel) : [dragId];
  var kind = tgt.dataset.drop, t = S.tasks[dragId];
  if (kind === 'tab') {
    // Dropped on a tab: open that view with the task(s) selected, so the bar below can move them.
    clearTimeout(tabTimer); tabTimerV = '';
    S.view = tgt.dataset.v; S.sel = {}; ids.forEach(function (x) { S.sel[x] = true; }); render();
    toast('Selected: drag it onto a day, or use the bar below');
    return;
  }
  if (S.triage && tgt.closest('#triage')) {
    // Dropped in the morning review: move it (and the other selected ones) to that day.
    var rids = S.triage.sel[dragId] ? Object.keys(S.triage.sel) : [dragId];
    if (kind === 'day') { triageAct('date', tgt.dataset.day, null, rids); }
    return;
  }
  if (kind === 'task' && dropZone(tgt, e) === 'inside') { nestInto(ids, tgt.dataset.id); S.sel = {}; return; }
  if (kind === 'task' && S.view === 'weekend' && tgt.closest('.wcol')) {
    if (ids.indexOf(tgt.dataset.id) !== -1) return;
    var wr = tgt.getBoundingClientRect(); wkDrop(ids, tgt, e.clientY > wr.top + wr.height / 2); return;
  }
  // Ctrl (or Cmd) + drop on a day: add it as a backup day instead of moving.
  // In Lists: a task with a day (today or later) dropped on a later day gets it as a backup day, with "Move instead".
  if ((kind === 'day' || kind === 'weekend') && tgt.dataset.day && !S.triage) {
    var bday = tgt.dataset.day;
    if (e.ctrlKey || e.metaKey) { addBackup(ids, bday); S.sel = {}; toast(shortDate(bday) + ' added as a backup day'); return; }
    if (S.view === 'lists' && !S.replan && kind === 'day' && ids.every(function (id) { var x = S.tasks[id]; return x && isTaskAll(x) && x.state !== 'done' && x.day && x.day >= S.today && bday > x.day; })) {
      addBackup(ids, bday); S.sel = {};
      actionToast(shortDate(bday) + ' added as backup day', 'Move instead', function () { undo(); moveTo(ids, bday, { span: '' }); });
      return;
    }
  }
  if (kind === 'day') moveTo(ids, tgt.dataset.day, { span: '' });
  else if (kind === 'weekend') moveTo(ids, tgt.dataset.day, { span: 'weekend' });
  else if (kind === 'cat' || (kind === 'block' && tgt.dataset.cat)) {
    var cat = tgt.dataset.cat; if (!cat || ids.indexOf(cat) !== -1) return;
    // Never into itself or one of its own subcategories (rev3e): that would hide it and everything in it.
    ids = ids.filter(function (id) { return !within(cat, id); });
    if (!ids.length) { toast('A category can\'t go inside itself'); return; }
    var c = S.tasks[cat];
    change(ids.map(function (id) { return [id, { parent: cat, list: c.list, pos: String(Date.now()) }]; }));
  } else if (kind === 'task') {
    var target = S.tasks[tgt.dataset.id]; if (!target || ids.indexOf(target.id) !== -1) return;
    // Next to its own subtask would make a task its own parent (rev3e): refused.
    ids = ids.filter(function (id) { return !within(target.parent, id); });
    if (!ids.length) { toast('A task can\'t go inside itself'); return; }
    var sibs = kids(target.list, target.parent).filter(function (x) { return ids.indexOf(x.id) === -1; }), idx = sibs.indexOf(target);
    var tr0 = tgt.getBoundingClientRect(), below = e.clientY > tr0.top + tr0.height / 2;
    // Above the task: between the one before and this one. Below (lower half): between this one and the next.
    var lo = below ? Number(target.pos) : (idx > 0 ? Number(sibs[idx - 1].pos) : Number(target.pos) - 1000);
    var hi = below ? (idx < sibs.length - 1 ? Number(sibs[idx + 1].pos) : Number(target.pos) + 1000) : Number(target.pos);
    var step = (hi - lo) / (ids.length + 1);
    var patch = function (id, i) { var p = { parent: target.parent, list: target.list, pos: String(lo + step * (i + 1)) }; if (S.view === 'day' && target.day) p.day = target.day; return [id, p]; };
    change(ids.map(patch));
  }
  if (ids.length && kind !== 'day' && kind !== 'weekend') noteCat(ids[0]);
  S.sel = {};
});

// ---- Keyboard ------------------------------------------------------------------------------
document.addEventListener('keydown', function (e) {
  var inField = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;

  // Changing a shortcut in Settings: the next key pressed is the new one
  if (S.waitKey && !inField) {
    e.preventDefault();
    if (e.key !== 'Escape') { var sc0 = shortcuts(); sc0[S.waitKey] = e.key; saveSetting('shortcuts', JSON.stringify(sc0)); }
    S.waitKey = null; render(); return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inField) { e.preventDefault(); undo(); return; }
  // Enter in a date field: OK (or the button next to it, like "Add backup day"); Escape closes the calendar first
  if (e.target.classList && e.target.classList.contains('dfield')) {
    if (e.key === 'Enter') { e.preventDefault(); if (e.target.dataset.ok) dateOk(e.target); else { closeCal(); var nb = e.target.nextElementSibling; if (nb && nb.tagName === 'BUTTON') nb.click(); } return; }
    if (e.key === 'Escape' && $('calpop')) { e.preventDefault(); closeCal(); return; }
  }
  if (e.key === 'Escape' && $('calpop')) { closeCal(); return; }
  if (e.key === 'Escape') { if (S.triage) { triageAct('close'); return; } if (S.selMode) { endSelMode(); return; } closeMenu(); S.sel = {}; S.focus = null; var r = $('results'); if (r) r.remove(); if (inField) e.target.blur(); render(); return; }
  if (S.triage && e.key === 'Enter' && /^rv_mt_/.test(e.target.id)) { e.preventDefault(); triageAct('meet'); return; }
  if (S.triage) return;   // the morning card uses its own buttons

  // Quick add: Tab / Shift+Tab steps through the #suggestions and fills one in
  if (e.target.id === 'qa' && e.key === 'Tab') {
    var opts = document.querySelectorAll('#sugg button');
    if (opts.length && /#[^\s#]*$/.test(e.target.value)) {
      e.preventDefault();
      S.suggPick = ((S.suggPick == null ? -1 : S.suggPick) + (e.shiftKey ? -1 : 1) + opts.length) % opts.length;
      Array.prototype.forEach.call(opts, function (b, i) { b.classList.toggle('on', i === S.suggPick); });
      e.target.value = e.target.value.replace(/#[^\s#]*$/, '#' + opts[S.suggPick].dataset.v.replace(/\s+/g, '-'));
      renderQaCat();
      return;
    }
  }
  // Quick add: Enter adds; the search box searches
  if (e.target.id === 'qa' && e.key === 'Enter') { if (quickAdd(e.target.value, null, e.target) !== false) e.target.value = ''; renderSugg(''); return; }
  // Typed under a category: the text is kept in the box when it couldn't be added (rev3e), for example a time with no calendar connected.
  if (e.target.dataset && e.target.dataset.addto && e.key === 'Enter') { if (quickAdd(e.target.value, e.target.dataset.addto, e.target) === false) return; e.target.value = ''; setTimeout(function () { var al = $('al_' + e.target.dataset.addto); if (al) { al.hidden = false; al.querySelector('input').focus(); } }, 40); return; }
  if (inField || e.ctrlKey || e.metaKey || e.altKey) return;

  // The shortcuts set in Settings
  var sc = shortcuts();
  var k = e.key;
  // Picking a task: j/k (and ↓/↑ once one is picked), then act on it
  if (k === sc.navDown || k === sc.navUp || (S.focus && (k === 'ArrowDown' || k === 'ArrowUp'))) {
    if (moveFocus(k === sc.navDown || k === 'ArrowDown' ? 1 : -1)) e.preventDefault();
    return;
  }
  if (S.focus && S.tasks[S.focus] && !/^(BUTTON|A)$/.test(e.target.tagName) && document.querySelector('.main .task[data-id="' + S.focus + '"]')) {
    var f = S.focus, ft = S.tasks[f];
    if (k === sc.tick) { e.preventDefault(); cycle(f); return; }
    if (k === sc.start) { e.preventDefault(); cycle(f, 'start'); return; }
    if (k === sc.must) { e.preventDefault(); change([[f, { must: ft.must ? '' : 'yes' }]]); return; }
    if (k === sc.defer) { e.preventDefault(); moveTo([f], addDays(S.today, 1)); toast('Moved to tomorrow'); return; }
    if (k === sc.edit) { e.preventDefault(); startEdit(f); return; }
    if (k === sc.details) { e.preventDefault(); if (String(ft.details || '').trim()) { S.openDet[f] = !S.openDet[f]; render(); } else { var mb = document.querySelector('.task[data-id="' + f + '"] .more'); if (mb) { openMenu(f, mb); var dt = $('m_det'); if (dt) dt.focus(); } } return; }
    if (k === sc.menu) { e.preventDefault(); var mb2 = document.querySelector('.task[data-id="' + f + '"] .more'); if (mb2) openMenu(f, mb2); return; }
  }
  if (k === sc.stats) { S.view = 'stats'; render(); return; }
  if (k === sc.newTask) { e.preventDefault(); $('qa').focus(); }
  else if (k === sc.today) { S.date = S.today; S.view = 'day'; render(); }
  else if (k === sc.prev && ['day', 'week', 'weekend'].indexOf(S.view) !== -1) { S.date = addDays(S.date, S.view === 'day' ? -1 : -7); render(); }
  else if (k === sc.next && ['day', 'week', 'weekend'].indexOf(S.view) !== -1) { S.date = addDays(S.date, S.view === 'day' ? 1 : 7); render(); }
  else if (k === sc.week) { S.view = 'week'; render(); }
  else if (k === sc.lists) { S.view = 'lists'; render(); }
  else if (k === sc.weekend) { S.view = 'weekend'; render(); }
  else if (k === sc.categories) { S.view = 'categories'; render(); }
  else if (k === sc.search) { e.preventDefault(); var s = $('search'); if (s) s.focus(); }
  else if (k === sc.print && S.view === 'day') window.print();
});
// Moves the keyboard pick to the next/previous task row on screen.
function moveFocus(dir) {
  var rows = Array.prototype.slice.call(document.querySelectorAll('.main .task[data-id]'));
  if (!rows.length) return false;
  var idx = -1;
  rows.forEach(function (r, i) { if (r.dataset.id === S.focus) idx = i; });
  var next = idx === -1 ? (dir > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, idx + dir));
  S.focus = rows[next].dataset.id;
  rows.forEach(function (r) { r.classList.toggle('kfocus', r === rows[next]); });
  rows[next].scrollIntoView({ block: 'nearest' });
  return true;
}

// ---- Phone: swipe right = done, swipe left = tomorrow, long-press the circle = started, long-press the task = select mode ------
var sw = null, lastTouch = 0;
// Stop the phone's own long-press actions (text menu, drag) on task rows, so the long-press can open select mode
document.addEventListener('contextmenu', function (e) { if (Date.now() - lastTouch < 1500 && e.target.closest('.task[data-id]')) e.preventDefault(); });
document.addEventListener('dragstart', function (e) { if (Date.now() - lastTouch < 1500) { e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener('touchstart', function (e) {
  var row = e.target.closest('.task[data-id]'); if (!row || e.touches.length !== 1) { sw = null; return; }
  var p = e.touches[0];
  sw = { row: row, id: row.dataset.id, x: p.clientX, y: p.clientY, dx: 0, active: false, timer: null };
  lastTouch = Date.now();
  if (e.target.closest('.box') && !S.selMode) sw.timer = setTimeout(function () {
    if (sw && !sw.active) { S.suppressClick = Date.now(); cycle(sw.id, 'start'); if (navigator.vibrate) navigator.vibrate(15); sw = null; }
  }, 500);
  // Long-press anywhere else on the task (not a button, link, chip or text being edited) opens select mode
  else if (!S.selMode && !e.target.closest('button, a, .chip, .tag, [contenteditable="true"]') && row.closest('.main')) sw.timer = setTimeout(function () {
    if (sw && !sw.active) { S.suppressClick = Date.now(); if (navigator.vibrate) navigator.vibrate(15); startSelMode(sw.id); sw = null; }
  }, 500);
}, { passive: true });
document.addEventListener('touchmove', function (e) {
  if (!sw) return;
  var p = e.touches[0], dx = p.clientX - sw.x, dy = p.clientY - sw.y;
  if (!sw.active && Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { clearTimeout(sw.timer); sw = null; return; }
  if (!sw.active && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.5) { sw.active = true; clearTimeout(sw.timer); }
  if (sw.active) {
    sw.dx = dx;
    sw.row.style.transform = 'translateX(' + dx + 'px)';
    sw.row.classList.toggle('sw-right', dx > 70); sw.row.classList.toggle('sw-left', dx < -70);
  }
}, { passive: true });
document.addEventListener('touchend', function () {
  if (!sw) return;
  clearTimeout(sw.timer);
  if (sw.active) {
    sw.row.style.transform = ''; sw.row.classList.remove('sw-right', 'sw-left');
    S.suppressClick = Date.now();
    if (sw.dx > 70) cycle(sw.id);
    else if (sw.dx < -70) { moveTo([sw.id], addDays(S.today, 1)); toast('Moved to tomorrow'); }
  }
  sw = null;
});

document.addEventListener('input', function (e) {
  if (e.target.id === 'qa') renderSugg(e.target.value);
  if (e.target.id === 'search') showResults(e.target.value);
});

['main', 'side'].forEach(function (k) { var el = $(k); if (el) el.addEventListener('scroll', function () { if ($('menu') && !$('menu').contains(document.activeElement)) closeMenu(); }, { passive: true }); });

// ==========================================================================================
// ---- Calendar (patch 23, Dec 2026) -------------------------------------------------------
// The events, week notes and colours live in a SEPARATE Google Sheet in another Google
// account (calendar.gs), never in the Hub sheet, so Claude can't read them.
// This page talks to that script directly. Its web link and key are kept only in this
// browser (localStorage), like the hub key in the GitHub version.
// ==========================================================================================
var CAL = (function () {
  var URL_K = 'tb_cal_url', KEY_K = 'tb_cal_key', PREF_K = 'tb_cal_prefs';
  // The default highlight colours (30 Nov 2026); "deadline" ones get a tick button
  var DEF_CATS = [
    { id: 'go', name: 'Must attend', color: '#00FF00', deadline: false },
    { id: 'might', name: 'Might attend', color: '#D8E4BC', deadline: false },
    { id: 'soft', name: 'Deadline not burdensome', color: '#E6B8B7', deadline: true },
    { id: 'dl', name: 'Burdensome deadline', color: '#FF0000', deadline: true },
    { id: 'off', name: 'Day off', color: '#B8CCE4', deadline: false },
    { id: 'teach', name: 'Course I am teaching', color: '#33CCCC', deadline: false }
  ];
  var TICK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 8.4l2.4 2.4 5-5.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var C = { loaded: false, loading: false, err: '', errAt: 0, events: [], weeks: {}, cats: [], at: 0, orig: {}, unsaved: {} };
  var V = { sel: '', from: '', to: '', goToday: true, connErr: '', edit: null, pending: null };
  var P = (function () { try { return JSON.parse(localStorage.getItem(PREF_K)) || {}; } catch (e) { return {}; } })();
  if (P.showTasks === undefined) P.showTasks = false;
  if (P.dayTasks === undefined) P.dayTasks = true;
  if (P.weekCal === undefined) P.weekCal = true;   // Week view: "Show calendar" switch
  function savePrefs() { try { localStorage.setItem(PREF_K, JSON.stringify(P)); } catch (e) { /* private window: not remembered */ } }
  // MEM holds the link and key for this page only when the browser won't store them (private window)
  var MEM = {};
  function lget(k) { if (MEM[k]) return MEM[k]; try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lset(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { MEM[k] = v; return false; } }
  function ldel(k) { delete MEM[k]; try { localStorage.removeItem(k); } catch (e) { /* nothing to do */ } }
  function connected() { return !!(lget(URL_K) && lget(KEY_K)); }
  // Only a Google Apps Script web link is accepted, so the key is never sent anywhere else.
  function validUrl(u) { return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u); }

  // ---- Talking to calendar.gs -------------------------------------------------------------
  // A plain-text POST is a "simple request", so the browser needs no extra permission (CORS).
  function api(fn, args, ok, fail, url, key) {
    url = url || lget(URL_K); key = key || lget(KEY_K);
    fetch(url, { method: 'POST', body: JSON.stringify({ key: key, fn: fn, args: args || [] }), redirect: 'follow', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
      .then(function (r) { return r.json(); })
      .then(function (res) { if (res && res.ok) { if (ok) ok(res.result); } else if (fail) fail((res && res.error) || 'Unknown error'); })
      .catch(function (e) { if (fail) fail('No connection to the calendar (' + (e && e.message || e) + ')'); });
  }
  function take(d) {
    C.events = (d.events || []).map(norm);
    // A copy of each event as the sheet has it, to see what this device changed (rev3e).
    C.orig = {}; C.events.forEach(function (x) { C.orig[x.id] = JSON.stringify(x); });
    // Changes that couldn't be saved yet stay on screen, marked "not saved" (rev3e).
    Object.keys(C.unsaved).forEach(function (id) {
      var u = C.unsaved[id];
      C.events = C.events.filter(function (x) { return x.id !== id; });
      if (!u.del) C.events.push(u.ev);
    });
    C.weeks = d.weeks || {};
    C.cats = d.colours && d.colours.length ? d.colours : JSON.parse(JSON.stringify(DEF_CATS));
    C.loaded = true; C.err = ''; C.at = Date.now();
  }
  function norm(x) {
    ['skip', 'done', 'wdays'].forEach(function (k) { if (!Array.isArray(x[k])) x[k] = x[k] === '' || x[k] == null ? [] : String(x[k]).split(',').filter(String); });
    x.wdays = x.wdays.map(Number);
    return x;
  }
  function load(force) {
    if (C.loading || !connected()) return;
    if (C.loaded && !force && Date.now() - C.at < 60000) return;
    C.loading = true;
    api('getAll', [], function (d) { C.loading = false; take(d); window.render(); },
      function (msg) {
        C.loading = false;
        if (msg === 'Wrong key') { forget(); V.connErr = 'The calendar key was not accepted. Paste the link and key again.'; }
        else { C.err = msg; C.errAt = Date.now(); }
        // Redraw every page (rev3e), so Today and Week say that the calendar isn't loaded.
        window.render();
      });
  }
  // Task pages ask for the events of a day; the first ask starts the fetch (they redraw when it arrives)
  // A failed fetch is tried again after a minute (rev3e), instead of never.
  function eventsOn(k) {
    if (!connected()) return [];
    if (!C.loaded) { if (!C.err || Date.now() - C.errAt > 60000) load(false); return []; }
    if (C.err && Date.now() - C.errAt > 60000) load(true);
    return itemsOn(k);
  }
  // A failed save (rev3e): the change stays on screen marked "not saved", with a retry, until it is saved.
  function failed(msg) { setSave('Calendar: couldn\'t save (' + msg + ')', true); window.render(); }
  function newCid() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  // Which fields this device changed, compared with the event as it was loaded.
  function changedFields(ev) {
    var o = C.orig[ev.id] ? JSON.parse(C.orig[ev.id]) : null;
    if (!o) return null;
    return Object.keys(ev).filter(function (k) { return k.charAt(0) !== '_' && JSON.stringify(ev[k]) !== JSON.stringify(o[k]); });
  }
  function clean(ev) { var o = {}; Object.keys(ev).forEach(function (k) { if (k.charAt(0) !== '_') o[k] = ev[k]; }); return o; }
  function putEvent(ev, done) {
    ev = clean(ev);
    var i = C.events.map(function (x) { return x.id; }).indexOf(ev.id);
    if (i === -1) C.events.push(ev); else C.events[i] = ev;
    C.unsaved[ev.id] = { ev: ev };
    window.render();
    var o = C.orig[ev.id] ? JSON.parse(C.orig[ev.id]) : null;
    api('saveEvent', [ev, o ? o.updated || '' : '', changedFields(ev)], function (rec) {
      if (C.unsaved[ev.id] && C.unsaved[ev.id].ev === ev) delete C.unsaved[ev.id];
      var j = C.events.map(function (x) { return x.id; }).indexOf(ev.id);
      if (rec && rec.gone) {
        // Deleted on another device in the meantime: not brought back.
        if (j !== -1) C.events.splice(j, 1);
        delete C.orig[ev.id]; setSave('That calendar entry was deleted on another device', true);
      } else if (rec && rec.id) {
        rec = norm(rec); C.orig[rec.id] = JSON.stringify(rec);
        if (j !== -1 && C.events[j] === ev) C.events[j] = rec;
        setSave('Saved');
      }
      window.render();
      if (done) done(rec);
    }, failed);
  }
  function delEvent(id) {
    C.events = C.events.filter(function (x) { return x.id !== id; });
    C.unsaved[id] = { del: true };
    window.render();
    api('deleteEvent', [id], function () { delete C.unsaved[id]; delete C.orig[id]; setSave('Deleted'); window.render(); }, failed);
  }
  // Tries every unsaved calendar change again.
  function retry() {
    var u = C.unsaved; C.unsaved = {};
    Object.keys(u).forEach(function (id) { if (u[id].del) delEvent(id); else putEvent(u[id].ev); });
    if (C.err) { C.err = ''; load(true); }
  }
  // The warning line on Today and Week (rev3e): the calendar didn't load, or a change isn't saved yet.
  function notice() {
    if (!connected()) return '';
    var n = Object.keys(C.unsaved).length;
    if (n) return '<div class="c-warn" role="status">' + n + ' calendar change' + (n > 1 ? 's' : '') + ' not saved yet. <button class="btn" data-c="retrysave">Try again</button></div>';
    if (C.err) return '<div class="c-warn" role="status">Calendar not loaded, so events may be missing. <button class="btn" data-c="retrysave">Try again</button></div>';
    return '';
  }
  function forget() { ldel(URL_K); ldel(KEY_K); C.loaded = false; C.events = []; C.weeks = {}; C.cats = []; C.orig = {}; C.unsaved = {}; }

  // ---- Dates ------------------------------------------------------------------------------
  function isoYearWeek(k) { var th = addDays(mondayOf(k), 3); return th.slice(0, 4) + '-W' + ('0' + isoWeek(k)).slice(-2); }
  function between(a, b) { return Math.round((pd(b) - pd(a)) / 864e5); }
  function dim(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
  function shortD(k) { return k.slice(8, 10) + '.' + k.slice(5, 7) + '.'; }
  // Typed times: 24-hour hh:mm (also 1430, 14.30, 9). '' for empty, null if wrong.
  function parseT(v) {
    v = String(v || '').trim(); if (!v) return '';
    var m = v.match(/^(\d{1,2})(?:[:.]?(\d{2}))?$/); if (!m) return null;
    var h = +m[1], mi = m[2] ? +m[2] : 0; if (h > 23 || mi > 59) return null;
    return ('0' + h).slice(-2) + ':' + ('0' + mi).slice(-2);
  }
  // Does entry x (possibly repeating) start on day s?
  function startsOn(x, s) {
    if (s === x.day) return true;
    if (!x.rep || s < x.day || (x.until && s > x.until)) return false;
    var a = pd(x.day), b = pd(s);
    if (x.rep === 'daily') return true;
    if (x.rep === 'weekly') {
      var wks = Math.round((pd(mondayOf(s)) - pd(mondayOf(x.day))) / 6048e5), every = +x.every || 1;
      var wd = x.wdays && x.wdays.length ? x.wdays : [a.getUTCDay()];
      return wks % every === 0 && wd.indexOf(b.getUTCDay()) !== -1;
    }
    if (x.rep === 'monthly') {
      var months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
      if (months % (+x.every || 1) !== 0) return false;
      var last = dim(b.getUTCFullYear(), b.getUTCMonth());
      if (x.mmode === 'nth') {
        if (b.getUTCDay() !== +x.nwd) return false;
        return +x.nth === -1 ? b.getUTCDate() + 7 > last : Math.ceil(b.getUTCDate() / 7) === +x.nth;
      }
      var md = x.mday ? +x.mday : a.getUTCDate();
      return md === -1 ? b.getUTCDate() === last : b.getUTCDate() === Math.min(md, last);
    }
    // Yearly on 29 February: on 28 February in other years (rev3e).
    if (x.rep === 'yearly') {
      if (a.getUTCMonth() === 1 && a.getUTCDate() === 29 && dim(b.getUTCFullYear(), 1) === 28) return b.getUTCMonth() === 1 && b.getUTCDate() === 28;
      return a.getUTCDate() === b.getUTCDate() && a.getUTCMonth() === b.getUTCMonth();
    }
    return false;
  }
  // Every entry shown on day k: entries over several days on each of their days, repeats on each date
  function itemsOn(k) {
    var out = [];
    C.events.forEach(function (x) {
      var len = x.end && x.end > x.day ? between(x.day, x.end) : 0;
      for (var dd = 0; dd <= len; dd++) {
        var s = addDays(k, -dd);
        if (s < x.day && !x.rep) break;
        if (startsOn(x, s) && x.skip.indexOf(s) === -1) {
          out.push(Object.assign({}, x, { _start: s, _end: len ? addDays(s, len) : '', _first: dd === 0, _last: dd === len }));
          break;
        }
      }
    });
    return out.sort(function (a, b) { var ta = a._first ? (a.time || '99') : '00', tb = b._first ? (b.time || '99') : '00'; return ta < tb ? -1 : ta > tb ? 1 : 0; });
  }
  function tasksOn(k) { return all().filter(function (t) { return isTask(t) && onDay(t, k); }); }

  // ---- Colours ----------------------------------------------------------------------------
  function cat(id) { for (var i = 0; i < C.cats.length; i++) if (C.cats[i].id === id) return C.cats[i]; return null; }
  function inkFor(hex) { var n = parseInt(String(hex).slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return (0.299 * r + 0.587 * g + 0.114 * b) > 140 ? '#111111' : '#FFFFFF'; }
  function hl(c) { return c ? ' style="background:' + esc(c.color) + ';color:' + inkFor(c.color) + '"' : ''; }
  function isDone(it) { return it.done.indexOf(it._start) !== -1; }
  function chip(it, big, extra) {
    var c = cat(it.cat), dl = !!(c && c.deadline), dn = dl && isDone(it), lead = '';
    if (!big) {
      if (it._first && it._end) lead = it.time ? '<b>' + esc(it.time) + ' →</b>' : '';
      else if (it._first) lead = it.time ? '<b>' + esc(it.time) + (it.etime ? '–' + esc(it.etime) : '') + '</b>' : '';
      else lead = '<b>→' + (it._last && it.etime ? ' ' + esc(it.etime) : '') + '</b>';
    }
    return '<span class="c-it' + (c ? '' : ' plain') + (dn ? ' done' : '') + (extra ? ' c-x' : '') + '" role="button" tabindex="0" data-c="item" data-id="' + esc(it.id) + '" data-occ="' + it._start + '"' + hl(c) +
      ' title="' + esc((it.time ? it.time + ' ' : '') + it.text + (c ? ' · ' + c.name : '')) + '">' +
      (dl ? '<span class="c-tick' + (dn ? ' on' : '') + '" role="button" data-c="tick" data-id="' + esc(it.id) + '" data-occ="' + it._start + '" aria-label="' + (dn ? 'Mark as not done' : 'Mark as done') + '" title="' + (dn ? 'Done. Click to undo' : 'Mark as done') + '">' + (dn ? TICK : '') + '</span>' : '') +
      lead + '<span class="c-tx">' + esc(it.text) + (C.unsaved[it.id] ? ' <em class="c-ns">(not saved)</em>' : '') + '</span>' +
      (!big && it.rep ? '<span class="c-ln" aria-label="repeats">↻</span>' : '') + (!big && it.link ? '<span class="c-ln" aria-label="has a link">🔗</span>' : '') + '</span>';
  }
  var NTH = [[1, 'first'], [2, 'second'], [3, 'third'], [4, 'fourth'], [-1, 'last']];
  var WDL = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];
  function repText(x) {
    if (x.rep === 'monthly') {
      var ev = +x.every > 1 ? 'Every ' + x.every + ' months' : 'Every month';
      if (x.mmode === 'nth') return ev + ' on the ' + (NTH.filter(function (n) { return n[0] === +x.nth; })[0] || [0, ''])[1] + ' ' + (WDL.filter(function (w) { return w[0] === +x.nwd; })[0] || [0, ''])[1];
      var md = x.mday ? +x.mday : pd(x.day).getUTCDate();
      return ev + ' on the ' + (md === -1 ? 'last day' : md + '.');
    }
    if (x.rep === 'weekly') {
      var wd = (x.wdays.length ? x.wdays : [dow(x.day)]).slice().sort(function (p, q) { return ((p + 6) % 7) - ((q + 6) % 7); });
      return (+x.every > 1 ? 'Every ' + x.every + ' weeks' : 'Every week') + ' on ' + wd.map(function (d) { return DAYS[d].slice(0, 3); }).join(', ');
    }
    return { daily: 'Every day', yearly: 'Every year' }[x.rep] || '';
  }

  // ---- On the task pages (patch 24): a quiet box with a coloured band on the left; deadlines get a full
  // coloured outline and the tick. Clicking one opens the same dialog as on the calendar page.
  function band(it) {
    var c = cat(it.cat), dl = !!(c && c.deadline), dn = dl && isDone(it);
    var tm = it._first ? (it.time ? it.time + (it.etime && !it._end ? '–' + it.etime : '') + (it._end ? ' →' : '') : '') : '→' + (it._last && it.etime ? ' ' + it.etime : '');
    var st = c ? (dl ? 'border-color:' + esc(c.color) : 'border-left-color:' + esc(c.color)) : '';
    return '<span class="c-bd' + (dl ? ' dl' : '') + (dn ? ' dn' : '') + (C.unsaved[it.id] ? ' unsaved' : '') + '" role="button" tabindex="0" data-c="item" data-id="' + esc(it.id) + '" data-occ="' + it._start + '"' + (st ? ' style="' + st + '"' : '') +
      ' title="' + esc((it.time ? it.time + ' ' : '') + it.text + (c ? ' · ' + c.name : '')) + '">' +
      (dl ? '<span class="c-tick' + (dn ? ' on' : '') + '" role="button" data-c="tick" data-id="' + esc(it.id) + '" data-occ="' + it._start + '" aria-label="' + (dn ? 'Mark as not done' : 'Mark as done') + '">' + (dn ? TICK : '') + '</span>' : '') +
      '<span class="c-tx">' + (tm ? '<strong>' + esc(tm) + '</strong> ' : '') + esc(it.text) + (C.unsaved[it.id] ? ' <em class="c-ns">(not saved)</em>' : '') + '</span></span>';
  }
  // Old fixed times still in the Hub (until they are moved): shown the same way, ⋯ menu to edit
  function legacy(k) { return all().filter(function (t) { return t.kind === 'event' && t.day === k; }).sort(function (a, b) { return a.time < b.time ? -1 : 1; }); }
  function legacyChip(t) { return '<span class="c-bd" role="button" tabindex="0" data-act="menu" data-id="' + esc(t.id) + '" title="Fixed time (not moved to the calendar yet)"><span class="c-tx"><strong>' + esc(timeText(t.time)) + '</strong> ' + esc(t.text) + '</span></span>'; }
  function chipsFor(k) { return eventsOn(k).map(band).join('') + legacy(k).map(legacyChip).join(''); }
  // Calendar events for a quick task-page row: '' when there are none
  function stack(k) { var h = chipsFor(k); return h ? '<div class="c-cal">' + h + '</div>' : ''; }
  // Quick add and the review card's meeting row: "13:00" or "13:00-14:30" + text on a day
  function quick(day, time, text) {
    if (!connected()) { toast('Connect the calendar first (Calendar tab)'); return false; }
    var p = String(time || '').split('-'), t0 = parseT(p[0]), t1 = parseT(p[1] || '');
    if (!t0) { toast('Write the time as hh:mm'); return false; }
    var id = newCid();
    putEvent(norm({ id: id, day: day || S.today, time: t0, end: '', etime: t1 || '', text: text, cat: '', link: '', addr: '', rep: '', every: '', wdays: [], mmode: '', mday: '', nth: '', nwd: '', until: '', skip: [], done: [] }));
    return id;
  }
  // Undo for quick add (rev3e): removes the event again (saved or not).
  function unquick(id) {
    if (C.unsaved[id] && !C.orig[id]) { delete C.unsaved[id]; C.events = C.events.filter(function (x) { return x.id !== id; }); }
    delEvent(id);
  }

  // ---- Drawing ----------------------------------------------------------------------------
  function range() {
    if (!V.from) {
      var t = S.today;
      V.from = mondayOf(addDays(t.slice(0, 7) + '-01', -28));   // from about a month back
      V.to = addDays(t.slice(0, 7) + '-01', 400);              // to about a year ahead
    }
  }
  function render() {
    var m = $('main'); if (!m || S.view !== 'calendar') return;
    if (!connected()) { m.innerHTML = connectHtml(); return; }
    if (!C.loaded) {
      m.innerHTML = '<div class="c-load">' + (C.err ? '<span class="c-err">' + esc(C.err) + '</span><button class="btn" data-c="retry">Try again</button>' : 'Loading the calendar…') + '</div>';
      if (!C.err) load(false); return;
    }
    load(false);   // fetches again only when the last fetch is over a minute old
    if (V.sel) { m.innerHTML = dayHtml(V.sel); return; }
    m.innerHTML = monthHtml();
    if (V.goToday) { V.goToday = false; setTimeout(function () { jump(S.today, false); }, 0); }
    setTimeout(label, 0);
  }
  function monthHtml() {
    range();
    var h = '<div class="c-wrap"><div class="c-head"><div>Wk</div><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div><div>Sun</div></div>' +
      '<button class="btn c-more-btn" data-c="earlier">Show earlier months</button>';
    for (var mon = V.from; mon <= V.to; mon = addDays(mon, 7)) {
      for (var i = 0; i < 7; i++) { var x = addDays(mon, i); if (x.slice(8) === '01') h += '<h2 class="c-month">' + MONTHS[+x.slice(5, 7) - 1] + ' ' + x.slice(0, 4) + '</h2>'; }
      var wkey = isoYearWeek(mon), wn = isoWeek(mon), note = C.weeks[wkey] || '';
      h += '<div class="c-week" data-mon="' + mon + '"><button class="c-wk" data-c="week" data-week="' + wkey + '" title="Week ' + wn + ': ' + (note ? 'edit' : 'add') + ' the week note"><span>' + wn + '</span>' + (note ? '' : '<small>+ note</small>') + '</button>' +
        '<div class="c-wnote' + (note ? '' : ' empty') + '" data-c="week" data-week="' + wkey + '"><b>Week ' + wn + '</b>' + esc(note) + '</div>';
      for (var j = 0; j < 7; j++) {
        var k = addDays(mon, j), its = itemsOn(k), ts = P.showTasks ? tasksOn(k) : [], n = 0;
        h += '<div class="c-day' + (j >= 5 ? ' we' : '') + (k === S.today ? ' today' : '') + '" data-c="day" data-day="' + k + '"><span class="c-dn">' + (k.slice(8) === '01' ? '1 ' + MONTHS[+k.slice(5, 7) - 1].slice(0, 3) : +k.slice(8)) + '</span>' +
          its.map(function (it) { n++; return chip(it, false, n > 3); }).join('') +
          ts.map(function (t) { n++; return '<span class="c-task' + (t.state === 'done' ? ' done' : '') + (n > 3 ? ' c-x' : '') + '"><i></i>' + esc(t.text) + '</span>'; }).join('') +
          (n > 3 ? '<span class="c-plus">+' + (n - 3) + ' more</span>' : '') +
          '<span class="c-add" role="button" tabindex="0" data-c="add" data-day="' + k + '" aria-label="Add to ' + esc(noDate(k)) + '">+ Add</span></div>';
      }
      h += '</div>';
    }
    return h + '<button class="btn c-more-btn" data-c="later">Show later months</button></div>';
  }
  function dayHtml(k) {
    var its = itemsOn(k), ts = tasksOn(k), wn = C.weeks[isoYearWeek(k)];
    return '<div class="c-dv">' +
      '<div class="c-dvhead"><div><h2>' + esc(longDate(k)) + '</h2><div class="c-sub">' + noDate(k) + ' · Week ' + isoWeek(k) + '</div></div>' +
      '<div class="c-dvnav"><button class="btn" data-c="prevday" aria-label="Previous day">‹</button><button class="btn" data-c="nextday" aria-label="Next day">›</button><button class="btn" data-c="back">Back to month</button></div></div>' +
      (wn ? '<div class="c-dvnote"><b>Week note:</b> ' + esc(wn) + '</div>' : '') +
      '<section><h3>Events and notes</h3><div class="c-list">' + (its.length ? its.map(function (it) {
        var t0 = it._first ? (it.time || 'All day') : (it._last && it.etime ? 'until ' + it.etime : 'All day');
        return '<div class="c-row"><span class="c-tm">' + esc(t0) + '</span><div>' + chip(it, true) +
          (it.link ? '<a href="' + esc(it.link) + '" target="_blank" rel="noopener noreferrer">Open link</a>' : '') +
          (it._end ? '<span class="c-rng">' + shortD(it._start) + (it.time ? ' ' + esc(it.time) : '') + ' – ' + shortD(it._end) + (it.etime ? ' ' + esc(it.etime) : '') + '</span>' : (it.etime ? '<span class="c-rng">' + esc(it.time || '') + ' – ' + esc(it.etime) + '</span>' : '')) +
          (it.addr ? '<span class="c-rng">📍 ' + esc(it.addr) + '</span>' : '') +
          (it.rep ? '<span class="c-rng">↻ ' + esc(repText(it)) + (it.until ? ' until ' + noDate(it.until) : '') + '</span>' : '') + '</div></div>';
      }).join('') : '<div class="c-empty">Nothing on this day yet.</div>') + '</div></section>' +
      '<div><button class="btn pri" data-c="add" data-day="' + k + '">+ Add event or note</button></div>' +
      '<label class="c-toggle"><input type="checkbox" data-c="daytasks"' + (P.dayTasks ? ' checked' : '') + '> Show tasks</label>' +
      (P.dayTasks ? '<section><h3>Tasks</h3><div class="c-list">' + (ts.length ? ts.map(function (t) {
        return '<div class="c-dvtask' + (t.state === 'done' ? ' done' : '') + '"><button data-act="tick" data-id="' + esc(t.id) + '" aria-label="Tick off"></button>' + esc(t.text) + '</div>';
      }).join('') : '<div class="c-empty">No tasks on this day.</div>') + '</div></section>' : '') +
      '</div>';
  }
  function connectHtml() {
    return '<form class="c-connect" data-c="connectform"><h2>Connect the calendar</h2>' +
      '<p>The calendar is kept in its own Google Sheet in your other Google account (not the hub\'s). Paste the web link and the key from that calendar script. They are only saved in this browser.</p>' +
      (V.connErr ? '<div class="c-err">' + esc(V.connErr) + '</div>' : '') +
      '<label>Calendar web link<input id="c_url" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" value="' + esc(lget(URL_K)) + '"></label>' +
      '<label>Calendar key<input id="c_key" type="password" autocomplete="off"></label>' +
      '<div><button class="btn pri" type="submit">Connect</button></div></form>';
  }
  // Puts the week of day k at the top (just under the weekday header)
  function jump(k, smooth) {
    var row = document.querySelector('.c-week[data-mon="' + mondayOf(k) + '"]');
    if (row && row.previousElementSibling && row.previousElementSibling.classList.contains('c-month')) row = row.previousElementSibling;   // keep the month name in view
    if (row) row.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  }
  // The heading shows the month you are looking at
  function label() {
    if (S.view !== 'calendar' || V.sel) return;
    var head = document.querySelector('.c-head'), h1 = document.querySelector('#top h1'); if (!head || !h1) return;
    var y = head.getBoundingClientRect().bottom, rows = document.querySelectorAll('.c-week');
    for (var i = 0; i < rows.length; i++) if (rows[i].getBoundingClientRect().bottom > y + 30) { var mid = addDays(rows[i].dataset.mon, 3); h1.textContent = MONTHS[+mid.slice(5, 7) - 1] + ' ' + mid.slice(0, 4); return; }
  }
  window.addEventListener('scroll', label, { passive: true });
  document.addEventListener('DOMContentLoaded', function () { var m = $('main'); if (m) m.addEventListener('scroll', label, { passive: true }); });

  // ---- Dialogs ------------------------------------------------------------------------------
  function closeDlg() { var o = $('c_ov'); if (o) o.remove(); V.edit = null; V.pending = null; closeCal(); }
  function openDlg(html) {
    var keep = V.edit, keepP = V.pending; closeDlg(); V.edit = keep; V.pending = keepP;
    var o = document.createElement('div'); o.className = 'c-ov'; o.id = 'c_ov';
    o.innerHTML = '<div class="c-dlg" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(o);
    var f = o.querySelector('input:not([type=color]):not([type=checkbox]):not([type=radio]),textarea'); if (f) f.focus();
  }
  function swatches(sel) {
    return '<div class="c-sws" id="c_sws">' + [{ id: '', name: 'No colour' }].concat(C.cats).map(function (c) {
      var st = c.color ? hl(c) : ' style="background:var(--bg);color:var(--muted);border-color:var(--line)"';
      return '<button type="button" class="c-sw' + (c.id === sel ? ' sel' : '') + '" data-c="sw" data-sw="' + esc(c.id) + '"' + st + '>' + esc(c.name) + '</button>';
    }).join('') + '</div>';
  }
  var TIN = 'type="text" inputmode="numeric" placeholder="hh:mm" autocomplete="off"';
  function sel(id, opts, v) { return '<select id="' + id + '">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (String(o[0]) === String(v) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>'; }
  function itemDlg(day, it) {
    var series = !!(it && it.rep);
    V.edit = { id: it ? it.id : null, cat: it ? it.cat : '', occ: day, series: series };
    var shift = it ? between(it.day, day) : 0, endDay = it && it.end ? addDays(it.end, shift) : '';
    var adv = !!(it && (it.addr || it.rep)), mon = it && it.rep === 'monthly', d0 = pd(day);
    var days = []; for (var i = 1; i <= 31; i++) days.push([i, i + '.']); days.push([-1, 'last day']);
    openDlg('<h2>' + (it ? 'Edit entry' + (series ? ' <span class="meta">(repeats)</span>' : '') : 'Add to ' + esc(longDate(day))) + '</h2>' +
      '<label>Text<input id="cf_text" value="' + (it ? esc(it.text) : '') + '" placeholder="Event, deadline or note" maxlength="300"></label>' +
      '<div class="c-fr"><label>Starts' + dIn('id="cf_day"', day) + '</label><label>Time (optional)<input id="cf_time" ' + TIN + ' value="' + esc(it ? it.time : '') + '"></label></div>' +
      '<div class="c-fr"><label>Ends (optional, for several days)' + dIn('id="cf_end"', endDay) + '</label><label>End time (optional)<input id="cf_etime" ' + TIN + ' value="' + esc(it ? it.etime : '') + '"></label></div>' +
      '<label>Link (optional)<span class="c-lrow"><input type="url" id="cf_link" value="' + esc(it ? it.link : '') + '" placeholder="https://…" maxlength="1000"><a class="btn" id="cf_open" target="_blank" rel="noopener noreferrer" href="' + esc(it && it.link ? it.link : '#') + '"' + (it && it.link ? '' : ' hidden') + '>Open</a></span></label>' +
      '<label>Colour</label>' + swatches(V.edit.cat) +
      '<div><button type="button" class="c-linkbtn" data-c="moreopts">' + (adv ? 'Fewer options ▾' : 'More options ▸') + '</button></div>' +
      '<div id="cf_adv" class="c-adv"' + (adv ? '' : ' hidden') + '>' +
        '<label>Address<input id="cf_addr" value="' + esc(it ? it.addr : '') + '" placeholder="Where it happens" maxlength="300"></label>' +
        '<div class="c-fr"><label>Repeats' + sel('cf_rep', [['', 'Does not repeat'], ['daily', 'Every day'], ['weekly', 'Weekly (pick days)'], ['monthly', 'Monthly (pick a date or weekday)'], ['yearly', 'Every year']], it ? it.rep : '') + '</label>' +
        '<label>Until (optional)' + dIn('id="cf_until"', it ? it.until : '') + '</label></div>' +
        '<div id="cf_wk" class="c-wkopts"' + (it && it.rep === 'weekly' ? '' : ' hidden') + '><span>Every</span><input id="cf_every" class="c-num" type="text" inputmode="numeric" value="' + (it && it.rep === 'weekly' && it.every ? esc(it.every) : 1) + '" aria-label="Number of weeks"><span>week(s) on</span><div class="c-wdays">' +
          [1, 2, 3, 4, 5, 6, 0].map(function (w) { var on = it && it.wdays.length ? it.wdays.indexOf(w) !== -1 : w === d0.getUTCDay(); return '<label class="c-wd"><input type="checkbox" data-wd="' + w + '"' + (on ? ' checked' : '') + '>' + DAYS[w].slice(0, 3) + '</label>'; }).join('') + '</div></div>' +
        '<div id="cf_mo" class="c-moopts"' + (mon ? '' : ' hidden') + '>' +
          '<div class="c-wkopts"><span>Every</span><input id="cf_mevery" class="c-num" type="text" inputmode="numeric" value="' + (mon && it.every ? esc(it.every) : 1) + '" aria-label="Number of months"><span>month(s)</span></div>' +
          '<label class="c-radio"><input type="radio" name="cf_mmode" value="day"' + (!mon || it.mmode !== 'nth' ? ' checked' : '') + '> On the ' + sel('cf_mday', days, mon && it.mday ? it.mday : d0.getUTCDate()) + '</label>' +
          '<label class="c-radio"><input type="radio" name="cf_mmode" value="nth"' + (mon && it.mmode === 'nth' ? ' checked' : '') + '> On the ' + sel('cf_nth', NTH, mon && it.nth ? it.nth : Math.min(4, Math.ceil(d0.getUTCDate() / 7))) + sel('cf_nwd', WDL, mon && it.nwd !== '' && it.nwd != null ? it.nwd : d0.getUTCDay()) + '</label>' +
          '<p class="c-note">On the 31st, months with fewer days use their last day.</p></div>' +
      '</div>' +
      '<div class="c-btns">' + (it ? '<button class="btn c-left" data-c="del">Delete</button>' : '') + '<button class="btn" data-c="cancel">Cancel</button><button class="btn pri" data-c="save">Save</button></div>');
  }
  function readForm() {
    var bad = false;
    function f(id, fn) { var el = $(id), v = fn(el.value); el.classList.toggle('bad', v === null); if (v === null && !bad) { bad = true; el.focus(); } return v; }
    var txt = $('cf_text').value.trim(); if (!txt) { $('cf_text').focus(); return null; }
    var day = f('cf_day', parseNo), time = f('cf_time', parseT), en = f('cf_end', parseNo), et = f('cf_etime', parseT), until = f('cf_until', parseNo);
    if (day === '') { $('cf_day').classList.add('bad'); $('cf_day').focus(); bad = true; }
    if (bad) { toast('Dates as dd.mm.yyyy, times as hh:mm (24 hours)'); return null; }
    var lk = $('cf_link').value.trim();
    var r = { text: txt, day: day, time: time, end: en && en > day ? en : '', etime: et, cat: V.edit.cat,
      link: lk && !/^https?:\/\//i.test(lk) ? 'https://' + lk : lk, addr: $('cf_addr').value.trim(), rep: $('cf_rep').value,
      every: '', wdays: [], mmode: '', mday: '', nth: '', nwd: '' };
    r.until = r.rep ? until : '';
    if (r.rep === 'weekly') {
      r.every = String(Math.max(1, parseInt($('cf_every').value, 10) || 1));
      r.wdays = [].slice.call(document.querySelectorAll('#c_ov [data-wd]:checked')).map(function (c) { return +c.dataset.wd; });
      if (!r.wdays.length) r.wdays = [dow(day)];
    } else if (r.rep === 'monthly') {
      r.every = String(Math.max(1, parseInt($('cf_mevery').value, 10) || 1));
      r.mmode = (document.querySelector('#c_ov [name=cf_mmode]:checked') || {}).value || 'day';
      r.mday = $('cf_mday').value; r.nth = $('cf_nth').value; r.nwd = $('cf_nwd').value;
    }
    return r;
  }
  function find(id) { return C.events.filter(function (x) { return x.id === id; })[0]; }
  function save() {
    var r = readForm(); if (!r) return;
    var ed = V.edit;
    if (ed.id && ed.series) { V.pending = { kind: 'save', rec: r, ed: ed }; askScope('save'); return; }
    var old = ed.id ? find(ed.id) : null;
    putEvent(norm(Object.assign({ id: ed.id || newCid(), skip: [], done: [] }, old ? { skip: old.skip, done: old.done, created: old.created } : {}, r)));
    closeDlg();
  }
  function askScope(kind) {
    var ed = V.pending ? V.pending.ed : V.edit;
    if (!V.pending) V.pending = { kind: kind, ed: ed };
    openDlg('<h2>' + (kind === 'del' ? 'Delete' : 'Change') + ' a repeating entry</h2><p class="c-note">This entry repeats. Do you want to ' + (kind === 'del' ? 'delete' : 'change') + ' only ' + esc(longDate(ed.occ)) + ', or every date in the series?</p>' +
      '<div class="c-btns"><button class="btn c-left" data-c="cancel">Cancel</button><button class="btn" data-c="one">Only this date</button><button class="btn pri" data-c="alld">All dates</button></div>');
  }
  function applyScope(scope) {
    var p = V.pending; if (!p) return closeDlg();
    var src = find(p.ed.id); if (!src) return closeDlg();
    src = Object.assign({}, src);
    if (scope === 'one') {
      src.skip = src.skip.concat([p.ed.occ]); putEvent(src);
      if (p.kind === 'save') putEvent(norm(Object.assign({ id: newCid(), skip: [], done: src.done.indexOf(p.ed.occ) !== -1 && p.rec.day === p.ed.occ ? [p.ed.occ] : [] }, p.rec, { rep: '', until: '', every: '', wdays: [], mmode: '', mday: '', nth: '', nwd: '' })));
    } else if (p.kind === 'del') delEvent(src.id);
    else {
      // All dates: move the whole series by as much as this date was moved
      var shift = between(p.ed.occ, p.rec.day), len = p.rec.end ? between(p.rec.day, p.rec.end) : 0, start = addDays(src.day, shift);
      // Since rev3e the whole series moves: its weekdays (unless you picked new ones), and the dates
      // you had removed or ticked, move by the same number of days.
      var rec = Object.assign({}, p.rec);
      if (shift) {
        var sameWd = JSON.stringify((rec.wdays || []).slice().sort()) === JSON.stringify((src.wdays.length ? src.wdays : [dow(src.day)]).slice().sort());
        if (rec.rep === 'weekly' && src.rep === 'weekly' && sameWd) rec.wdays = (src.wdays.length ? src.wdays : [dow(src.day)]).map(function (w) { return ((w + shift) % 7 + 7) % 7; });
        src.skip = src.skip.map(function (d) { return addDays(d, shift); });
        src.done = src.done.map(function (d) { return addDays(d, shift); });
      }
      putEvent(norm(Object.assign(src, rec, { day: start, end: len ? addDays(start, len) : '' })));
    }
    closeDlg();
  }
  function weekDlg(wkey) {
    V.edit = { week: wkey };
    openDlg('<h2>Note for week ' + (+wkey.split('W')[1]) + '</h2><label>Week note<textarea id="cf_week" rows="3" maxlength="1000" placeholder="Shown across the whole week (Shift+Enter for a new line)">' + esc(C.weeks[wkey] || '') + '</textarea></label>' +
      '<div class="c-btns">' + (C.weeks[wkey] ? '<button class="btn c-left" data-c="delweek">Remove note</button>' : '') + '<button class="btn" data-c="cancel">Cancel</button><button class="btn pri" data-c="saveweek">Save</button></div>');
  }
  function saveWeek(text) {
    var k = V.edit.week; if (text) C.weeks[k] = text; else delete C.weeks[k];
    closeDlg(); window.render();
    api('saveWeek', [k, text], function () { setSave('Saved'); }, failed);
  }
  function colsDlg() {
    V.edit = { cols: true };
    openDlg('<h2>Colours</h2><div class="c-catlist">' + C.cats.map(function (c, i) {
      return '<div class="c-catrow"><input type="color" id="cc_' + i + '" value="' + esc(c.color) + '" aria-label="Colour for ' + esc(c.name) + '"><input class="c-name" id="cn_' + i + '" value="' + esc(c.name) + '" maxlength="60" aria-label="Name">' +
        '<label class="c-dlflag"><input type="checkbox" id="cd_' + i + '"' + (c.deadline ? ' checked' : '') + '> Deadline</label><button class="c-x" data-c="delcat" data-i="' + i + '" title="Remove this colour" aria-label="Remove">✕</button></div>';
    }).join('') + '</div>' +
      '<div class="c-catrow"><input type="color" id="cc_new" value="#FFD966" aria-label="New colour"><input class="c-name" id="cn_new" placeholder="New colour category" maxlength="60"><button class="btn" data-c="addcat">Add</button></div>' +
      '<p class="c-note">Deadline colours get a tick button, so you can mark them as done.</p>' +
      '<div class="c-btns"><button class="btn c-left" data-c="defcols">Back to my defaults</button><button class="btn" data-c="cancel">Cancel</button><button class="btn pri" data-c="savecols">Save</button></div>');
    V.cols = JSON.parse(JSON.stringify(C.cats));
  }
  // Keeps what was typed in the colour dialog before it is drawn again
  function keepCols() {
    V.cols.forEach(function (c, i) { var col = $('cc_' + i), nm = $('cn_' + i), d = $('cd_' + i); if (col) c.color = col.value.toUpperCase(); if (nm && nm.value.trim()) c.name = nm.value.trim(); if (d) c.deadline = d.checked; });
  }
  function redrawCols() { var keep = C.cats; C.cats = V.cols; var v = V.cols; colsDlg(); V.cols = v; C.cats = keep; }

  // ---- Clicks -----------------------------------------------------------------------------
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t.id === 'c_ov') { closeDlg(); return; }
    var el = t.closest('[data-c]'); if (!el) return;
    var a = el.dataset.c;
    if (a === 'connectform' || a === 'daytasks') return;
    e.preventDefault();
    if (a === 'tick') {
      e.stopPropagation();
      var x = find(el.dataset.id); if (!x) return;
      x = Object.assign({}, x); var o = el.dataset.occ;
      x.done = x.done.indexOf(o) !== -1 ? x.done.filter(function (d) { return d !== o; }) : x.done.concat([o]);
      putEvent(x); return;
    }
    if (a === 'item') { var it = find(el.dataset.id); if (it) itemDlg(el.dataset.occ || it.day, it); return; }
    if (a === 'add') { itemDlg(el.dataset.day, null); return; }
    if (a === 'week') { weekDlg(el.dataset.week); return; }
    if (a === 'day') { V.sel = el.dataset.day; render(); $('main').scrollTop = 0; window.scrollTo(0, 0); return; }
    if (a === 'back') { var k = V.sel; V.sel = ''; render(); jump(k, false); return; }
    if (a === 'prevday' || a === 'nextday') { V.sel = addDays(V.sel, a === 'prevday' ? -1 : 1); render(); return; }
    if (a === 'today') { V.sel = ''; render(); jump(S.today, true); return; }
    if (a === 'tasks') { P.showTasks = !P.showTasks; savePrefs(); renderTop(); render(); return; }
    if (a === 'cols') { colsDlg(); return; }
    if (a === 'weekcal') { P.weekCal = !P.weekCal; savePrefs(); window.render(); return; }
    if (a === 'retry') { C.err = ''; render(); return; }
    if (a === 'retrysave') { retry(); return; }
    if (a === 'calbackup') { calBackup(el); return; }
    if (a === 'earlier') {
      var m = $('main'), before = document.documentElement.scrollHeight, beforeM = m.scrollHeight;
      V.from = addDays(V.from, -26 * 7); render();
      m.scrollTop += m.scrollHeight - beforeM; window.scrollBy(0, document.documentElement.scrollHeight - before); return;
    }
    if (a === 'later') { V.to = addDays(V.to, 26 * 7); render(); return; }
    if (a === 'forget') { forget(); V.connErr = ''; setSave('The calendar link and key were removed from this browser'); render(); if (S.view === 'settings') renderMain(); return; }
    if (a === 'reconnect') { forget(); V.connErr = ''; S.view = 'calendar'; window.render(); return; }
    // In a dialog
    if (a === 'cancel') { closeDlg(); return; }
    if (a === 'save') { save(); return; }
    if (a === 'del') { if (V.edit.series) { V.pending = null; askScope('del'); return; } delEvent(V.edit.id); closeDlg(); return; }
    if (a === 'one' || a === 'alld') { applyScope(a === 'one' ? 'one' : 'all'); return; }
    if (a === 'moreopts') { var adv = $('cf_adv'); adv.hidden = !adv.hidden; el.textContent = adv.hidden ? 'More options ▸' : 'Fewer options ▾'; return; }
    if (a === 'sw') { V.edit.cat = el.dataset.sw; document.querySelectorAll('#c_sws .c-sw').forEach(function (b) { b.classList.toggle('sel', b === el); }); return; }
    if (a === 'saveweek') { saveWeek($('cf_week').value.trim()); return; }
    if (a === 'delweek') { saveWeek(''); return; }
    if (a === 'addcat') {
      var nm = $('cn_new').value.trim(); if (!nm) { $('cn_new').focus(); return; }
      keepCols(); V.cols.push({ id: 'k' + Date.now().toString(36), name: nm, color: $('cc_new').value.toUpperCase(), deadline: false }); redrawCols(); return;
    }
    if (a === 'delcat') { keepCols(); V.cols.splice(+el.dataset.i, 1); redrawCols(); return; }
    if (a === 'defcols') { V.cols = JSON.parse(JSON.stringify(DEF_CATS)); redrawCols(); return; }
    if (a === 'savecols') {
      keepCols(); C.cats = V.cols; closeDlg(); window.render();
      api('saveColours', [C.cats], function () { setSave('Saved'); }, failed); return;
    }
  });
  document.addEventListener('submit', function (e) {
    if (!e.target.closest('[data-c="connectform"]')) return;
    e.preventDefault();
    var url = $('c_url').value.trim(), key = $('c_key').value.trim();
    if (!validUrl(url)) { V.connErr = 'That is not a Google Apps Script web link (it should start with https://script.google.com/macros/s/ and end with /exec).'; render(); return; }
    if (!key) { $('c_key').focus(); return; }
    V.connErr = ''; $('main').querySelector('button[type=submit]').textContent = 'Checking…';
    api('getAll', [], function (d) {
      var kept = lset(URL_K, url) & lset(KEY_K, key);
      take(d); V.goToday = true; render();
      if (!kept) toast('This browser won\'t save the calendar key (private window?), so it works until you close the page.');
    }, function (msg) { V.connErr = msg === 'Wrong key' ? 'The key was not accepted. Check it and try again.' : msg; render(); }, url, key);
  });
  document.addEventListener('change', function (e) {
    if (e.target.dataset && e.target.dataset.c === 'daytasks') { P.dayTasks = e.target.checked; savePrefs(); render(); }
    if (e.target.id === 'cf_rep') { $('cf_wk').hidden = e.target.value !== 'weekly'; $('cf_mo').hidden = e.target.value !== 'monthly'; }
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'cf_link') { var o = $('cf_open'), v = e.target.value.trim(); o.hidden = !v; o.href = v && !/^https?:\/\//i.test(v) ? 'https://' + v : (v || '#'); }
  });
  // Keys inside a calendar dialog stay there (the board's shortcuts don't react); Esc closes, Enter saves.
  document.addEventListener('keydown', function (e) {
    var o = $('c_ov');
    if (o && (o.contains(e.target) || e.key === 'Escape')) {
      e.stopPropagation();
      if (e.key === 'Escape') { if ($('calpop')) closeCal(); else closeDlg(); e.preventDefault(); }
      else if (e.key === 'Enter' && (e.target.tagName === 'INPUT' || (e.target.id === 'cf_week' && !e.shiftKey))) { var b = o.querySelector('[data-c="save"],[data-c="saveweek"]'); if (b) { e.preventDefault(); closeCal(); b.click(); } }
      return;
    }
    if (S.view === 'calendar' && V.sel && e.key === 'Escape' && !$('menu')) { V.sel = ''; render(); }
    // A chip or "+ Add" picked with the keyboard opens like a click
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset && /^(item|add|tick)$/.test(e.target.dataset.c || '')) { e.preventDefault(); e.target.click(); }
  }, true);

  // "Download calendar backup" (rev3e): the calendar sheet as an Excel file, straight to this device.
  function calBackup(btn) {
    btn.disabled = true; btn.textContent = 'Making the file…';
    api('backup', [], function (f) {
      btn.disabled = false; btn.textContent = 'Download calendar backup';
      try { saveB64File(f.name, f.data); setSave('Calendar backup downloaded'); } catch (e) { setSave('Couldn\'t save the calendar backup: ' + e.message, true); }
    }, function (msg) {
      btn.disabled = false; btn.textContent = 'Download calendar backup';
      setSave(/permission|authori|Unknown request/i.test(msg) ? 'The calendar script isn\'t updated yet: paste the new calendar.gs, deploy a new version and run testCalendarDownload once' : 'Calendar backup failed: ' + msg, true);
    });
  }

  return {
    render: render,
    load: load,
    // Coming back to an open board (rev3e): fetch the calendar again if it is over 2 minutes old.
    wake: function () { if (connected() && Date.now() - C.at > 120000) load(true); },
    notice: notice,
    unquick: unquick,
    connected: connected,
    // Coming into the calendar: start at today's week and fetch fresh events
    enter: function () { V.sel = ''; V.goToday = true; load(false); },
    title: function () { return V.sel ? longDate(V.sel) : MONTHS[+S.today.slice(5, 7) - 1] + ' ' + S.today.slice(0, 4); },
    tools: function () {
      return '<button class="btn" data-c="today">Today</button><button class="btn' + (P.showTasks ? ' on' : '') + '" data-c="tasks" aria-pressed="' + P.showTasks + '" title="Show the tasks placed on each day">' + (P.showTasks ? 'Hide tasks' : 'Show tasks') + '</button><button class="btn" data-c="cols">Colours</button>';
    },
    // Patch 24: the calendar on the task pages
    chips: chipsFor,
    stack: stack,
    quick: quick,
    weekOn: function () { return P.weekCal; },
    weekSwitch: function () { return connected() ? '<button class="btn' + (P.weekCal ? ' on' : '') + '" data-c="weekcal" aria-pressed="' + P.weekCal + '">' + (P.weekCal ? 'Hide calendar' : 'Show calendar') + '</button>' : ''; },
    // Today's calendar line for the printout: "09:00–10:00 Meeting · Deadline"
    printLine: function (k) {
      return eventsOn(k).map(function (it) { return (it._first && it.time ? '<b>' + esc(it.time + (it.etime && !it._end ? '–' + it.etime : '')) + '</b> ' : '') + esc(it.text); })
        .concat(legacy(k).map(function (e) { return '<b>' + timeText(e.time) + '</b> ' + esc(e.text); })).join(' · ');
    },
    settingsHtml: function () {
      return '<section><h3>Calendar</h3><div class="srow"><label>On this device</label><span class="meta">' + (connected() ? 'Connected to your calendar sheet.' : 'Not connected. Open the Calendar tab to connect.') + '</span></div>' +
        (connected() ? '<div class="srow"><label>Connection</label><button class="btn" data-c="reconnect">Use another link or key</button> <button class="btn" data-c="forget">Forget the calendar key on this device</button></div>' +
          '<div class="srow"><label>Backup</label><button class="btn" data-c="calbackup">Download calendar backup</button> <span class="meta">An Excel copy of your calendar sheet, saved straight to this device.</span></div>' : '') +
        '</section>';
    }
  };
})();

// ---- Start -------------------------------------------------------------------------------
startFromCache();
load(false);
