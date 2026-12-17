// U15: resume snapshots. pack() keeps only what differs from a fresh
// environment, vet() is the one gate and refuses anything malformed or from
// another world, and storage is capped and touches only this app's keys.
// The refresh itself is driven end to end by testing/resume.py.
//
// jsrun's blank page has no storage of its own, so a Map-backed stand-in is
// installed in its place; resume.js reaches localStorage at call time.
//
// Run: /c/Python314/python jsrun.py t_resume.js
var NS = window.Firehose, M = NS.model, C = NS.codes, RS = NS.resume;
var out = { fails: [], notes: [] };
function ok(n, c, x) { if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }
// Key order is not part of a snapshot's meaning.
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    var o = {};
    Object.keys(v).sort().forEach(function (k) { o[k] = canon(v[k]); });
    return o;
  }
  return v;
}
function same(a, b) { return JSON.stringify(canon(a)) === JSON.stringify(canon(b)); }

var store = new Map();
var fake = {
  getItem: function (k) { return store.has(k) ? store.get(k) : null; },
  setItem: function (k, v) { store.set(k, String(v)); },
  removeItem: function (k) { store.delete(k); },
  key: function (i) { return Array.from(store.keys())[i] || null; },
  get length() { return store.size; }
};
Object.defineProperty(window, 'localStorage', { value: fake, configurable: true });

var code = C.mintCode({ scaleIdx: 2, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 7100);
var w = NS.world.build(code);
var fp = M.fingerprint(w);
var hosts = {};
w.devices.forEach(function (d) { hosts[d.host] = 1; });
function ctx(over) {
  var c = { code: w.code, fp: function () { return fp; }, n: w.n, hosts: hosts,
    formatToggle: !!w.tier.formatToggle, ranges: NS.dash.RANGES.map(function (r) { return r.key; }) };
  for (var k in over || {}) c[k] = over[k];
  return c;
}
function fresh() {
  return { query: '', draft: '', history: [], deviceFilter: '', selectedRow: -1, selectedHost: null,
    screen: 'dash', view: 'raw', forceFmt: null, follow: false, tab: 'detail', pane: 'collector',
    dashRange: 'all', dashTables: {}, devW: null, sideW: null, scrollLog: 0, scrollDev: 0, scrollDash: 0 };
}
function worked() {
  var r = fresh();
  r.query = 'severity<=err | count by host';
  r.draft = r.query;
  r.history = ['host=a', 'severity<=err | count by host'];
  r.deviceFilter = 'role=core';
  r.selectedRow = 12;
  r.selectedHost = w.devices[3].host;
  r.screen = 'collector';
  r.view = 'grid';
  r.tab = 'console';
  r.pane = 'devices';
  r.dashRange = '1h';
  r.dashTables = { volume: true, sev: false };
  r.devW = 260; r.sideW = 340;
  r.scrollLog = 420; r.scrollDev = 0; r.scrollDash = 90;
  return r;
}

// --- pack: default elision, and progress decides whether to keep ----------
eq('a fresh environment packs to nothing', RS.pack(w.code, fp, fresh()), null);
(function () {
  var r = fresh(); r.history = ['host=x']; r.devW = 300; r.sideW = 300; r.dashRange = '4h';
  eq('history and layout alone are not progress', RS.pack(w.code, fp, r), null);
  r = fresh(); r.screen = 'collector';
  ok('leaving the dashboard is progress', !!RS.pack(w.code, fp, r));
  r = fresh(); r.draft = 'host=';
  ok('an unsubmitted draft is progress', !!RS.pack(w.code, fp, r));
  r = fresh(); r.query = 'host=a'; r.draft = '';
  eq('a box cleared without running is kept as an empty draft', RS.pack(w.code, fp, r).draft, '');
  r.draft = 'host=a';
  ok('a draft equal to the query is elided', !('draft' in RS.pack(w.code, fp, r)));
})();
var packed = RS.pack(w.code, fp, worked());
['view', 'tab', 'pane', 'dashRange', 'devW', 'scrollLog', 'scrollDash', 'history', 'dashTables'].forEach(function (f) {
  ok('a worked snapshot carries ' + f, f in packed);
});
ok('defaults are elided (follow, forceFmt, scrollDev)', !('follow' in packed) && !('forceFmt' in packed) && !('scrollDev' in packed));
ok('only open dashboard tables are kept', same(packed.dashTables, ['volume']));
eq('the code is upper-cased', packed.code, w.code.toUpperCase());

// --- vet: the round trip, and every refusal ---------------------------------
var back = RS.vet(JSON.parse(JSON.stringify(packed)), ctx());
ok('a packed snapshot survives the gate unchanged', same(back, packed), JSON.stringify(back));
function refused(name, mutate, c) {
  var raw = JSON.parse(JSON.stringify(packed));
  mutate(raw);
  eq('refuses ' + name, RS.vet(raw, ctx(c)), null);
}
refused('another version', function (r) { r.v = 2; });
refused('another code', function (r) { r.code = 'FH1-000000000'; });
refused('another world', function (r) { r.fp = (r.fp + 1) >>> 0; });
refused('a row past the end', function (r) { r.selectedRow = w.n; });
refused('a negative row', function (r) { r.selectedRow = -2; });
refused('a host that is not in the inventory', function (r) { r.selectedHost = 'nope-01'; });
refused('an unknown screen', function (r) { r.screen = 'admin'; });
refused('an unknown tab', function (r) { r.tab = 'answers'; });
refused('an unknown pane', function (r) { r.pane = 'x'; });
refused('an unknown view', function (r) { r.view = 'html'; });
refused('an unknown range', function (r) { r.dashRange = '9y'; });
refused('a format override off the Single tier', function (r) { r.forceFmt = 1; });
refused('follow that is not true', function (r) { r.follow = 'yes'; });
refused('a query that is not text', function (r) { r.query = { evil: 1 }; });
refused('an oversized query', function (r) { r.query = new Array(2002).join('x'); });
refused('a history that is not a list', function (r) { r.history = 'host=a'; });
refused('a history item that is not text', function (r) { r.history = ['ok', 5]; });
refused('an oversized history', function (r) { r.history = new Array(102).join('q,').split(',').slice(0, 101); });
refused('half a pane split', function (r) { delete r.sideW; });
refused('a fractional scroll', function (r) { r.scrollLog = 1.5; });
eq('refuses an array', RS.vet([packed], ctx()), null);
eq('refuses null', RS.vet(null, ctx()), null);
(function () {
  var raw = JSON.parse(JSON.stringify(packed));
  raw.answerKey = 'leaked';
  raw.__proto__x = 1;
  var v = RS.vet(raw, ctx());
  ok('an unknown field is dropped, not carried', v && !('answerKey' in v) && !('__proto__x' in v));
})();
(function () {
  var single = NS.world.build(C.mintCode({ scaleIdx: 0, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 7101));
  ok('the Single tier has the format toggle', !!single.tier.formatToggle);
  var r = fresh(); r.query = 'host=x'; r.forceFmt = M.FMT.rfc5424;
  var sfp = M.fingerprint(single), sh = {};
  single.devices.forEach(function (d) { sh[d.host] = 1; });
  var p = RS.pack(single.code, sfp, r);
  var v = RS.vet(JSON.parse(JSON.stringify(p)), { code: single.code, fp: function () { return sfp; }, n: single.n,
    hosts: sh, formatToggle: true, ranges: ['all', '4h', '1h', '15m'] });
  ok('a format override survives on the Single tier', v && v.forceFmt === M.FMT.rfc5424);
})();
(function () {
  // Same seed body, another tier: another world, so another fingerprint.
  var other = NS.world.build(C.mintCode({ scaleIdx: 3, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 7100));
  ok('another tier at the same seed fingerprints differently', M.fingerprint(other) !== fp);
})();

// --- case progress (P1) and the queries the badges read (P4) ---------------
(function () {
  var r = fresh();
  r.cases = [{ st: 'solved', q: 2, miss: 1, qs: ['severity<=err', 'host=web01'] },
    { st: 'open', q: 1, miss: 0, qs: ['app=sshd'] }, { st: 'open', q: 0, miss: 0, qs: [] },
    { st: 'open', q: 0, miss: 0, qs: [] }, { st: 'open', q: 0, miss: 0, qs: [] }];
  r.casesOpen = false;
  var pk = RS.pack(w.code, fp, r);
  ok('case progress is progress', !!pk && pk.cases.length === 5);
  ok('the queries ride along, elided where empty', same(pk.cases[0].qs, ['severity<=err', 'host=web01']) && !('qs' in pk.cases[2]));
  ok('a closed panel is remembered', pk.casesClosed === true);
  var back = RS.vet(JSON.parse(JSON.stringify(pk)), ctx({ nCases: 5 }));
  ok('case progress survives the gate', !!back && same(back.cases, pk.cases), JSON.stringify(back && back.cases));
  function refusedCases(name, mutate, n) {
    var raw = JSON.parse(JSON.stringify(pk));
    mutate(raw);
    eq('refuses ' + name, RS.vet(raw, ctx({ nCases: n === undefined ? 5 : n })), null);
  }
  refusedCases('cases where the code has none', function () {}, 0);
  refusedCases('the wrong number of cases', function (x) { x.cases.pop(); });
  refusedCases('an unknown case state', function (x) { x.cases[0].st = 'won'; });
  refusedCases('an open case before a finished one', function (x) { x.cases[1].st = 'solved'; x.cases[0].st = 'open'; x.cases[2].st = 'solved'; });
  refusedCases('more misses than a case allows', function (x) { x.cases[0].miss = 4; });
  refusedCases('a recorded query that is not text', function (x) { x.cases[0].qs = ['ok', 7]; });
  refusedCases('too many recorded queries', function (x) { x.cases[0].qs = new Array(102).join('q,').split(',').slice(0, 101); });
})();

// --- storage: one key per code, the cap, and only our keys ------------------
store.clear();
store.set('nightshift.theme', 'dark');
store.set('hostbound.resume.HB1-1ABCDEFG', '{"v":1}');
store.set('firehose.theme', 'light');
var wrote = RS.save(w.code, fp, worked());
ok('save writes the snapshot under the code', !!wrote && store.has('firehose.resume.' + w.code.toUpperCase()));
var loaded = RS.load(w.code, ctx());
ok('load returns the vetted snapshot', loaded && loaded.query === worked().query);
RS.save(w.code, fp, fresh());
ok('saving a fresh state removes the snapshot', !store.has('firehose.resume.' + w.code.toUpperCase()));
RS.save(w.code, fp, worked());
eq('a snapshot from another world is refused on load', RS.load(w.code, ctx({ fp: function () { return fp ^ 1; } })), null);
ok('and its key is deleted', !store.has('firehose.resume.' + w.code.toUpperCase()));
store.set('firehose.resume.' + w.code.toUpperCase(), '{not json');
eq('a corrupt key is refused', RS.load(w.code, ctx()), null);
ok('and deleted', !store.has('firehose.resume.' + w.code.toUpperCase()));

(function () {
  for (var i = 0; i < 6; i++) {
    store.set('firehose.resume.FH1-OLD00000' + i, JSON.stringify({ v: 1, code: 'FH1-OLD00000' + i, fp: 1, ts: 1000 + i }));
  }
  RS.save(w.code, fp, worked());
  var ours = RS.keys();
  eq('the cap holds at ' + RS.CAP, ours.length, RS.CAP);
  ok('the newest save is kept', ours.indexOf('firehose.resume.' + w.code.toUpperCase()) >= 0);
  ok('the oldest are the ones pruned', ours.indexOf('firehose.resume.FH1-OLD000000') < 0
    && ours.indexOf('firehose.resume.FH1-OLD000001') < 0 && ours.indexOf('firehose.resume.FH1-OLD000005') >= 0);
  ok('another app\'s keys are never counted or removed',
    store.get('nightshift.theme') === 'dark' && store.has('hostbound.resume.HB1-1ABCDEFG'));
})();

RS.clearAll();
eq('clearAll removes every snapshot', RS.keys().length, 0);
ok('and leaves the preferences and other apps alone',
  store.get('firehose.theme') === 'light' && store.get('nightshift.theme') === 'dark');
eq('saving is paused after clearAll', RS.save(w.code, fp, worked()), null);
ok('nothing was written while paused', RS.keys().length === 0);
RS.unpause();
ok('unpause turns saving back on', !!RS.save(w.code, fp, worked()));

// --- describe: what the offer says ------------------------------------------
(function () {
  var d = RS.describe(packed, packed.ts + 5 * 60000);
  eq('the offer says when', d.when, '5 minutes ago');
  eq('and where', d.where, 'the Collector');
  ok('and counts the history', d.parts[0] === '2 queries in your history', d.parts[0]);
  var one = JSON.parse(JSON.stringify(packed)); one.history = ['x'];
  ok('one query is singular', RS.describe(one, one.ts).parts[0] === '1 query in your history');
  eq('a minute is singular', RS.describe(packed, packed.ts + 60000).when, '1 minute ago');
  ok('a hostname is shown as it is written', d.parts.indexOf('Device selected: ' + packed.selectedHost) >= 0, d.parts.join(' | '));
  ok('the device filter is quoted', d.parts.indexOf('A device filter: role=core') >= 0, d.parts.join(' | '));
})();

out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
