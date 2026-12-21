(function () {
  'use strict';
  // The trip itself is not in this repo. It loads from the database once a phone has been unlocked.
  var API = 'https://oekhvdicoykiwfpmoefc.supabase.co/rest/v1/rpc/';
  var KEY = 'sb_publishable_dJKt3QqWqJDrXxccVS0rLw_N2z55SnG';
  var NZ = 'Pacific/Auckland';
  var TITLE = 'Lulu &amp; Romanio NZ Trip';
  var KINDS = { flight: 'Flight', drive: 'Drive', activity: 'Activity', stay: 'Place to stay', car: 'Rental car', other: 'Something else' };

  var S = { items: [], wx: {}, wxAt: 0, tab: 'day', day: null, open: {}, offline: false };
  var $ = function (id) { return document.getElementById(id); };
  var app = $('app'), dlg = $('editor'), installEvt = null, toastTimer;

  /* ---------- helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function get(k) { try { return JSON.parse(localStorage.getItem('nz.' + k)); } catch (e) { return null; } }
  function put(k, v) { try { if (v == null) localStorage.removeItem('nz.' + k); else localStorage.setItem('nz.' + k, JSON.stringify(v)); } catch (e) {} }
  function safeUrl(u) { u = String(u || '').trim(); return /^https?:\/\//i.test(u) ? u : ''; }
  function link(label, url) { url = safeUrl(url); return url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>' : ''; }
  function tel(p) { return '<a href="tel:' + esc(String(p).replace(/[^\d+]/g, '')) + '">Call ' + esc(p) + '</a>'; }

  var preview = new URLSearchParams(location.search).get('at'); // ?at=YYYY-MM-DDTHH:MM previews a moment on the trip (NZ time)
  function now() { return preview ? instant(preview.slice(0, 10), preview.slice(11, 16) || '08:00', NZ) : Date.now(); }
  function wall(ms, tz) {
    var p = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
    return { date: p.year + '-' + p.month + '-' + p.day, time: p.hour + ':' + p.minute };
  }
  function instant(date, time, tz) {
    var want = Date.parse(date + 'T' + (time || '00:00') + ':00Z'), w = wall(want, tz);
    return want - (Date.parse(w.date + 'T' + w.time + ':00Z') - want);
  }
  function today() { return wall(now(), NZ).date; }
  function addDays(d, n) { return new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function fmt(d, o) { o.timeZone = 'UTC'; return new Intl.DateTimeFormat('en-AU', o).format(new Date(d + 'T12:00:00Z')); }
  function clock(t) { if (!t) return ''; var h = +t.slice(0, 2), m = t.slice(3, 5); return (h % 12 || 12) + (m === '00' ? '' : ':' + m) + (h < 12 ? ' am' : ' pm'); }

  function trip() { return S.items.filter(function (i) { return i.kind !== 'todo' && i.kind !== 'link' && i.date; }); }
  function days() {
    var ds = [];
    trip().forEach(function (i) { ds.push(i.date); if (i.end_date) ds.push(i.end_date); });
    if (!ds.length) return [];
    ds.sort();
    var out = [], d = ds[0], last = ds[ds.length - 1];
    while (d <= last && out.length < 60) { out.push(d); d = addDays(d, 1); }
    return out;
  }
  function itemsOn(d) {
    return trip().filter(function (i) { return i.date === d; }).sort(function (a, b) {
      return (a.sort || 0) - (b.sort || 0) || String(a.time || '').localeCompare(String(b.time || ''));
    });
  }
  function stayFor(d) { // where you sleep that night
    return trip().filter(function (i) { return i.kind === 'stay' && i.date <= d && (i.end_date || addDays(i.date, 1)) > d; })[0];
  }
  function startMs(i) { return i.time ? instant(i.date, i.time, i.tz || NZ) : null; }
  function endMs(i) { return i.end_time ? instant(i.end_date || i.date, i.end_time, i.end_tz || NZ) : null; }

  /* ---------- server ---------- */
  function rpc(fn, args) {
    var c = new AbortController(), t = setTimeout(function () { c.abort(); }, 15000);
    return fetch(API + fn, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: c.signal })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .finally(function () { clearTimeout(t); });
  }
  function load() {
    var token = get('token');
    if (!token) return Promise.resolve();
    return rpc('nz_load', { p_token: token }).then(function (r) {
      if (!r.ok) { if (r.error === 'token') lock(); return; }
      S.items = r.items; S.offline = false;
      put('items', r.items); put('synced', Date.now());
      render(); weather();
    }).catch(function () { S.offline = true; render(); });
  }
  function save(item, deleted) {
    var id = item.id || null, base = item.updated_at || null, data = Object.assign({}, item);
    delete data.id; delete data.updated_at;
    return rpc('nz_save', { p_token: get('token'), p_id: id, p_base: base, p_data: data, p_deleted: !!deleted }).then(function (r) {
      if (!r.ok) {
        if (r.error === 'token') lock();
        if (r.error === 'conflict') load();
        throw new Error(r.error);
      }
      S.items = S.items.filter(function (x) { return x.id !== r.item.id; });
      if (!deleted) S.items.push(r.item);
      put('items', S.items);
      return r.item;
    });
  }
  function saveError(e) {
    return { conflict: 'Someone else just changed this. The latest version has been loaded, so close this and try again.', missing: 'This entry no longer exists.', invalid: 'Add a title, and keep the notes shorter.', full: 'The trip has too many entries.', token: 'Unlock the app again to save.' }[e.message]
      || 'Not saved. Check your connection and try again.';
  }
  function lock() { put('token', null); put('items', null); S.items = []; gate(); }

  /* ---------- weather ---------- */
  var CODES = [[0, 'Clear', 'sun'], [1, 'Mostly clear', 'sun'], [2, 'Partly cloudy', 'part'], [3, 'Overcast', 'cloud'], [48, 'Fog', 'fog'], [57, 'Drizzle', 'rain'], [67, 'Rain', 'rain'], [77, 'Snow', 'snow'], [82, 'Showers', 'rain'], [86, 'Snow showers', 'snow'], [99, 'Thunderstorms', 'storm']];
  function code(c) { for (var i = 0; i < CODES.length; i++) if (c <= CODES[i][0]) return CODES[i]; return CODES[3]; }
  function icon(c) {
    var k = code(c)[2], cl = '<path d="M13 31a7 7 0 0 1 .6-14A10 10 0 0 1 33 19.500a6 6 0 0 1 0 11.500z" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linejoin="round"/>';
    var sun = '<circle cx="22" cy="22" r="8" fill="#F2A900"/><path d="M22 5v5M22 34v5M5 22h5M34 22h5M10 10l3.500 3.500M30.500 30.500L34 34M34 10l-3.500 3.500M13.500 30.500L10 34" stroke="#F2A900" stroke-width="2.600" stroke-linecap="round"/>';
    var drops = '<path d="M15 35l-2 5M23 35l-2 5M31 35l-2 5" stroke="#2C86B5" stroke-width="2.800" stroke-linecap="round"/>';
    var s = { sun: sun, part: '<circle cx="31" cy="13" r="7" fill="#F2A900"/>' + cl, cloud: cl, fog: cl + '<path d="M10 36h24M14 41h16" stroke="currentColor" stroke-width="2.400" stroke-linecap="round"/>', rain: cl + drops,
      snow: cl + '<g fill="#2C86B5"><circle cx="14" cy="37" r="2"/><circle cx="22" cy="39" r="2"/><circle cx="30" cy="37" r="2"/></g>', storm: cl + '<path d="M23 29l-5 7h5l-3 6" fill="none" stroke="#F2A900" stroke-width="2.800" stroke-linejoin="round"/>' };
    return '<svg viewBox="0 0 44 44" aria-hidden="true">' + s[k] + '</svg>';
  }
  function key(i) { return (+i.lat).toFixed(2) + ',' + (+i.lng).toFixed(2); }
  function points(d) { // up to two places per day: tonight's bed, plus the first thing you do elsewhere
    var out = [], seen = {};
    itemsOn(d).concat(stayFor(d) || []).forEach(function (i) {
      if (i.lat == null || i.lng == null || seen[key(i)]) return;
      seen[key(i)] = 1; out.push({ key: key(i), name: i.wx || i.place || i.title, lat: i.lat, lng: i.lng });
    });
    if (out.length > 2) out = [out[0], out[out.length - 1]];
    if (!out.length) { var p = stayFor(addDays(d, -1)); if (p && p.lat != null) out.push({ key: key(p), name: p.wx || p.title, lat: p.lat, lng: p.lng }); }
    return out;
  }
  function weather() {
    var pts = {}, list;
    days().forEach(function (d) { points(d).forEach(function (p) { pts[p.key] = p; }); });
    list = Object.keys(pts).map(function (k) { return pts[k]; });
    if (!list.length) return;
    var stale = Date.now() - S.wxAt > 30 * 60e3 || list.some(function (p) { return !S.wx[p.key]; });
    if (!stale) return;
    var q = 'latitude=' + list.map(function (p) { return p.lat; }).join(',') + '&longitude=' + list.map(function (p) { return p.lng; }).join(',') +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_gusts_10m_max,uv_index_max,sunrise,sunset' +
      '&hourly=temperature_2m,precipitation_probability,weather_code&timezone=' + encodeURIComponent(NZ) + '&forecast_days=16';
    fetch('https://api.open-meteo.com/v1/forecast?' + q).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (r) {
      r = Array.isArray(r) ? r : [r];
      list.forEach(function (p, n) { if (r[n] && r[n].daily) S.wx[p.key] = { daily: r[n].daily, hourly: r[n].hourly }; });
      S.wxAt = Date.now(); put('wx', S.wx); put('wxAt', S.wxAt);
      render();
    }).catch(function () {});
  }
  function dayWx(k, d) {
    var w = S.wx[k]; if (!w) return null;
    var n = w.daily.time.indexOf(d); if (n < 0 || w.daily.weather_code[n] == null || w.daily.temperature_2m_max[n] == null) return null;
    var o = {}; Object.keys(w.daily).forEach(function (f) { o[f] = w.daily[f][n]; }); return o;
  }
  function hours(k, d) {
    var h = S.wx[k] && S.wx[k].hourly; if (!h) return '';
    var from = d === today() ? Math.max(6, +wall(now(), NZ).time.slice(0, 2)) : 7, out = '', count = 0;
    for (var x = from; x <= 22 && count < 8; x += 2) {
      var n = h.time.indexOf(d + 'T' + String(x).padStart(2, '0') + ':00');
      if (n < 0 || h.weather_code[n] == null) continue;
      count++;
      out += '<div>' + clock(String(x).padStart(2, '0') + ':00') + icon(h.weather_code[n]) + '<span class="sr">' + code(h.weather_code[n])[1] + '</span><b>' + Math.round(h.temperature_2m[n]) + '°</b>' + (h.precipitation_probability[n] == null ? '' : h.precipitation_probability[n] + '%<span class="sr"> chance of rain</span>') + '</div>';
    }
    return out ? '<div class="hours" tabindex="0" role="group" aria-label="Through the day">' + out + '</div>' : '';
  }
  function wxPanel(d) {
    var pts = points(d); if (!pts.length) return '';
    var rows = '', main = null, top = null;
    pts.forEach(function (p) {
      var w = dayWx(p.key, d); if (!w) return;
      main = p; top = w; // the last place is where you sleep, so that's the one summed up
      var bits = [];
      if (w.precipitation_probability_max != null) bits.push(w.precipitation_probability_max + '% chance of rain' + (w.precipitation_sum >= 1 ? ' (' + Math.round(w.precipitation_sum) + ' mm)' : ''));
      if (w.wind_gusts_10m_max >= 40) bits.push('gusts to ' + Math.round(w.wind_gusts_10m_max) + ' km/h');
      if (w.uv_index_max >= 3) bits.push('UV ' + Math.round(w.uv_index_max));
      rows += '<p class="wx-more"><strong>' + esc(p.name) + ', ' + Math.round(w.temperature_2m_min) + '° to ' + Math.round(w.temperature_2m_max) + '°.</strong> ' + code(w.weather_code)[1] + (bits.length ? ', ' + bits.join(', ') : '') + '.</p>';
    });
    if (!main) return '<div class="wx"><p>' + (S.wxAt ? 'No forecast for this day yet. It appears about two weeks ahead.' : 'No forecast yet. The app will try again next time you open it.') + '</p></div>';
    var old = Date.now() - S.wxAt > 6 * 36e5;
    return '<details class="wx" data-open="wx"' + (S.open.wx ? ' open' : '') + '><summary>' + icon(top.weather_code) + '<span><strong>' + esc(main.name) + '</strong> ' + code(top.weather_code)[1].toLowerCase() + '</span><b class="temp">' + Math.round(top.temperature_2m_max) + '°</b></summary>' + rows + hours(main.key, d) +
      '<p class="credit">Sunrise ' + clock(top.sunrise.slice(11)) + ', sunset ' + clock(top.sunset.slice(11)) + '. ' + (old ? 'Forecast saved ' + ago(S.wxAt) + '. ' : '') + '<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Weather by Open-Meteo</a></p></details>';
  }
  function ago(ms) { var h = Math.round((Date.now() - ms) / 36e5); return h < 1 ? 'less than an hour ago' : h < 48 ? h + (h === 1 ? ' hour ago' : ' hours ago') : Math.round(h / 24) + ' days ago'; }

  /* ---------- screens ---------- */
  function until(ms) {
    var m = Math.round((ms - now()) / 6e4);
    if (m < 60) return 'in ' + m + ' min';
    if (m < 1440) return 'in ' + Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + m % 60 + ' min' : '');
    return '';
  }
  function dayTitle(d) {
    var it = itemsOn(d), a = it.filter(function (i) { return i.kind === 'flight'; })[0] || it.filter(function (i) { return i.warn && i.kind === 'activity'; })[0] || it.filter(function (i) { return i.kind === 'activity' && (i.duration || /hike|walk|kayak/i.test(i.title)); })[0] || it[0];
    return a ? a.title : 'Nothing planned';
  }
  function timeText(i) {
    var s = clock(i.time);
    if (i.kind === 'stay') return s ? 'From ' + s : 'Tonight';
    if (i.kind === 'flight') return s + (i.tz && i.tz !== NZ ? ' Sydney time' : ' NZ time') + (i.end_time ? ', lands ' + clock(i.end_time) + (i.end_tz && i.end_tz !== NZ ? ' Sydney time' : ' NZ time') : '');
    if (s && i.end_time) return s + ' to ' + clock(i.end_time);
    return s || 'Any time';
  }
  function card(i, cls) {
    var h = '<li class="stop ' + cls + '"><details data-open="' + esc(i.id) + '"' + (S.open[i.id] ? ' open' : '') + '><summary class="head"><span><span class="time">' + esc(timeText(i)) + (cls === 'current' ? '<span class="sr"> (next or now)</span>' : '') + '</span><h2>' + esc(i.title) + '</h2>' + (i.warn ? '<span class="flag">Check this</span>' : '') + '</span></summary><div class="body">';
    if (i.place && i.place !== i.title) h += '<p class="place">' + esc(i.place) + '</p>';
    if (i.duration) h += '<p>' + esc(i.duration) + '</p>';
    if (i.warn) h += '<p class="warn">' + esc(i.warn) + '</p>';
    if (i.kind === 'stay' && i.end_time) h += '<p>Check out by ' + clock(i.end_time) + (i.end_date ? ' on ' + fmt(i.end_date, { weekday: 'long' }) : '') + '.</p>';
    if (i.notes) h += '<p>' + esc(i.notes) + '</p>';
    if (i.ref) h += '<p>Booking <strong>' + esc(i.ref) + '</strong></p>';
    if (i.stops && i.stops.length) h += '<ul class="halts" aria-label="Ideas">' + i.stops.map(function (s) { return '<li>' + (safeUrl(s.url) ? link(s.name, s.url) : '<strong>' + esc(s.name) + '</strong>') + '<br>' + esc(s.text) + '</li>'; }).join('') + '</ul>';
    h += '<div class="actions">' + (safeUrl(i.maps) ? link(i.kind === 'drive' ? 'Directions' : 'Map', i.maps) : '') + (i.phone ? tel(i.phone) : '') + (i.links || []).map(function (l) { return link(l.label, l.url); }).join('') +
      '<button type="button" data-edit="' + esc(i.id) + '" aria-label="Edit ' + esc(i.title) + '">Edit</button></div>';
    return h + '</div></details></li>';
  }
  function dayView() {
    var ds = days(), d = S.day, t = today(), it = itemsOn(d), tn = now(), marked = false;
    var strip = '<div class="strip" role="group" aria-label="Days">' + ds.map(function (x) {
      var p = points(x), w = p.length && dayWx(p[p.length - 1].key, x);
      return '<button type="button" data-day="' + x + '" class="' + (x === t ? 'now' : '') + '"' + (x === d ? ' aria-current="date"' : '') + ' aria-label="' + fmt(x, { weekday: 'long', day: 'numeric', month: 'long' }) + (x === t ? ', today' : '') + (w ? ', ' + code(w.weather_code)[1].toLowerCase() : '') + '">' + fmt(x, { weekday: 'short' }) + '<b>' + fmt(x, { day: 'numeric' }) + '</b>' + (w ? icon(w.weather_code) : '') + '</button>';
    }).join('') + '</div>';

    var toGo = Math.round((Date.parse(ds[0]) - Date.parse(t)) / 864e5);
    var when = fmt(d, { weekday: 'long', day: 'numeric', month: 'long' }) + ', day ' + (ds.indexOf(d) + 1) + ' of ' + ds.length;
    var legs = it.filter(function (i) { return i.duration; }).map(function (i) { return '<li><span>' + esc(i.kind === 'drive' ? i.title.replace(/^Drive (back )?to /, 'To ') : i.title) + '</span><span>' + esc(i.duration.split(/,|\(| without/)[0].replace(/^About /, '')) + '</span></li>'; }).join('');
    var next = d === t ? it.filter(function (i) { return startMs(i) > tn; })[0] : null;
    var sign = '<header class="sign"><p class="when">' + (d === t ? 'Today, ' : '') + when + '</p><h2>' + esc(dayTitle(d)) + '</h2>' + (legs ? '<ul class="legs" aria-label="Travel times">' + legs + '</ul>' : '') +
      (next ? '<p class="next">Next: ' + esc(next.title) + ' at ' + clock(next.time) + (next.tz && next.tz !== NZ ? ' Sydney time' : '') + ', ' + until(startMs(next)) + '</p>' : '') +
      (toGo > 0 && d === ds[0] ? '<p class="next">' + (toGo === 1 ? 'You fly tomorrow' : toGo + ' days to go') + '</p>' : '') + '</header>';

    var list = it.map(function (i, n) {
      var cls = '';
      if (d < t) cls = 'past';
      else if (d === t) {
        var after = it.slice(n + 1).some(function (j) { return startMs(j) && startMs(j) <= tn; });
        if (i.kind !== 'stay' && ((endMs(i) && endMs(i) <= tn) || after)) cls = 'past';
        else if (!marked) { cls = 'current'; marked = true; }
      }
      return card(i, cls);
    }).join('');
    var stay = stayFor(d);
    if (stay && stay.date !== d) list += card(Object.assign({}, stay, { time: null }), '');
    return strip + offlineBar() + sign + wxPanel(d) + (list ? '<ol class="line">' + list + '</ol>' : '<section><p>Nothing planned yet.</p></section>') +
      '<div class="end"><button type="button" class="btn plain" data-add="' + d + '">Add something to this day</button></div>';
  }
  function offlineBar() { return S.offline ? '<p class="offline">Offline. Showing the trip as saved ' + ago(get('synced') || Date.now()) + '.</p>' : ''; }

  function tripView() {
    var t = today(), todos = S.items.filter(function (i) { return i.kind === 'todo'; }).sort(function (a, b) { return !!a.done - !!b.done || (a.sort || 0) - (b.sort || 0); });
    var left = todos.filter(function (i) { return !i.done; }).length;
    var h = '<section id="jobs"><h2>To sort out</h2><p>' + (left ? left + ' left. Ticks show up on both phones.' : 'All done.') + '</p><ul class="rows">' + todos.map(function (i) {
      return '<li class="pad todo' + (i.done ? ' done' : '') + '"><input type="checkbox" id="t-' + esc(i.id) + '" data-todo="' + esc(i.id) + '"' + (i.done ? ' checked' : '') + '><div><label for="t-' + esc(i.id) + '">' + esc(i.title) + '</label>' +
        (i.done ? '' : (i.notes ? '<p>' + esc(i.notes) + '</p>' : '') + '<div class="actions">' + (i.phone ? tel(i.phone) : '') + (i.links || []).map(function (l) { return link(l.label, l.url); }).join('') + '<button type="button" data-edit="' + esc(i.id) + '" aria-label="Edit ' + esc(i.title) + '">Edit</button></div>') + '</div></li>';
    }).join('') + '</ul><div class="actions"><button type="button" data-addtodo>Add a job</button></div></section>';
    var list = '<section><h2>Every day</h2><ul class="rows">' + days().map(function (d) {
      var p = points(d), w = p.length && dayWx(p[p.length - 1].key, d), stay = stayFor(d);
      return '<li><button type="button" class="day-row" data-day="' + d + '"><span class="d' + (d === t ? ' today' : '') + '">' + fmt(d, { weekday: 'short' }) + '<b>' + fmt(d, { day: 'numeric' }) + '</b></span><span><h2>' + esc(dayTitle(d)) + '</h2><p>' + (stay ? 'Sleep: ' + esc(stay.title) : 'Home') + '</p></span><span class="w">' + (w ? icon(w.weather_code) + '<span class="sr">' + code(w.weather_code)[1] + ' </span>' + Math.round(w.temperature_2m_max) + '°' : '') + '</span></button></li>';
    }).join('') + '</ul></section>';
    return offlineBar() + (left ? '<section><div class="actions"><button type="button" data-jobs>' + left + (left === 1 ? ' thing' : ' things') + ' to sort out</button></div></section>' : '') + list + h;
  }

  function infoView() {
    var seen = {}, refs = trip().sort(function (a, b) { return (a.date + (a.phone ? 0 : 1)).localeCompare(b.date + (b.phone ? 0 : 1)); }).filter(function (i) { if (!i.ref || seen[i.ref]) return false; seen[i.ref] = 1; return true; });
    var ios = /iphone|ipad/i.test(navigator.userAgent), standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    var h = offlineBar() + '<section><h2>Emergency</h2><p>Call 111 for police, fire or ambulance. If there\'s no reception, try another spot higher up.</p><div class="actions"><a href="tel:111">Call 111</a></div></section>';
    h += '<section><h2>Bookings</h2><ul class="rows">' + refs.map(function (i) {
      return '<li class="pad ref"><strong>' + esc(i.ref_label || i.title) + '</strong><p>' + fmt(i.date, { weekday: 'short', day: 'numeric', month: 'short' }) + ', booking <span class="code">' + esc(i.ref) + '</span></p><div class="actions">' + (i.phone ? tel(i.phone) : '') + (i.links || []).filter(function (l) { return /booking|check in|airbnb|message|emirates/i.test(l.label); }).map(function (l) { return link(l.label, l.url); }).join('') + '</div></li>';
    }).join('') + '</ul></section>';
    h += '<section><h2>Handy links</h2><ul class="rows linklist">' + S.items.filter(function (i) { return i.kind === 'link'; }).sort(function (a, b) { return a.sort - b.sort; }).map(function (l) { return '<li>' + link(l.title, l.url) + '</li>'; }).join('') + '</ul></section>';
    if (!standalone) h += '<section><h2>Put this on your home screen</h2><p>' + (installEvt ? 'It opens like an app and works without reception.' : ios ? 'In Safari, tap Share, then Add to Home Screen. You\'ll enter the passcode once more when you open it.' : 'In Chrome, open the menu and tap Add to Home screen or Install app.') + '</p>' + (installEvt ? '<div class="actions"><button type="button" class="btn" data-install>Install</button></div>' : '') + '</section>';
    h += '<section><h2>This phone</h2><p>The trip and forecast are saved here for when you have no reception. ' + (get('synced') ? 'Last updated ' + ago(get('synced')) + '.' : '') + '</p><div class="actions"><button type="button" data-refresh>Update now</button><button type="button" data-lock>Lock this phone</button></div></section>';
    return h;
  }

  function render() {
    if (!get('token')) return;
    var ds = days();
    if (!S.day || ds.indexOf(S.day) < 0) S.day = ds.indexOf(today()) >= 0 ? today() : (today() > ds[ds.length - 1] ? ds[ds.length - 1] : ds[0]);
    var body = !S.items.length ? '<section><h2>' + (S.offline ? 'Can\'t load the trip' : 'Loading the trip') + '</h2><p>' + (S.offline ? 'Connect to the internet, then reload.' : '') + '</p></section>' : S.tab === 'day' ? dayView() : S.tab === 'trip' ? tripView() : infoView();
    var strip = document.querySelector('.strip'), sx = strip ? strip.scrollLeft : null;
    var onToday = S.day === today();
    app.innerHTML = '<h1 class="title">' + TITLE + '</h1><main>' + body + '</main><nav aria-label="Main"><div>' + [['day', onToday ? 'Today' : 'Day'], ['trip', 'Whole trip'], ['info', 'Info']].map(function (x) { return '<button type="button" data-tab="' + x[0] + '"' + (S.tab === x[0] ? ' aria-current="page"' : '') + '>' + x[1] + '</button>'; }).join('') + '</div></nav>';
    strip = document.querySelector('.strip');
    if (strip) {
      if (sx != null) strip.scrollLeft = sx;
      var cur = strip.querySelector('[aria-current]');
      if (cur && (cur.offsetLeft < strip.scrollLeft || cur.offsetLeft + cur.offsetWidth > strip.scrollLeft + strip.clientWidth)) strip.scrollLeft = cur.offsetLeft - strip.clientWidth / 2 + cur.offsetWidth / 2;
    }
  }

  /* ---------- passcode ---------- */
  function gate() {
    var m = /^#setup=([A-Za-z0-9_-]{20,})$/.exec(location.hash), setup = m && m[1];
    app.innerHTML = '<main class="gate"><h1>' + TITLE + '</h1><p>' + (setup ? 'Choose a passcode for the two of you. You each enter it once per phone.' : 'Enter the trip passcode. You only need to do this once on this phone.') + '</p><form novalidate>' +
      (setup ? '<label for="p1">New passcode</label><input id="p1" type="password" autocomplete="new-password" maxlength="72" aria-describedby="ge"><label for="p2">Same passcode again</label><input id="p2" type="password" autocomplete="new-password" maxlength="72">' : '<label for="p1">Passcode</label><input id="p1" type="password" autocomplete="current-password" maxlength="72" aria-describedby="ge">') +
      '<button class="btn">' + (setup ? 'Set passcode' : 'Unlock') + '</button><p class="err" id="ge" role="alert"></p></form></main>';
    var f = app.querySelector('form'), btn = f.querySelector('button'), err = $('ge');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var p = $('p1').value; err.textContent = '';
      if (setup && p.length < 6) { err.textContent = 'Use at least 6 characters.'; return; }
      if (setup && p !== $('p2').value) { err.textContent = 'The two passcodes don\'t match.'; return; }
      if (!p) { err.textContent = 'Enter the passcode.'; return; }
      btn.disabled = true;
      rpc(setup ? 'nz_setup' : 'nz_unlock', setup ? { p_code: setup, p_passcode: p } : { p_passcode: p }).then(function (r) {
        btn.disabled = false;
        if (!r.ok) {
          err.textContent = { passcode: 'That passcode isn\'t right. Try again.', locked: 'Too many wrong tries. Wait 10 minutes, then try again.', unset: 'No passcode has been set yet. Open the setup link first.', setup: 'This setup link has already been used. Remove everything after the address and enter your passcode.', length: 'Use 6 to 72 characters.' }[r.error] || 'Something went wrong. Try again.';
          return;
        }
        history.replaceState(null, '', location.pathname + location.search);
        put('token', r.token);
        render(); load();
      }).catch(function () { btn.disabled = false; err.textContent = 'Can\'t connect. Check your internet and try again.'; });
    });
  }

  /* ---------- editor ---------- */
  var ed = null;
  function edit(item) {
    ed = JSON.parse(JSON.stringify(item));
    var todo = ed.kind === 'todo', v = function (k) { return esc(ed[k]); };
    dlg.innerHTML = '<form novalidate><h2 id="ed-title">' + (ed.id ? 'Edit ' : 'Add ') + (todo ? 'job' : 'to the trip') + '</h2>' +
      '<label for="e-title">Title</label><input id="e-title" maxlength="120" value="' + v('title') + '">' +
      (todo ? '' :
        '<label for="e-kind">Type</label><select id="e-kind">' + Object.keys(KINDS).map(function (k) { return '<option value="' + k + '"' + (k === ed.kind ? ' selected' : '') + '>' + KINDS[k] + '</option>'; }).join('') + '</select>' +
        '<div class="pair"><div><label for="e-date">Date</label><input id="e-date" type="date" value="' + v('date') + '"></div><div><label for="e-time">Start <span class="hint">(optional)</span></label><input id="e-time" type="time" value="' + v('time') + '"></div>' +
        '<div><label for="e-end_date">End date</label><input id="e-end_date" type="date" value="' + v('end_date') + '"></div><div><label for="e-end_time">End</label><input id="e-end_time" type="time" value="' + v('end_time') + '"></div></div>' +
        '<label for="e-place">Place or address</label><input id="e-place" maxlength="200" value="' + v('place') + '">' +
        '<label for="e-maps">Map link <span class="hint">(left blank, we\'ll search Maps for the place)</span></label><input id="e-maps" type="url" value="' + v('maps') + '">' +
        '<label for="e-wx">Town for weather</label><div class="pair"><input id="e-wx" maxlength="80" value="' + v('wx') + '"><button type="button" class="btn plain" id="wxfind">Find town</button></div><div id="wxhits" aria-live="polite"></div>' +
        '<label for="e-warn">Heads-up <span class="hint">(shown in orange)</span></label><input id="e-warn" maxlength="400" value="' + v('warn') + '">') +
      '<label for="e-notes">Notes</label><textarea id="e-notes" maxlength="3000">' + v('notes') + '</textarea>' +
      (todo ? '' : '<div class="pair"><div><label for="e-ref">Booking number</label><input id="e-ref" maxlength="80" value="' + v('ref') + '"></div>') + (todo ? '' : '<div>') + '<label for="e-phone">Phone</label><input id="e-phone" type="tel" maxlength="40" value="' + v('phone') + '">' + (todo ? '' : '</div></div>') +
      '<label for="e-url">Add a link <span class="hint">(web address)</span></label><input id="e-url" type="url" placeholder="https://">' +
      '<p class="formerr" id="e-err" role="alert"></p><div class="formbtns"><button class="btn">Save</button><button type="button" class="btn plain" id="e-cancel">Cancel</button>' + (ed.id ? '<button type="button" class="btn danger" id="e-del">Delete</button>' : '') + '</div></form>';
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    dlg.scrollTop = 0;
    $('e-cancel').onclick = function () { dlg.close(); };
    if ($('wxfind')) $('wxfind').onclick = findTown;
    if ($('e-del')) $('e-del').onclick = function () {
      var gone = item; this.disabled = true;
      save(gone, true).then(function (saved) {
        dlg.close(); render();
        toast('Deleted', 'Undo', function () { save(Object.assign({}, gone, { updated_at: saved.updated_at }), false).then(function () { render(); toast('Restored'); }).catch(function (e) { toast(saveError(e)); }); });
      }).catch(function (e) { $('e-err').textContent = saveError(e); $('e-del').disabled = false; });
    };
    dlg.querySelector('form').addEventListener('submit', submit);
  }
  function findTown() {
    var q = $('e-wx').value.trim(), box = $('wxhits');
    if (q.length < 2) { box.textContent = 'Type a town first.'; return; }
    box.textContent = 'Searching';
    fetch('https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&countryCode=NZ&name=' + encodeURIComponent(q)).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (r) {
      var hits = r.results || [];
      box.innerHTML = hits.length ? hits.map(function (h, n) { return '<button type="button" data-n="' + n + '">' + esc([h.name, h.admin1].filter(Boolean).join(', ')) + '</button>'; }).join('') : 'No match. Try a bigger town nearby.';
      box.onclick = function (e) {
        var b = e.target.closest('[data-n]'); if (!b) return;
        var h = hits[+b.dataset.n]; ed.lat = h.latitude; ed.lng = h.longitude; $('e-wx').value = h.name; ed.wxPicked = h.name; box.textContent = 'Weather set to ' + h.name + '.'; $('e-err').textContent = '';
      };
    }).catch(function () { box.textContent = 'Can\'t search right now. Check your connection.'; });
  }
  function submit(e) {
    e.preventDefault();
    var o = Object.assign({}, ed), err = $('e-err'), oldPlace = o.place, oldMaps = o.maps, btn = dlg.querySelector('.formbtns .btn');
    ['title', 'kind', 'date', 'time', 'end_date', 'end_time', 'place', 'maps', 'wx', 'warn', 'notes', 'ref', 'phone'].forEach(function (k) {
      var el = $('e-' + k); if (!el) return;
      var val = el.value.trim(); if (val) o[k] = val.length > 5 && /time$/.test(k) ? val.slice(0, 5) : val; else delete o[k];
    });
    if (!o.title) { err.textContent = 'Add a title.'; return; }
    if (o.kind !== 'todo') {
      if (!o.date) { err.textContent = 'Add a date.'; return; }
      if (o.end_date && (o.end_date < o.date || (Date.parse(o.end_date) - Date.parse(o.date)) / 864e5 > 40)) { err.textContent = 'Check the end date. It needs to be on or after the start.'; return; }
      if ((!o.end_date || o.end_date === o.date) && o.time && o.end_time && o.end_time < o.time && o.kind !== 'flight') { err.textContent = 'The end time is before the start time.'; return; }
      if (o.maps && !safeUrl(o.maps)) { err.textContent = 'The map link needs to start with https://'; return; }
      if (o.place && (!o.maps || (o.place !== oldPlace && o.maps === oldMaps))) o.maps = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(o.place);
      if (o.kind === 'stay' && !o.end_date) o.end_date = addDays(o.date, 1);
      if (o.wx !== ed.wxPicked && o.wx !== ed.wx) { err.textContent = 'Tap Find town and pick one, so the weather is right.'; return; }
      if (!o.wx) { delete o.lat; delete o.lng; }
      if (o.sort == null || (ed.id && (o.time !== ed.time || o.date !== ed.date))) o.sort = slot(o);
    }
    var u = $('e-url').value.trim();
    if (u) {
      if (!safeUrl(u)) { err.textContent = 'The link needs to start with https://'; return; }
      var host = ''; try { host = new URL(u).hostname.replace(/^www\./, ''); } catch (x) { err.textContent = 'That link doesn\'t look right.'; return; }
      o.links = (o.links || []).concat([{ label: host, url: u }]);
    }
    delete o.wxPicked;
    btn.disabled = true; err.textContent = '';
    save(o).then(function (r) { dlg.close(); if (r.kind !== 'todo') S.day = r.date; render(); weather(); toast('Saved'); })
      .catch(function (x) { btn.disabled = false; err.textContent = saveError(x); });
  }
  function slot(o) { // place it by time among that day's entries; untimed goes last, before the bed
    var rest = itemsOn(o.date).filter(function (i) { return i.id !== o.id; }), prev = 0, next = null;
    if (o.kind === 'stay') return rest.reduce(function (m, i) { return Math.max(m, i.sort || 0); }, 0) + 10;
    for (var n = 0; n < rest.length; n++) {
      if ((o.time && rest[n].time && rest[n].time > o.time) || rest[n].kind === 'stay') { next = rest[n].sort || 0; break; }
      prev = rest[n].sort || 0;
    }
    return next == null ? prev + 10 : (prev + next) / 2;
  }
  function toast(msg, act, fn) {
    var t = $('toast'); t.textContent = msg;
    if (act) { var b = document.createElement('button'); b.type = 'button'; b.textContent = act; b.onclick = function () { t.classList.remove('on'); fn(); }; t.appendChild(b); }
    t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('on'); }, act ? 8000 : 3000);
  }

  /* ---------- events ---------- */
  app.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; var x = b.dataset;
    if (x.day) { S.day = x.day; S.tab = 'day'; render(); scrollTo(0, 0); }
    else if (x.tab) { if (x.tab === 'day' && S.tab === 'day' && days().indexOf(today()) >= 0) S.day = today(); S.tab = x.tab; render(); scrollTo(0, 0); }
    else if (x.edit) { var it = S.items.filter(function (i) { return i.id === x.edit; })[0]; if (it) edit(it); }
    else if (x.add) edit({ kind: 'activity', date: x.add, title: '' });
    else if ('jobs' in x) $('jobs').scrollIntoView();
    else if ('addtodo' in x) edit({ kind: 'todo', title: '', sort: 1000 });
    else if ('refresh' in x) { S.wxAt = 0; load().then(function () { toast(S.offline ? 'Still offline' : 'Up to date'); }); }
    else if ('lock' in x) lock();
    else if ('install' in x && installEvt) { installEvt.prompt(); installEvt = null; }
  });
  app.addEventListener('toggle', function (e) { var k = e.target.dataset && e.target.dataset.open; if (k) S.open[k] = e.target.open; }, true);
  app.addEventListener('change', function (e) {
    var id = e.target.dataset.todo; if (!id) return;
    var it = S.items.filter(function (i) { return i.id === id; })[0]; if (!it) return;
    e.target.disabled = true;
    save(Object.assign({}, it, { done: e.target.checked })).then(render).catch(function (x) { render(); toast(saveError(x)); });
  });
  addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; if (S.tab === 'info') render(); });
  addEventListener('online', function () { load(); });
  var openDay = today();
  document.addEventListener('visibilitychange', function () {
    if (document.hidden || dlg.open || !get('token')) return;
    if (today() !== openDay) { openDay = today(); S.day = null; }
    render(); load();
  });
  setInterval(function () { if (!document.hidden && !dlg.open && S.tab === 'day' && S.day === today() && !app.contains(document.activeElement)) render(); }, 60000);

  /* ---------- start ---------- */
  S.items = get('items') || []; S.wx = get('wx') || {}; S.wxAt = get('wxAt') || 0;
  if (get('token')) { render(); load(); } else gate();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
