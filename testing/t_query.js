// Q1 / Q2: the index, the query language, and the two verbs that carry the
// lesson. Drives a real Campus world, because a grammar that works on a
// synthetic three-row store proves nothing about the planner.
//
// Run: /c/Python314/python jsrun.py t_query.js
var NS = window.Firehose, M = NS.model, C = NS.codes, Q = NS.query, EI = NS.eventIndex;
var out = { fails: [], notes: [], plans: {} };
function ok(n, c, x) { if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }

var code = C.mintCode({ scaleIdx: 2, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 20260815);
var w = NS.world.build(code);
ok('a Campus world builds', !!w && w.n > 1000, 'n=' + (w && w.n));
out.notes.push('world ' + code + ': ' + w.n + ' events, ' + w.devices.length + ' devices');

function run(s, opts) {
  var a = Q.parse(s);
  if (a.error) return { error: true, msg: a.msg, at: a.at, hint: a.hint, fix: a.fix };
  var r = Q.run(w, a, opts);
  return r;
}
function total(s) { var r = run(s); return r.error ? ('ERROR:' + r.msg) : r.total; }

// --- the index -------------------------------------------------------------
ok('rows are sorted by stated time', (function () {
  for (var i = 1; i < w.n; i++) if (w.tStated[i] < w.tStated[i - 1]) return false;
  return true;
})());
ok('the row map is a permutation of every row', (function () {
  var seen = new Uint8Array(w.n);
  for (var i = 0; i < w.n; i++) { if (w.rowMap[i] < 0 || w.rowMap[i] >= w.n) return false; seen[w.rowMap[i]] = 1; }
  for (i = 0; i < w.n; i++) if (!seen[i]) return false;
  return true;
})());
ok('facility and severity are derived from the stored PRI', (function () {
  for (var i = 0; i < w.n; i += 97) {
    if (w.fac[i] !== (w.pri[i] >> 3)) return false;
    if (w.sev[i] !== (w.pri[i] & 7)) return false;
  }
  return true;
})());
ok('every postings list is itself time-sorted', (function () {
  var one = w.index.by.host;
  for (var k = 0; k < one.nKeys; k++) {
    for (var p = one.start[k] + 1; p < one.start[k + 1]; p++) {
      if (one.docs[p] <= one.docs[p - 1]) return false;
    }
  }
  return true;
})());
ok('the arrival ordering covers every row', w.arriveOrder.length === w.n);
ok('the arrival key table is sorted', (function () {
  for (var i = 1; i < w.n; i++) if (w.arriveKey[i] < w.arriveKey[i - 1]) return false;
  return true;
})());
ok('lastSeen is the maximum arrival time per host', (function () {
  var check = new Float64Array(w.dict.host.size());
  for (var i = 0; i < w.n; i++) if (w.tArrive[i] > check[w.host[i]]) check[w.host[i]] = w.tArrive[i];
  for (i = 0; i < check.length; i++) if (check[i] !== w.lastSeen[i]) return false;
  return true;
})());
eq('countOf agrees with a full scan', (function () {
  var id = w.devices[0].hostId, n = 0;
  for (var i = 0; i < w.n; i++) if (w.host[i] === id) n++;
  return n;
})(), EI.countOf(w, 'host', w.devices[0].hostId));

// --- bare text greps, which is the floor -----------------------------------
var allTotal = total('');
eq('an empty query matches everything', allTotal, w.n);
var greppy = run('denied');
ok('bare text matches something in a Campus world', greppy.total > 0, 'total=' + greppy.total);
ok('bare text is case insensitive', total('DENIED') === total('denied'));
ok('bare text matches the message body', (function () {
  var r = run('denied');
  for (var i = 0; i < Math.min(20, r.rows.length); i++) {
    if (M.msgText(w, r.rows[i]).toLowerCase().indexOf('denied') < 0
      && Q.rowText(w, r.rows[i]).toLowerCase().indexOf('denied') < 0) return false;
  }
  return true;
})());
ok('bare text also reaches the decoded host name',
  total(w.devices[0].host) > 0, w.devices[0].host);

// --- regex -----------------------------------------------------------------
var reHit = run('/IPACCESSLOGP/');
ok('a regex literal matches', reHit.total > 0, 'total=' + reHit.total);
eq('a case-sensitive regex misses a wrong-case pattern', total('/ipaccesslogp/'), 0);
ok('the i flag makes it match again', total('/ipaccesslogp/i') === reHit.total);
var badRe = run('/([unclosed/');
ok('a regex that does not compile is reported, not thrown', badRe.error === true, JSON.stringify(badRe));
var unterminated = Q.parse('/nope');
ok('an unterminated regex is a parse error with a hint',
  unterminated.error && /closing slash/.test(unterminated.msg), JSON.stringify(unterminated));

// --- fields and operators --------------------------------------------------
var h0 = w.devices[0].host;
eq('host equality agrees with a scan', total('host=' + h0), (function () {
  var id = w.dict.host.idOf(h0), n = 0;
  for (var i = 0; i < w.n; i++) if (w.host[i] === id) n++;
  return n;
})());
ok('host inequality is the complement', total('host=' + h0) + total('host!=' + h0) === w.n);
ok('host contains matches at least the exact host', total('host~' + h0) >= total('host=' + h0));
ok('an unknown host matches nothing', total('host=nosuchbox') === 0);
ok('a field alias resolves', total('hostname=' + h0) === total('host=' + h0));
ok('a second alias resolves', total('device=' + h0) === total('host=' + h0));

eq('an unknown field is an error naming a near match', (function () {
  var r = run('hsot=x');
  return r.error && /no field named hsot/.test(r.msg) && /host/.test(r.hint) ? 'ok' : JSON.stringify(r);
})(), 'ok');

// --- severity, the inversion ----------------------------------------------
var errWorse = total('severity<=err');
var byHand = (function () {
  var lim = M.sevByKey('err').urgency, n = 0;
  for (var i = 0; i < w.n; i++) if (M.SEVERITIES[w.sev[i]].urgency >= lim) n++;
  return n;
})();
eq('severity<=err means err and worse', errWorse, byHand);
ok('severity<=err returns only err, crit, alert and emerg', (function () {
  var r = run('severity<=err'), seen = {};
  for (var i = 0; i < r.rows.length; i++) seen[M.SEVERITIES[w.sev[r.rows[i]]].key] = 1;
  var keys = Object.keys(seen).sort().join(',');
  out.notes.push('severity<=err returned: ' + keys);
  return Object.keys(seen).every(function (k) {
    return ['emerg', 'alert', 'crit', 'err'].indexOf(k) >= 0;
  });
})());
ok('severity>=info is the debug-and-info end', (function () {
  var r = run('severity>=info');
  for (var i = 0; i < r.rows.length; i++) {
    var k = M.SEVERITIES[w.sev[r.rows[i]]].key;
    if (k !== 'info' && k !== 'debug') return false;
  }
  return true;
})());
ok('the two halves of the severity range partition the world',
  total('severity<=warning') + total('severity>=notice') === w.n,
  total('severity<=warning') + ' + ' + total('severity>=notice') + ' vs ' + w.n);
eq('severity=warning and severity=warn agree', total('severity=warning'), total('severity=warn'));
eq('a nonexistent severity is a helpful error', (function () {
  var r = run('severity=spicy');
  return r.error && /no severity called spicy/.test(r.msg) && /lower is more severe/.test(r.hint) ? 'ok' : JSON.stringify(r);
})(), 'ok');
eq('a facility cannot be range-compared', (function () {
  var r = run('facility<=daemon');
  return r.error && /cannot be compared/.test(r.msg) ? 'ok' : JSON.stringify(r);
})(), 'ok');

// --- facility --------------------------------------------------------------
ok('facility equality works', total('facility=local7') > 0);
eq('a facility alias resolves', total('fac=local7'), total('facility=local7'));
ok('facility values partition', (function () {
  var sum = 0;
  M.FACILITIES.forEach(function (f) { var t = total('facility=' + f.key); if (typeof t === 'number') sum += t; });
  return sum === w.n;
})());

// --- addresses and CIDR ----------------------------------------------------
var d0 = w.devices[0];
ok('an exact source address matches that device', total('src=' + d0.addr) > 0, d0.addr);
var slash8 = total('src=10.0.0.0/8');
eq('a /8 covers the whole estate', slash8, w.n);
var slash24 = total('src=' + M.ip4(d0.ip & 0xFFFFFF00) + '/24');
ok('a /24 covers fewer rows than a /8', slash24 > 0 && slash24 <= slash8, slash24 + ' vs ' + slash8);
ok('a /32 is exactly the one address',
  total('src=' + d0.addr + '/32') === total('src=' + d0.addr));
eq('a malformed prefix is an error', (function () {
  var r = run('src=10.14.3.0/99');
  return r.error && /not a valid prefix|not an address/.test(r.msg) ? 'ok' : JSON.stringify(r);
})(), 'ok');

// --- logic -----------------------------------------------------------------
var h1 = w.devices[1].host;
eq('bare terms AND together',
  total('host=' + h0 + ' severity=info'),
  (function () {
    var id = w.dict.host.idOf(h0), n = 0;
    for (var i = 0; i < w.n; i++) if (w.host[i] === id && M.SEVERITIES[w.sev[i]].key === 'info') n++;
    return n;
  })());
eq('or unions', total('host=' + h0 + ' or host=' + h1),
  total('host=' + h0) + total('host=' + h1));
eq('in is the same as a chain of ors', total('host in (' + h0 + ', ' + h1 + ')'),
  total('host=' + h0) + total('host=' + h1));
eq('not inverts', total('not host=' + h0), w.n - total('host=' + h0));
eq('brackets group', total('(host=' + h0 + ' or host=' + h1 + ') severity=info'),
  total('host=' + h0 + ' severity=info') + total('host=' + h1 + ' severity=info'));

// --- time ------------------------------------------------------------------
var lastHour = run('last 1h');
ok('last 1h is a strict subset of everything', lastHour.total > 0 && lastHour.total < w.n,
  lastHour.total + ' of ' + w.n);
ok('every row in last 1h really is in the last hour', (function () {
  var cut = w.tEnd - 3600000;
  for (var i = 0; i < lastHour.rows.length; i++) if (w.tStated[lastHour.rows[i]] < cut) return false;
  return true;
})());
var since = run('since 12:00');
ok('since 12:00 starts at local noon', (function () {
  for (var i = 0; i < since.rows.length; i++) {
    if (M.hhmm(w.tStated[since.rows[i]], w.tzOffsetMin) < '12:00') return false;
  }
  return true;
})());
var between = run('between 10:00 11:00');
ok('between bounds both ends', (function () {
  for (var i = 0; i < between.rows.length; i++) {
    var hm = M.hhmm(w.tStated[between.rows[i]], w.tzOffsetMin);
    if (hm < '10:00' || hm > '11:00') return false;
  }
  return true;
})());
ok('between is reversible', total('between 11:00 10:00') === between.total);
eq('a bare number in a window is a helpful error', (function () {
  var r = run('last 30');
  return r.error && /needs a unit/.test(r.msg) && r.fix === 'last 30m' ? 'ok' : JSON.stringify(r);
})(), 'ok');

// --- the two clocks --------------------------------------------------------
var byStated = run('severity<=err');
var byArrival = run('severity<=err by arrival');
eq('the two clocks return the same set in M1', byStated.total, byArrival.total);
eq('the default clock is stated', byStated.clock, 'stated');
eq('by arrival selects the arrival clock', byArrival.clock, 'arrival');
var sortedArr = run('severity<=err by arrival | sort asc');
ok('by arrival sorts on the arrival clock', (function () {
  for (var i = 1; i < sortedArr.rows.length; i++) {
    if (w.tArrive[sortedArr.rows[i]] < w.tArrive[sortedArr.rows[i - 1]]) return false;
  }
  return true;
})());

// --- stages ----------------------------------------------------------------
var cnt = run('| count by host');
eq('count by host has one row per host that spoke', cnt.total, (function () {
  var seen = {}; for (var i = 0; i < w.n; i++) seen[w.host[i]] = 1;
  return Object.keys(seen).length;
})());
eq('the counts add up to the whole world',
  cnt.rows.reduce(function (a, r) { return a + r[1]; }, 0), w.n);
eq('count by defaults to descending', cnt.rows[0][1] >= cnt.rows[cnt.rows.length - 1][1], true);
eq('count by two fields is a cross tabulation',
  run('| count by host, severity').cols.join(','), 'host,severity,count');

var uniq = run('| unique host');
eq('unique host has the same cardinality as count by host', uniq.total, cnt.total);

var sortAsc = run('| count by host | sort asc');
ok('sort asc reverses the order',
  sortAsc.rows[0][1] <= sortAsc.rows[sortAsc.rows.length - 1][1]);

eq('head bounds the output', run('| count by host | head 3').total, 3);
eq('tail bounds the output', run('| count by host | tail 3').total, 3);
eq('limit is head', run('severity<=err | limit 5').total, 5);

var ctx = run('severity<=err | context 2');
ok('context widens the result set', ctx.total >= byStated.total, ctx.total + ' vs ' + byStated.total);
ok('context returns rows in stream order', (function () {
  for (var i = 1; i < ctx.rows.length; i++) if (ctx.rows[i] <= ctx.rows[i - 1]) return false;
  return true;
})());
eq('context 0 is the matches themselves', run('severity<=err | context 0').total, byStated.total);

var rate = run('| rate 1h');
eq('rate buckets add up to the whole world',
  rate.rows.reduce(function (a, r) { return a + r[1]; }, 0), w.n);
ok('rate buckets come out in time order', (function () {
  for (var i = 1; i < rate.rows.length; i++) if (rate.rows[i][0] <= rate.rows[i - 1][0]) return false;
  return true;
})());

var firstBy = run('app=sshd | first by host');
ok('first by host returns one row per host', firstBy.total > 0);
ok('first by host really is the earliest per host', (function () {
  var byHost = {};
  var all = run('app=sshd');
  for (var i = 0; i < all.rows.length; i++) {
    var hn = w.dict.host.get(w.host[all.rows[i]]);
    if (byHost[hn] === undefined || w.tStated[all.rows[i]] < byHost[hn]) byHost[hn] = w.tStated[all.rows[i]];
  }
  for (var j = 0; j < firstBy.rows.length; j++) {
    var want = M.hhmmss(byHost[firstBy.rows[j][0]], w.tzOffsetMin);
    if (firstBy.rows[j][1] !== want) return false;
  }
  return true;
})());
eq('bare first is one row', run('severity<=err | first').total, 1);
eq('bare last is one row', run('severity<=err | last').total, 1);

// --- join ------------------------------------------------------------------
var joined = run('severity=info | join on host (severity<=err)');
var errHosts = {};
(function () { var r = run('severity<=err'); for (var i = 0; i < r.rows.length; i++) errHosts[w.host[r.rows[i]]] = 1; })();
ok('join keeps only rows whose host also appears on the right', (function () {
  for (var i = 0; i < joined.rows.length; i++) if (!errHosts[w.host[joined.rows[i]]]) return false;
  return true;
})());
ok('join drops something', joined.total < total('severity=info'),
  joined.total + ' vs ' + total('severity=info'));
eq('join reports what it matched on', joined.joined.field, 'host');

// --- gap -------------------------------------------------------------------
var gap = run('| gap');
eq('gap returns a table', gap.kind, 'table');
eq('an untouched world has no sequence holes', gap.total, 0);
ok('gap says how many hosts could not be checked', /do not emit sequence numbers/.test(gap.gapNote), gap.gapNote);
ok('gap says the sequenced hosts were clean', /no discontinuities/.test(gap.gapNote), gap.gapNote);
out.notes.push('gap note: ' + gap.gapNote);

// A synthetic hole, punched into a copy of the ladder, proves gap finds one.
(function () {
  var hostId = null, b = null;
  for (var k in w.seqByHost) { hostId = k | 0; b = w.seqByHost[k]; break; }
  if (!b || b.n < 10) { out.fails.push('no sequenced host to punch a hole in'); return; }
  var savedSeq = b.seqs[5];
  for (var i = 5; i < b.n; i++) b.seqs[i] += 40;      // 40 messages never arrived
  var holed = run('| gap');
  ok('gap finds a punched hole', holed.total === 1, JSON.stringify(holed.rows));
  if (holed.rows.length) {
    eq('gap counts the missing messages', holed.rows[0][2], 40);
    eq('gap names the host', holed.rows[0][0], w.dict.host.get(hostId));
    eq('gap counts one hole', holed.rows[0][1], 1);
  }
  // A filter that removes the rows either side must NOT invent a second hole,
  // because gap walks the ladder rather than the filtered rows.
  var filtered = run('host=' + w.dict.host.get(hostId) + ' severity<=err | gap');
  ok('gap ignores the other filters when walking the ladder',
    filtered.total === 0 || filtered.rows[0][2] === 40,
    JSON.stringify(filtered.rows));
  for (i = 5; i < b.n; i++) b.seqs[i] -= 40;
  eq('the ladder is restored', b.seqs[5], savedSeq);
})();

// --- silence ---------------------------------------------------------------
var sil = run('| silence 30m');
eq('silence returns a table', sil.kind, 'table');
ok('silence checks every device in the inventory',
  sil.silenceNote.indexOf('checked ' + w.devices.length + ' devices') === 0, sil.silenceNote);
ok('silence finds the decommissioned device', (function () {
  var decom = w.devices.filter(function (d) { return d.status === 'decommissioned'; });
  if (!decom.length) { out.fails.push('invariant 7: the world has no benign quiet device'); return false; }
  var found = sil.rows.map(function (r) { return r[0]; });
  return decom.every(function (d) { return found.indexOf(d.host) >= 0; });
})());
ok('silence does not report a device that spoke inside the window', (function () {
  for (var i = 0; i < sil.rows.length; i++) {
    var hid = w.dict.host.idOf(sil.rows[i][0]);
    if (hid >= 0 && w.lastSeen[hid] >= w.tEnd - 30 * 60000) return false;
  }
  return true;
})());
ok('a wider silence window returns no fewer devices',
  run('| silence 8h').total >= sil.total);
ok('silence carries the lifecycle status so a student can discriminate',
  sil.cols.indexOf('status') >= 0, sil.cols.join(','));
out.notes.push('silence 30m returned ' + sil.total + ' of ' + w.devices.length + ' devices');

// --- the display cap is not an analysis cap --------------------------------
(function () {
  var capped = run('', { limit: 50 });
  eq('a bare search honours the display cap', capped.total, 50);
  ok('and says it was truncated', capped.truncated === true && capped.reason === 'limit');
  var aggregated = run('| count by host', { limit: 50 });
  eq('an aggregate ignores the display cap and counts everything',
    aggregated.rows.reduce(function (a, r) { return a + r[1]; }, 0), w.n);
  var gapAgg = run('| gap', { limit: 3 });
  ok('gap ignores the display cap too', !gapAgg.truncated || gapAgg.reason !== 'limit');
})();

// --- the planner -----------------------------------------------------------
(function () {
  var r = run('host=' + h0 + ' severity<=err');
  var p = r.plan;
  ok('the planner chose an index to drive from', !!p.driver, JSON.stringify(p.considered));
  ok('the planner drove from the cheaper of the two', (function () {
    for (var i = 1; i < p.considered.length; i++) if (p.considered[i].n < p.driver.n) return false;
    return true;
  })(), JSON.stringify(p.considered.map(function (c) { return c.label + '=' + c.n; })));
  out.plans.twoIndexed = Q.explain(w, r);

  var textOnly = run('denied');
  ok('a pure text search has no driver and says so',
    !textOnly.plan.driver && Q.explain(w, textOnly).some(function (l) { return /no index could drive/.test(l); }),
    JSON.stringify(Q.explain(w, textOnly)));
  out.plans.textOnly = Q.explain(w, textOnly);

  var scanCheck = run('host=' + h0);
  ok('an indexed query scans far less than the whole world',
    scanCheck.scanned < w.n / 2, scanCheck.scanned + ' of ' + w.n);
  out.notes.push('host= scanned ' + scanCheck.scanned + ' of ' + w.n + ' rows');
})();

// --- errors are the feature ------------------------------------------------
(function () {
  var stageAsFilter = run('count by host');
  ok('typing a stage as a filter is caught with a runnable fix',
    stageAsFilter.error && /is a stage, not a filter/.test(stageAsFilter.msg)
    && stageAsFilter.fix === 'severity<=err | count by host',
    JSON.stringify(stageAsFilter));

  var badStage = run('| conut by host');
  ok('a misspelled stage suggests the right one',
    badStage.error && /conut is not a stage/.test(badStage.msg) && /count/.test(badStage.hint),
    JSON.stringify(badStage));

  var noValue = run('host=');
  ok('a comparison with no value is caught',
    noValue.error && /no value/.test(noValue.msg), JSON.stringify(noValue));

  var openBracket = run('(host=' + h0);
  ok('an unclosed bracket is caught',
    openBracket.error && /never closed/.test(openBracket.msg), JSON.stringify(openBracket));

  var openQuote = Q.parse('host="oops');
  ok('an unclosed quote is caught',
    openQuote.error && /closing quote/.test(openQuote.msg), JSON.stringify(openQuote));

  var countNoField = run('| count');
  ok('count with no field is caught with a fix',
    countNoField.error && countNoField.fix === 'count by host', JSON.stringify(countNoField));

  var rateNoUnit = run('| rate 5');
  ok('a rate bucket with no unit is caught with a fix',
    rateNoUnit.error && rateNoUnit.fix === 'rate 5m', JSON.stringify(rateNoUnit));

  var silenceNoUnit = run('| silence 10');
  ok('a silence window with no unit is caught with a fix',
    silenceNoUnit.error && silenceNoUnit.fix === 'silence 10m', JSON.stringify(silenceNoUnit));

  ok('every error carries a position', (function () {
    var cases = ['host=', 'hsot=x', '| conut', '(host=a', 'count by host'];
    for (var i = 0; i < cases.length; i++) {
      var r = run(cases[i]);
      if (!r.error) return false;
      if (typeof r.at !== 'number' || r.at < 0) return false;
    }
    return true;
  })());

  ok('nothing in the grammar throws', (function () {
    var junk = ['|', '||', '~', '=', ')', '((((', 'host~~~', '| | |', 'not', 'or or',
      'between', 'since', 'last', 'join on', '| join on host', 'host in (', '/'];
    for (var i = 0; i < junk.length; i++) {
      try { run(junk[i]); } catch (e) { out.fails.push('threw on ' + JSON.stringify(junk[i]) + ': ' + e); return false; }
    }
    return true;
  })());
})();

// --- diagnose --------------------------------------------------------------
(function () {
  var a = Q.parse('host=' + h0 + ' host=' + h1);
  var r = Q.run(w, a);
  eq('two different hosts match nothing', r.total, 0);
  var d = Q.diagnose(w, a);
  ok('diagnose reports each conjunct separately', d.parts.length === 2, JSON.stringify(d.parts));
  ok('both terms match on their own', d.parts.every(function (p) { return p.inWindow > 0; }),
    JSON.stringify(d.parts));
  ok('so diagnose blames the pair rather than a single term',
    !d.culprit && d.pair && /host=/.test(d.pair.a) && /host=/.test(d.pair.b), JSON.stringify(d));

  var a2 = Q.parse('host=' + h0 + ' between 03:00 03:05');
  var d2 = Q.diagnose(w, a2);
  ok('a term that matches outside the window is identified as the culprit',
    d2 && d2.culprit && d2.culprit.overall > 0 && d2.culprit.inWindow === 0,
    JSON.stringify(d2 && d2.culprit));
})();

// --- help card and completion surface --------------------------------------
ok('every example on the help card parses and runs', (function () {
  var bad = [];
  Q.HELP.examples.forEach(function (ex) {
    var r = run(ex);
    if (r.error) bad.push(ex + ' :: ' + r.msg);
  });
  if (bad.length) out.fails.push('help examples failed: ' + bad.join(' | '));
  return !bad.length;
})());
ok('every field named on the help card resolves', (function () {
  var line = Q.HELP.lines.filter(function (l) { return l.indexOf('FIELDS') === 0; })[0] || '';
  var words = line.replace('FIELDS', '').trim().split(/\s+/);
  return words.every(function (x) { return !!Q.resolveField(x); });
})());
ok('every stage named on the help card is a real stage', (function () {
  var listed = Q.HELP.lines
    .map(function (l) { return (l.match(/^ {2}(\w+)/) || [])[1]; })
    .filter(Boolean);
  return listed.every(function (s) { return !!Q.STAGE_WORDS[s]; });
})());

out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
