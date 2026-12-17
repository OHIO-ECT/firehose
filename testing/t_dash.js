// U11 and U16: the dashboard. Every panel prints the search that produces it,
// and the dashboard search scopes every panel, so the number on the dashboard
// and the number the collector returns for the printed search must be the
// same number, with or without a search. dash.js counts in one pass for
// speed; this proves it agrees with the engine for every counter, band,
// slice, series, column and row, at every preset and under a set of real
// searches, that the pills are the search's own terms, that colour follows
// the entity across views, and that the model stays inside budget.
//
// Run: /c/Python314/python jsrun.py t_dash.js
var NS = window.Firehose, M = NS.model, C = NS.codes, Q = NS.query, D = NS.dash, B = NS.builder;
var out = { fails: [], notes: [] }, checks = 0;
function ok(n, c, x) { checks++; if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }

function runQ(w, s) {
  var a = Q.parse(s);
  if (a.error) return { error: 'PARSE ' + a.msg + ' in ' + s };
  var r = Q.run(w, a, { now: w.tEnd, limit: Infinity, deadline: 20000 });
  return r.error ? { error: 'RUN ' + r.msg + ' in ' + s } : r;
}
function total(w, s) { var r = runQ(w, s); return r.error ? r.error : r.total; }
function counts(w, s) {
  var r = runQ(w, s), map = {};
  if (r.error) return null;
  r.rows.forEach(function (row) { map[row[0]] = row[row.length - 1]; });
  return map;
}
function noTail(s) { return s.replace(/ \| sort desc \| head \d+$/, ''); }

var w = NS.world.build(C.mintCode({ scaleIdx: 2, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 20260815));
out.notes.push('campus ' + w.code + ': ' + w.n + ' events, ' + w.devices.length + ' devices');

/*
 * The proof for one model. `deep` adds the per-column checks of every band
 * and every host series, which are a few hundred searches, so they run on a
 * handful of models rather than all of them.
 */
function prove(m, tag, deep) {
  var t = m.tiles, sc = m.scope;

  // Counters.
  eq(tag + 'messages match their search', total(w, t.total.query), t.total.n);
  eq(tag + 'errors and worse match their search', total(w, t.err.query), t.err.n);
  eq(tag + 'authentication failures match their search', total(w, t.fail.query), t.fail.n);
  eq(tag + 'authentication successes match their search', total(w, t.ok.query), t.ok.n);
  var sil = runQ(w, t.quiet.query);
  eq(tag + 'quiet devices match | silence', sil.error || sil.rows.length, t.quiet.n);
  var gp = runQ(w, t.gap.query), miss = 0;
  if (!gp.error) gp.rows.forEach(function (r) { miss += r[2]; });
  eq(tag + 'missing messages match | gap', gp.error || miss, t.gap.missing);

  // Severity ladder and bands: each its own search, each summing to the whole.
  var sevSum = 0, bySev = counts(w, m.queries.severity) || {};
  m.severities.forEach(function (s) {
    eq(tag + 'severity ' + s.key + ' matches its search', total(w, s.query), s.n);
    if (s.n) eq(tag + 'count by severity agrees on ' + s.key, bySev[s.key], s.n);
    sevSum += s.n;
  });
  eq(tag + 'severities sum to every message', sevSum, t.total.n);
  var bandSum = 0;
  m.bands.forEach(function (bd) {
    eq(tag + 'band ' + bd.key + ' matches its search', total(w, bd.query), bd.n);
    bandSum += bd.n;
  });
  eq(tag + 'bands sum to every message', bandSum, t.total.n);

  // Donuts and the host series: each slice its own search, Other included,
  // and the slices agree with the printed count by and hold its top counts.
  function share(name, sh, query) {
    var whole = counts(w, noTail(query));
    ok(tag + name + ' search runs', !!whole, query);
    var sum = 0, slotsSeen = {};
    sh.items.forEach(function (x) {
      eq(tag + name + ' ' + x.label + ' matches its search', total(w, x.query), x.n);
      if (whole) eq(tag + name + ' ' + x.label + ' agrees with count by', whole[x.key], x.n);
      ok(tag + name + ' ' + x.label + ' has a slot of its own', x.slot >= 0 && x.slot < D.SLOTS && !slotsSeen[x.slot], x.slot);
      slotsSeen[x.slot] = 1;
      sum += x.n;
    });
    eq(tag + name + ' Other matches its search', total(w, sh.other.query), sh.other.n);
    eq(tag + name + ' slices and Other make the whole', sum + sh.other.n, sh.total);
    if (whole) {
      var want = Object.keys(whole).map(function (k) { return whole[k]; }).sort(function (a, b) { return b - a; })
        .slice(0, sh.items.length);
      eq(tag + name + ' holds the top counts', sh.items.map(function (x) { return x.n; }).join(','), want.join(','));
    }
  }
  share('apps', m.apps, m.queries.apps);
  share('roles', m.roles, m.queries.roles);
  share('error hosts', m.errHosts, m.queries.errHosts);
  eq(tag + 'the host series covers every error', m.errHosts.total, t.err.n);

  var byFail = counts(w, noTail(m.queries.failHosts)) || {};
  m.failHosts.forEach(function (x) {
    eq(tag + 'auth failures ' + x.label + ' match their search', total(w, x.query), x.n);
    eq(tag + 'auth failures ' + x.label + ' agree with count by', byFail[x.label], x.n);
  });

  // Sites.
  var bySite = counts(w, m.queries.sites) || {};
  m.sites.forEach(function (st) {
    eq(tag + 'site ' + st.name + ' agrees with count by site', bySite[st.name] || 0, st.total);
    eq(tag + 'site ' + st.name + ' matches its search', total(w, st.query), st.total);
    eq(tag + 'site ' + st.name + ' sparkline sums to its total', st.bins.reduce(function (a, b) { return a + b; }, 0), st.total);
  });

  // Columns: each one's span holds exactly its count, and the columns cover
  // every message once.
  var binSum = 0;
  m.bins.forEach(function (b) {
    eq(tag + 'column ' + b.a + ' matches its span', total(w, b.query), b.total);
    binSum += b.total;
    if (!deep) return;
    m.bands.forEach(function (bd, k) {
      eq(tag + 'column ' + b.a + ' band ' + bd.key, total(w, D.compose(bd.pill, sc, b.pill)), b.bands[k]);
    });
    m.errHosts.items.forEach(function (it, k) {
      eq(tag + 'column ' + b.a + ' host ' + it.label, total(w, D.compose('severity<=err ' + it.pill, sc, b.pill)), b.hosts[k]);
    });
    eq(tag + 'column ' + b.a + ' other hosts', total(w, D.compose('severity<=err', sc, b.pill)) - b.hosts.reduce(function (a, v) { return a + v; }, 0),
      b.hostOther);
  });
  eq(tag + 'the columns cover every message once', binSum, t.total.n);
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
    ok(tag + 'latest errors are capped at ' + D.LATEST, m.latest.length <= D.LATEST);
  }

  // Every printed search parses, and every one but silence carries the
  // dashboard filter and the window.
  var all = [];
  Object.keys(m.queries).forEach(function (k) { all.push(m.queries[k]); });
  Object.keys(t).forEach(function (k) { all.push(t[k].query); });
  all.forEach(function (s) { var a = Q.parse(s); ok(tag + 'printed search parses: ' + s, !a.error, a.msg); });
  var scoped = all.filter(function (s) { return s.indexOf('silence') < 0; });
  if (sc.filterTerm) ok(tag + 'every panel search carries the filter', scoped.every(function (s) { return s.indexOf(sc.filterTerm) === 0; }));
  if (m.range.clause) ok(tag + 'every panel search carries the window', scoped.every(function (s) { return s.indexOf(m.range.clause) >= 0; }));
  ok(tag + 'the model is not truncated', !m.truncated);
}

// --- every preset, no search ------------------------------------------------------
D.RANGES.forEach(function (rg) {
  var m = D.model(w, { range: rg.key }), tag = '[' + rg.key + '] ';
  eq(tag + 'the model reports the range asked for', m.range.key, rg.key);
  prove(m, tag, rg.key === 'all');
});

// --- real searches ----------------------------------------------------------------
var site0 = w.sites[0].name, site1 = w.sites[w.sites.length - 1].name;
var busy = D.model(w, { range: 'all' }).errHosts.items[0].label;
[
  ['site', B.termFor('site', '=', site0), 'all', true],
  ['severity', 'severity<=warning', '4h', false],
  ['host', B.termFor('host', '=', busy), 'all', true],
  ['regex', '/upstream timed out/', '1h', false],
  ['or', '(' + B.termFor('site', '=', site0) + ' or ' + B.termFor('site', '=', site1) + ') severity<=err', 'all', false],
  ['untagged', 'app=""', '15m', false],
  ['window', 'between 09:00 10:30', 'all', true],
  ['window and term', 'not role=access since 13:00', 'all', false]
].forEach(function (c) {
  var sc = D.scope(c[1], c[2]), tag = '[' + c[0] + ': ' + c[1] + '] ';
  ok(tag + 'the search reads', !sc.error, sc.error && sc.error.msg);
  if (sc.error) return;
  var m = D.model(w, { scope: sc });
  ok(tag + 'the search narrows something', m.tiles.total.n > 0 && m.tiles.total.n <= w.n, m.tiles.total.n);
  prove(m, tag, c[3]);
});

// --- the search and its pills -------------------------------------------------------
(function () {
  var sc = D.scope('site=Chillicothe host in (a, b) msg~/a b|c/ not role=core "two words" last 4h', 'all');
  eq('pills are the top-level terms in order', sc.pills.map(function (p) { return p.text; }).join(' ; '),
    'site=Chillicothe ; host in (a, b) ; msg~/a b|c/ ; not role=core ; "two words" ; last 4h');
  eq('a window in the search replaces the preset', sc.rg.custom && sc.rg.clause, 'last 4h');
  sc = D.scope('severity<=err last 1h host=x between 09:00 10:00', '4h');
  eq('the last of two windows is the one kept', sc.src, 'severity<=err host=x between 09:00 10:00');
  sc = D.scope('site=a or site=b', 'all');
  eq('a top-level or is one pill', sc.pills.length, 1);
  eq('and is bracketed when composed', D.compose('severity<=err | count by host', sc), '(site=a or site=b) severity<=err | count by host');
  var more = D.withTerm(sc, 'host=x');
  eq('adding a term after an or brackets the or', more, '(site=a or site=b) host=x');
  eq('which reads back as two pills', D.scope(more, 'all').pills.length, 2);
  sc = D.scope('site=a host=x last 4h', 'all');
  eq('a repeated term is not added twice', D.withTerm(sc, 'host=x'), sc.src);
  eq('a new window replaces the old one', D.withTerm(sc, 'between 10:00 10:15'), 'site=a host=x between 10:00 10:15');
  eq('a new term goes ahead of the window', D.withTerm(sc, 'app=nginx'), 'site=a host=x app=nginx last 4h');
  eq('removing a pill removes its words', D.withoutPill(sc, 1), 'site=a last 4h');
  eq('compose puts the filter first and the window last',
    D.compose('severity<=err | count by host', D.scope('site=a last 4h', 'all')), 'site=a severity<=err last 4h | count by host');
  eq('an empty search composes to the panel alone', D.compose('| count by app', D.scope('', 'all')), '| count by app');
  ok('a pipe is refused', !!D.scope('site=a | count by host', 'all').error);
  ok('by arrival is refused', !!D.scope('site=a by arrival', 'all').error);
  ok('a broken search is refused', !!D.scope('site=', 'all').error);
  ok('an unknown field is refused', !!D.scope('nosuchfield=1', 'all').error);
})();

// --- colour follows the entity ---------------------------------------------------------
(function () {
  var slots = {};
  var m1 = D.model(w, { range: 'all', slots: slots });
  var m2 = D.model(w, { scope: D.scope(B.termFor('site', '=', site1), 'all'), slots: slots });
  ['apps', 'roles', 'errHosts'].forEach(function (k) {
    var first = {};
    m1[k].items.forEach(function (x) { first[x.key] = x.slot; });
    m2[k].items.forEach(function (x) {
      if (first[x.key] !== undefined) eq(k + ' ' + x.label + ' keeps its colour when the search narrows', x.slot, first[x.key]);
    });
    var seen = {};
    m2[k].items.forEach(function (x) { ok(k + ' slots stay unique in a view', !seen[x.slot], x.slot); seen[x.slot] = 1; });
  });
})();

// --- the rendered dashboard ----------------------------------------------------------
(function () {
  var sc = D.scope(B.termFor('site', '=', site0) + ' severity<=warning last 4h', 'all');
  var m = D.model(w, { scope: sc });
  var dom = D.render(m, { chartW: 900, tables: { volume: true } });
  eq('six counters', dom.querySelectorAll('.fh-dash-counter').length, 6);
  eq('nine panels', dom.querySelectorAll('.fh-dash-card').length, 9);
  eq('a pill per term, each removable', dom.querySelectorAll('[data-dash-unpill]').length, sc.pills.length);
  eq('the picker says the window is the search\'s', dom.querySelector('#fh-dash-range').value, 'custom');
  ok('two donuts', dom.querySelectorAll('svg.fh-dash-donut').length === 2);
  ok('an open table shows', dom.querySelectorAll('.fh-dash-table').length === 1);
  var drills = dom.querySelectorAll('[data-dash-query]'), bad = [];
  for (var i = 0; i < drills.length; i++) { var s = drills[i].getAttribute('data-dash-query'); if (Q.parse(s).error) bad.push(s); }
  eq('every drill down parses', bad.join(' ; '), '');
  var pills = dom.querySelectorAll('[data-dash-pill]'), badP = [];
  for (i = 0; i < pills.length; i++) {
    var next = D.withTerm(sc, pills[i].getAttribute('data-dash-pill'));
    if (D.scope(next, 'all').error) badP.push(pills[i].getAttribute('data-dash-pill'));
  }
  ok('the dashboard offers terms to press', pills.length > 40, pills.length);
  eq('every term a press would add still reads', badP.join(' ; '), '');
  ok('latest errors carry their row', dom.querySelectorAll('tr[data-dash-row]').length === m.latest.length);
  var err = D.render(m, { draft: 'site=a | count', error: D.scope('site=a | count', 'all').error });
  ok('a refused search shows why', !!err.querySelector('.fh-dash-err') && err.querySelector('#fh-dash-search').value === 'site=a | count');
})();

// Deterministic: the same world and search give the same model.
(function () {
  var a = JSON.stringify(D.model(w, { range: '1h', search: 'severity<=warning' }));
  var b = JSON.stringify(D.model(w, { range: '1h', search: 'severity<=warning' }));
  ok('the model is deterministic', a === b);
})();

// Every tier builds, including Single with one device, and the top tier stays
// inside budget with and without a search.
[0, 1, 2, 3, 4].forEach(function (s) {
  var wt = s === 2 ? w : NS.world.build(C.mintCode({ scaleIdx: s, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 5100 + s));
  var t0 = performance.now(), m = D.model(wt, { range: 'all' }), ms = Math.round(performance.now() - t0);
  eq(wt.tier.name + ': messages is every message', m.tiles.total.n, wt.n);
  ok(wt.tier.name + ': has columns', m.bins.length >= 24 && m.bins.length <= 40, m.bins.length);
  var t1 = performance.now(), ms2;
  var m2 = D.model(wt, { search: 'severity<=warning' });
  ms2 = Math.round(performance.now() - t1);
  eq(wt.tier.name + ': a search narrows to its own count', m2.tiles.total.n, total(wt, 'severity<=warning'));
  out.notes.push(wt.tier.name + ': model in ' + ms + ' ms, ' + ms2 + ' ms with a search, over ' + wt.n.toLocaleString() + ' events');
  if (s === 4) {
    ok('Firehose tier builds inside 400 ms', ms < 400, ms + ' ms');
    ok('Firehose tier builds a search inside 600 ms', ms2 < 600, ms2 + ' ms');
  }
});

out.notes.push(checks + ' checks');
out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
