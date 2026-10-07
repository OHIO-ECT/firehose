// U11: the dashboard. Every panel prints the search that produces it, and
// opening a panel runs that search in the collector, so the number on the
// dashboard and the number the collector returns must be the same number.
// dash.js counts in one pass for speed; this proves it agrees with the engine
// for every tile, bar, column and range, and that it stays inside budget at
// the top tier.
//
// Run: /c/Python314/python jsrun.py t_dash.js
var NS = window.Firehose, M = NS.model, C = NS.codes, Q = NS.query, D = NS.dash;
var out = { fails: [], notes: [] };
function ok(n, c, x) { if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }

function runQ(w, s) {
  var a = Q.parse(s);
  if (a.error) return { error: 'PARSE ' + a.msg + ' in ' + s };
  var r = Q.run(w, a, { now: w.tEnd, limit: Infinity });
  return r.error ? { error: 'RUN ' + r.msg + ' in ' + s } : r;
}
function total(w, s) { var r = runQ(w, s); return r.error ? r.error : r.total; }
function counts(w, s) {
  var r = runQ(w, s), map = {};
  if (r.error) return null;
  r.rows.forEach(function (row) { map[row[0]] = row[row.length - 1]; });
  return map;
}

var w = NS.world.build(C.mintCode({ scaleIdx: 2, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 20260815));
out.notes.push('campus ' + w.code + ': ' + w.n + ' events, ' + w.devices.length + ' devices');

D.RANGES.forEach(function (rg) {
  var m = D.model(w, { range: rg.key }), tag = '[' + rg.key + '] ';
  eq(tag + 'the model reports the range asked for', m.range.key, rg.key);

  // Tiles.
  eq(tag + 'messages received matches its search', total(w, m.tiles.total.query), m.tiles.total.n);
  eq(tag + 'errors and worse matches its search', total(w, m.tiles.err.query), m.tiles.err.n);
  eq(tag + 'authentication failures match their search', total(w, m.tiles.auth.query), m.tiles.auth.n);
  var sil = runQ(w, m.tiles.quiet.query);
  eq(tag + 'quiet devices match | silence', sil.error || sil.rows.length, m.tiles.quiet.n);
  var gp = runQ(w, m.tiles.gap.query), miss = 0;
  if (!gp.error) gp.rows.forEach(function (r) { miss += r[2]; });
  eq(tag + 'sequence gaps match | gap', gp.error || miss, m.tiles.gap.missing);
  eq(tag + 'sequenced devices are counted from the inventory', m.tiles.gap.sequenced,
    w.inventory.filter(function (d) { return d.seq; }).length);

  // Severity: every row is its own search, and the rows sum to the whole.
  var sevSum = 0;
  m.severities.forEach(function (s) {
    eq(tag + 'severity ' + s.key + ' matches its search', total(w, s.query), s.n);
    sevSum += s.n;
  });
  eq(tag + 'severities sum to every message', sevSum, m.tiles.total.n);
  var bySev = counts(w, m.queries.severity) || {};
  m.severities.forEach(function (s) { if (s.n) eq(tag + 'count by severity agrees on ' + s.key, bySev[s.key], s.n); });

  // Top lists against the engine's own count by.
  function topAgrees(name, rows, query, cap) {
    var whole = counts(w, query.replace(/ \| sort desc \| head \d+$/, ''));
    ok(tag + name + ' search runs', !!whole, query);
    if (!whole) return;
    rows.forEach(function (x) { var k = x.key !== undefined ? x.key : x.label; eq(tag + name + ' ' + x.label + ' agrees with count by', whole[k], x.n); });
    var want = Object.keys(whole).map(function (k) { return whole[k]; }).sort(function (a, b) { return b - a; })
      .slice(0, cap || rows.length);
    eq(tag + name + ' holds the top counts', rows.map(function (x) { return x.n; }).join(','), want.join(','));
    rows.forEach(function (x) { eq(tag + name + ' ' + x.label + ' drill down matches', total(w, x.query), x.n); });
  }
  topAgrees('errors by host', m.errHosts, m.queries.errHosts, D.TOP);
  topAgrees('apps', m.apps, m.queries.apps, D.TOP);
  topAgrees('roles', m.roles, m.queries.roles);
  topAgrees('auth by host', m.authHosts, m.queries.authHosts, D.TOP);

  // Sites.
  var bySite = counts(w, m.queries.sites) || {};
  m.sites.forEach(function (st) {
    eq(tag + 'site ' + st.name + ' agrees with count by site', bySite[st.name] || 0, st.total);
    eq(tag + 'site ' + st.name + ' drill down matches', total(w, st.query), st.total);
    eq(tag + 'site ' + st.name + ' sparkline sums to its total', st.bins.reduce(function (a, b) { return a + b; }, 0), st.total);
  });

  // Columns: each one's drill down returns exactly its count, on both charts.
  var binSum = 0;
  m.bins.forEach(function (b) {
    eq(tag + 'column ' + b.a + ' matches between', total(w, b.query), b.total);
    eq(tag + 'warning column ' + b.a + ' matches its search', total(w, b.warnQuery), b.err + b.warn);
    binSum += b.total;
  });
  eq(tag + 'the columns cover every message once', binSum, m.tiles.total.n);
  // And the chart's printed search, | rate, buckets the same way.
  var rate = runQ(w, m.queries.volume);
  if (!rate.error) {
    var nonzero = m.bins.filter(function (b) { return b.total > 0; });
    eq(tag + '| rate has one bucket per non-empty column', rate.rows.length, nonzero.length);
    eq(tag + '| rate buckets hold the column counts', rate.rows.map(function (r) { return r[1]; }).join(','),
      nonzero.map(function (b) { return b.total; }).join(','));
  } else ok(tag + 'the volume search runs', false, rate.error);

  // Latest errors: the newest rows of their own search, newest first.
  var lat = runQ(w, m.queries.latest);
  if (!lat.error) {
    var tail = Array.prototype.slice.call(lat.rows, -m.latest.length).reverse();
    eq(tag + 'latest errors are the newest rows of their search', m.latest.map(function (x) { return x.row; }).join(','), tail.join(','));
    ok(tag + 'latest errors are capped at eight', m.latest.length <= 8);
  }

  // Every printed and drill-down search parses.
  var all = [];
  Object.keys(m.queries).forEach(function (k) { all.push(m.queries[k]); });
  Object.keys(m.tiles).forEach(function (k) { all.push(m.tiles[k].query); });
  all.forEach(function (s) { var a = Q.parse(s); ok(tag + 'printed search parses: ' + s, !a.error, a.msg); });
  if (rg.clause) {
    ok(tag + 'every panel search carries the range', all.filter(function (s) { return s.indexOf('silence') < 0; })
      .every(function (s) { return s.indexOf(rg.clause) >= 0; }));
  }
});

// The rendered dashboard: every drill down it offers is a search that parses,
// and nothing on it is written through a markup parser.
(function () {
  var m = D.model(w, { range: 'all' });
  var dom = D.render(m, { chartW: 900 });
  var drills = dom.querySelectorAll('[data-dash-query]');
  ok('the dashboard offers drill downs', drills.length > 40, drills.length);
  var bad = [];
  for (var i = 0; i < drills.length; i++) {
    var s = drills[i].getAttribute('data-dash-query');
    if (Q.parse(s).error) bad.push(s);
  }
  eq('every drill down parses', bad.join(' ; '), '');
  eq('ten cards', dom.querySelectorAll('.fh-dash-card').length, 10);
  eq('five tiles', dom.querySelectorAll('.fh-dash-tile').length, 5);
  eq('four range chips', dom.querySelectorAll('[data-dash-range]').length, 4);
  ok('every chart has a table twin', dom.querySelectorAll('details[data-dash-table]').length === 2);
  var rows = dom.querySelectorAll('[data-dash-row]');
  ok('latest errors carry their row', rows.length === m.latest.length, rows.length + ' vs ' + m.latest.length);
})();

// Deterministic: the same world and range give the same model.
(function () {
  var a = JSON.stringify(D.model(w, { range: '1h' })), b = JSON.stringify(D.model(w, { range: '1h' }));
  ok('the model is deterministic', a === b);
})();

// Every tier builds, including Single with one device, and the top tier
// stays inside budget. The model is built once per environment and range.
[0, 1, 2, 3, 4].forEach(function (s) {
  var wt = s === 2 ? w : NS.world.build(C.mintCode({ scaleIdx: s, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 5100 + s));
  var t0 = performance.now(), m = D.model(wt, { range: 'all' }), ms = Math.round(performance.now() - t0);
  eq(wt.tier.name + ': messages received is every message', m.tiles.total.n, wt.n);
  ok(wt.tier.name + ': has columns', m.bins.length >= 24 && m.bins.length <= 40, m.bins.length);
  out.notes.push(wt.tier.name + ': model in ' + ms + ' ms over ' + wt.n.toLocaleString() + ' events');
  if (s === 4) ok('Firehose tier builds inside 400 ms', ms < 400, ms + ' ms');
});

out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
