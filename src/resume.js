/*
 * Resume where you left off (U15), Hostbound's P4 shape.
 *
 *   save(code, fp, raw) .... write this environment's snapshot, or drop it
 *   load(code, ctx) ........ the vetted snapshot for this exact code, or null
 *   drop(code) / clearAll()  forget one environment, or every one
 *   unpause() .............. saving back on after clearAll, for a new environment
 *   describe(snap) ......... one line saying what a snapshot holds
 *
 * THE WORLD IS NEVER SAVED. The code rebuilds it byte-identically, so a
 * snapshot is only the work on top of it: the query and its history, the
 * device filter, the selection, the screen and the layout. One key per code,
 * `firehose.resume.<CODE>`, at most CAP of them, the oldest pruned, and only
 * this application's keys are ever counted or removed, because every tool on
 * the docroot shares one origin.
 *
 * vet() IS THE ONE GATE, and it is type-restricted: a wrong version, another
 * code, another world (model.fingerprint, so a generator change that alters
 * the world also retires its snapshots) or any malformed field discards the
 * key. Nothing else reads a snapshot.
 *
 * DEFAULT ELISION. pack() strips every field holding its default, so a
 * snapshot says only what differs from a fresh environment, and a snapshot
 * with no progress in it is not written at all (an existing one is removed).
 * Progress is a query, a draft, a device filter, a selection or leaving the
 * dashboard. The history and the layout ride along but are not progress: a
 * refresh after only moving a splitter offers nothing.
 *
 * A NEW PER-ENVIRONMENT FIELD goes into pack(), vet() and ui.restore() in the
 * same change, or it silently resets on Resume. A format change bumps VER.
 */
(function (NS) {
  'use strict';

  var PREFIX = 'firehose.resume.';
  var VER = 1;
  var CAP = 5;
  var MAX_TEXT = 2000, MAX_FILTER = 500, MAX_HIST = 100;
  var SCREENS = ['dash', 'collector'];
  var VIEWS = ['raw', 'grid'];
  var PANES = ['devices', 'collector', 'side'];
  var TABS = ['detail', 'console', 'context'];
  var CASE_STATES = ['open', 'solved', 'revealed'];
  var MAX_CASE_QS = 100;

  function key(code) { return PREFIX + String(code).toUpperCase(); }

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function ours() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) out.push(k);
      }
    } catch (e) {}
    return out;
  }

  function isStr(v, max) { return typeof v === 'string' && v.length <= max; }
  function isInt(v, lo, hi) { return typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi; }
  function oneOf(v, list) { return list.indexOf(v) >= 0; }

  /*
   * The raw state as ui.snapshot() reports it, reduced to what differs from
   * a fresh environment. Returns null when nothing in it is progress.
   */
  function pack(code, fp, raw) {
    var s = { v: VER, code: String(code).toUpperCase(), fp: fp >>> 0, ts: Date.now() };
    var progress = false;
    if (raw.query) { s.query = String(raw.query).slice(0, MAX_TEXT); progress = true; }
    // The box as left, when it differs from what last ran: an edit not yet
    // submitted, or a box cleared without running.
    if (typeof raw.draft === 'string' && raw.draft !== (raw.query || '')) {
      s.draft = raw.draft.slice(0, MAX_TEXT);
      if (raw.draft) progress = true;
    }
    if (raw.deviceFilter) { s.deviceFilter = String(raw.deviceFilter).slice(0, MAX_FILTER); progress = true; }
    if (raw.selectedRow >= 0) { s.selectedRow = raw.selectedRow; progress = true; }
    if (raw.selectedHost) { s.selectedHost = raw.selectedHost; progress = true; }
    if (raw.screen && raw.screen !== 'dash') { s.screen = raw.screen; progress = true; }
    if (raw.dashSearch) { s.dashSearch = String(raw.dashSearch).slice(0, MAX_TEXT); progress = true; }
    // P1: where the cases stand. Anything answered, missed or queried toward
    // is progress; the cases themselves come back from the code.
    if (raw.cases && raw.cases.some(function (p) { return p.st !== 'open' || p.q || p.miss; })) {
      s.cases = raw.cases.map(function (p) {
        var o = { st: p.st, q: p.q, miss: p.miss };
        // P4: the queries the badges read, elided when there are none.
        if (p.qs && p.qs.length) o.qs = p.qs.slice(0, MAX_CASE_QS).map(function (q) { return String(q).slice(0, MAX_TEXT); });
        return o;
      });
      progress = true;
    }
    if (!progress) return null;

    // Kept with the work, never the reason to keep it. The query history
    // carries over between environments within a visit, so on its own it
    // says nothing about this one; layout and reading preferences likewise.
    if (raw.history && raw.history.length) {
      s.history = raw.history.slice(-MAX_HIST).map(function (q) { return String(q).slice(0, MAX_TEXT); });
    }
    if (raw.view && raw.view !== 'raw') s.view = raw.view;
    if (raw.forceFmt !== null && raw.forceFmt !== undefined) s.forceFmt = raw.forceFmt;
    if (raw.follow) s.follow = true;
    if (raw.tab && raw.tab !== 'detail') s.tab = raw.tab;
    if (raw.pane && raw.pane !== 'collector') s.pane = raw.pane;
    if (raw.dashRange && raw.dashRange !== 'all') s.dashRange = raw.dashRange;
    var open = Object.keys(raw.dashTables || {}).filter(function (k) { return raw.dashTables[k]; });
    if (open.length) s.dashTables = open.slice(0, 40);
    if (raw.devW != null && raw.sideW != null) { s.devW = Math.round(raw.devW); s.sideW = Math.round(raw.sideW); }
    if (raw.scrollLog > 0) s.scrollLog = Math.round(raw.scrollLog);
    if (raw.scrollDev > 0) s.scrollDev = Math.round(raw.scrollDev);
    if (raw.scrollDash > 0) s.scrollDash = Math.round(raw.scrollDash);
    if (raw.cases && raw.casesOpen === false) s.casesClosed = true;
    return s;
  }

  /*
   * The one gate. ctx carries what only the world knows: its code, its
   * fingerprint (a function, so it is computed only when a key exists), its
   * row count, its hostnames, whether it has the format toggle, and the
   * dashboard's range keys. Returns a clean copy built field by field, so
   * nothing unexpected survives, or null.
   */
  function vet(raw, ctx) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.v !== VER) return null;
    if (raw.code !== String(ctx.code).toUpperCase()) return null;
    if (!isInt(raw.fp, 0, 0xFFFFFFFF) || raw.fp !== (ctx.fp() >>> 0)) return null;
    if (!isInt(raw.ts, 0, 8.64e15)) return null;
    var s = { v: VER, code: raw.code, fp: raw.fp, ts: raw.ts };
    if ('query' in raw) { if (!isStr(raw.query, MAX_TEXT)) return null; s.query = raw.query; }
    if ('draft' in raw) { if (!isStr(raw.draft, MAX_TEXT)) return null; s.draft = raw.draft; }
    if ('history' in raw) {
      if (!Array.isArray(raw.history) || raw.history.length > MAX_HIST) return null;
      if (!raw.history.every(function (q) { return isStr(q, MAX_TEXT); })) return null;
      s.history = raw.history.slice();
    }
    if ('deviceFilter' in raw) { if (!isStr(raw.deviceFilter, MAX_FILTER)) return null; s.deviceFilter = raw.deviceFilter; }
    if ('selectedRow' in raw) { if (!isInt(raw.selectedRow, 0, ctx.n - 1)) return null; s.selectedRow = raw.selectedRow; }
    if ('selectedHost' in raw) {
      if (typeof raw.selectedHost !== 'string' || !ctx.hosts[raw.selectedHost]) return null;
      s.selectedHost = raw.selectedHost;
    }
    if ('screen' in raw) { if (!oneOf(raw.screen, SCREENS)) return null; s.screen = raw.screen; }
    if ('view' in raw) { if (!oneOf(raw.view, VIEWS)) return null; s.view = raw.view; }
    if ('forceFmt' in raw) {
      if (!ctx.formatToggle || !isInt(raw.forceFmt, 0, 9)) return null;
      s.forceFmt = raw.forceFmt;
    }
    if ('follow' in raw) { if (raw.follow !== true) return null; s.follow = true; }
    if ('tab' in raw) { if (!oneOf(raw.tab, TABS)) return null; s.tab = raw.tab; }
    if ('pane' in raw) { if (!oneOf(raw.pane, PANES)) return null; s.pane = raw.pane; }
    if ('dashRange' in raw) { if (!oneOf(raw.dashRange, ctx.ranges)) return null; s.dashRange = raw.dashRange; }
    if ('dashSearch' in raw) { if (!isStr(raw.dashSearch, MAX_TEXT)) return null; s.dashSearch = raw.dashSearch; }
    if ('dashTables' in raw) {
      if (!Array.isArray(raw.dashTables) || raw.dashTables.length > 40) return null;
      if (!raw.dashTables.every(function (k) { return isStr(k, 40) && k; })) return null;
      s.dashTables = raw.dashTables.slice();
    }
    if ('devW' in raw || 'sideW' in raw) {
      if (!isInt(raw.devW, 0, 20000) || !isInt(raw.sideW, 0, 20000)) return null;
      s.devW = raw.devW; s.sideW = raw.sideW;
    }
    ['scrollLog', 'scrollDev', 'scrollDash'].forEach(function (f) {
      if (s && f in raw) { if (!isInt(raw[f], 0, 1e9)) s = null; else s[f] = raw[f]; }
    });
    if (!s) return null;
    // P1: one entry per case the code generates, the finished ones first
    // (cases open in order), and never more misses than a case allows.
    if ('cases' in raw) {
      if (!Array.isArray(raw.cases) || !ctx.nCases || raw.cases.length !== ctx.nCases) return null;
      var opened = false, cs = [];
      for (var ci = 0; ci < raw.cases.length; ci++) {
        var p = raw.cases[ci];
        if (!p || typeof p !== 'object' || !oneOf(p.st, CASE_STATES)) return null;
        if (!isInt(p.q, 0, 100000) || !isInt(p.miss, 0, 3)) return null;
        if (p.st === 'open') opened = true;
        else if (opened) return null;
        var entry = { st: p.st, q: p.q, miss: p.miss };
        if ('qs' in p) {
          if (!Array.isArray(p.qs) || p.qs.length > MAX_CASE_QS) return null;
          if (!p.qs.every(function (q) { return isStr(q, MAX_TEXT); })) return null;
          entry.qs = p.qs.slice();
        }
        cs.push(entry);
      }
      s.cases = cs;
    }
    if ('casesClosed' in raw) {
      if (raw.casesClosed !== true || !ctx.nCases) return null;
      s.casesClosed = true;
    }
    return s;
  }

  // Oldest first, then remove until there is room for one more.
  function prune(keep) {
    var ks = ours().filter(function (k) { return k !== keep; });
    if (ks.length < CAP) return;
    var dated = ks.map(function (k) {
      var ts = 0;
      try { ts = JSON.parse(lsGet(k)).ts || 0; } catch (e) {}
      return { k: k, ts: typeof ts === 'number' ? ts : 0 };
    }).sort(function (a, b) { return (a.ts - b.ts) || (a.k < b.k ? -1 : 1); });
    for (var i = 0; i <= ks.length - CAP; i++) lsDel(dated[i].k);
  }

  /*
   * clearAll() pauses saving until unpause(), which app.js calls when the
   * next environment opens. Without the pause the click that cleared would
   * write the environment on screen straight back.
   */
  var paused = false;
  function unpause() { paused = false; }

  // Returns what was written, or null when the snapshot was dropped instead.
  function save(code, fp, raw) {
    if (paused) return null;
    var s = pack(code, fp, raw);
    if (!s) { lsDel(key(code)); return null; }
    prune(key(code));
    return lsSet(key(code), JSON.stringify(s)) ? s : null;
  }

  function load(code, ctx) {
    var txt = lsGet(key(code));
    if (txt === null) return null;
    var raw = null;
    try { raw = JSON.parse(txt); } catch (e) { raw = null; }
    var s = vet(raw, ctx);
    if (!s) lsDel(key(code));
    return s;
  }

  function drop(code) { lsDel(key(code)); }
  function clearAll() { ours().forEach(lsDel); paused = true; }

  function ago(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    if (m < 1) return 'moments ago';
    if (m < 60) return m + ' minute' + (m === 1 ? '' : 's') + ' ago';
    var h = Math.round(m / 60);
    if (h < 48) return h + ' hour' + (h === 1 ? '' : 's') + ' ago';
    var d = Math.round(h / 24);
    return d + ' days ago';
  }

  // What the offer says, built from the snapshot alone. Each part is a
  // finished line, so a hostname is never capitalised into something else.
  function describe(s, now) {
    var parts = [];
    var nq = (s.history || []).length;
    if (nq) parts.push(nq + ' quer' + (nq === 1 ? 'y' : 'ies') + ' in your history');
    if (s.deviceFilter) parts.push('A device filter: ' + s.deviceFilter);
    if (s.selectedHost) parts.push('Device selected: ' + s.selectedHost);
    if (s.selectedRow >= 0) parts.push('A message selected in Detail');
    if (s.cases) {
      var done = s.cases.filter(function (p) { return p.st !== 'open'; }).length;
      parts.push('Cases: ' + done + ' of ' + s.cases.length + ' done');
    }
    return {
      when: ago((now || Date.now()) - s.ts),
      where: (s.screen === 'collector') ? 'the Collector' : 'the dashboard',
      query: s.query || '',
      parts: parts
    };
  }

  NS.resume = {
    PREFIX: PREFIX, VER: VER, CAP: CAP,
    pack: pack, vet: vet, save: save, load: load, drop: drop, clearAll: clearAll, unpause: unpause,
    keys: ours, describe: describe
  };
})(window.Firehose = window.Firehose || {});
