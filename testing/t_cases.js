// P1 to P7: Cases. Every generated answer is what its reference query
// returns when the engine runs it; cases are generated from the code and
// never touch the world; no case is one the dashboard already answers; the
// answer checker accepts what a student would type and nothing else; and the
// marks add up without collapsing into one score.
//
// cases.js counts each answer by a direct scan, so this is two independent
// paths agreeing, the arrangement t_dash.js uses for the dashboard.
//
// Run: /c/Python314/python jsrun.py t_cases.js
var NS = window.Firehose, M = NS.model, C = NS.codes, Q = NS.query, K = NS.cases, D = NS.dash;
var out = { fails: [], notes: [] };
function ok(n, c, x) { if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }

function codeFor(sc, seed, cases) {
  return C.mintCode({ scaleIdx: sc, familyIdx: 0, faultCountIdx: 0, transportIdx: 1, cases: cases }, seed);
}

// What the engine says the answer is, read the way a student would read it.
function engineAnswer(w, c) {
  var res = Q.run(w, Q.parse(c.query), { now: w.tEnd });
  if (!res || res.error) return { err: res ? res.msg : 'no result' };
  if (res.truncated) return { err: 'the result was truncated' };
  var off = w.tzOffsetMin || 0;
  if (c.skill === 'find') {
    if (res.total !== 1) return { err: 'the phrase matched ' + res.total + ' lines, not one' };
    var r0 = res.rows[0];
    return { v: c.type === 'time' ? M.hhmm(w.tStated[r0], off) : w.dict.host.get(w.host[r0]) };
  }
  if (c.skill === 'count') return { v: String(res.total) };
  if (c.skill === 'rank') {
    // The top must be the only top: run it again without the head.
    var full = Q.run(w, Q.parse(c.query.replace(/ \| head 1$/, '')), { now: w.tEnd });
    if (full.rows.length > 1 && full.rows[0][1] === full.rows[1][1]) return { err: 'the top is shared' };
    return { v: String(res.rows[0][0]) };
  }
  if (c.skill === 'timeline') {
    if (res.total !== 1) return { err: 'first or last returned ' + res.total + ' rows' };
    return { v: M.hhmm(w.tStated[res.rows[0]], off) };
  }
  if (c.skill === 'absence') {
    if (c.type === 'number') return { v: String(res.rows.length) };
    var live = res.rows.filter(function (r) { return r[5] === 'in service'; });
    if (live.length !== 1) return { err: live.length + ' in-service devices are quiet, not one' };
    return { v: live[0][0] };
  }
  return { err: 'unknown skill ' + c.skill };
}

// Every query string the dashboard prints, at every range.
function dashQueries(w) {
  var set = {};
  function walk(v) {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach(walk); return; }
    Object.keys(v).forEach(function (k) {
      if (/query$|Query$/.test(k) && typeof v[k] === 'string') set[v[k]] = 1;
      // U16: each panel's search is in the model's queries map, by panel.
      else if (k === 'queries') Object.keys(v[k]).forEach(function (p) { set[v[k][p]] = 1; });
      else walk(v[k]);
    });
  }
  D.RANGES.forEach(function (rg) { walk(D.model(w, { range: rg.key })); });
  return set;
}

// genTimeline skips the last eight error rows because the dashboard's
// alerts table shows that many; the two numbers move together.
eq('the dashboard shows the eight latest errors Timeline skips', D.LATEST, 8);

// Built from code points, so this file carries none of the characters it hunts.
var DASHES = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
var SKILLS = K.SKILLS.map(function (s) { return s.key; });
var perTier = {};

[0, 1, 2, 3, 4].forEach(function (sc) {
  for (var s = 0; s < 6; s++) {
    var code = codeFor(sc, 4100 + s * 977, true);
    var w = NS.world.build(code);
    var tag = w.tier.name + ' seed ' + s + ': ';
    var list = K.build(w);
    eq(tag + 'five cases', list.length, 5);
    eq(tag + 'one per skill, in order', list.map(function (c) { return c.skill; }).join(','), SKILLS.join(','));
    var dq = dashQueries(w);
    list.forEach(function (c) {
      var t = tag + c.n + ' ' + c.label + ': ';
      ok(t + 'has an answer', c.answer !== undefined && c.answer !== '' && c.answer !== null);
      ok(t + 'has a par of at least one query', c.par >= 1);
      ok(t + 'the reference query parses', !Q.parse(c.query).error, c.query);
      var e = engineAnswer(w, c);
      ok(t + 'the engine finds an answer', !e.err, e.err + ' | ' + c.query);
      if (!e.err) eq(t + 'the engine agrees with the answer', e.v, c.answer);
      ok(t + 'the dashboard does not print this query', !dq[c.query], c.query);
      ok(t + 'the checker takes the answer as given', K.check(c, c.answer).ok === true);
      var text = c.ask.map(function (p) { return p.t || p.code || p.line || ''; }).join('');
      ok(t + 'no dashes in the question', !DASHES.test(text));
      ok(t + 'no "1 minutes" grammar', !/\b1 minutes\b/.test(text), text);
      if (c.type === 'number') ok(t + 'a count is a whole number', /^\d+$/.test(c.answer), c.answer);
      if (c.type === 'time') ok(t + 'a time is hh:mm', /^\d\d:\d\d$/.test(c.answer), c.answer);
    });
    if (s === 0) {
      perTier[w.tier.name] = list.map(function (c) { return c.label + '=' + c.answer; }).join(', ');
      // The same code builds the same cases, and Cases off builds the same world.
      eq(tag + 'the same code builds the same cases', JSON.stringify(K.build(NS.world.build(code))), JSON.stringify(list));
      var off = NS.world.build(codeFor(sc, 4100, false));
      eq(tag + 'turning Cases on leaves the world byte-identical', M.fingerprint(off), M.fingerprint(w));
      eq(tag + 'and the cases do not depend on the mode bit', JSON.stringify(K.build(off)), JSON.stringify(list));
      ok(tag + 'the code says Cases is on', C.parseCode(code).cases === true && C.parseCode(off.code).cases === false);
    }
  }
});

// --- the answer checker --------------------------------------------------
(function () {
  var num = { type: 'number', answer: '2655' }, tm = { type: 'time', answer: '08:05' },
    host = { type: 'host', answer: 'sw-acc-tif-052' }, app = { type: 'app', answer: 'nginx' };
  ['2655', ' 2655 ', '2,655', '"2655"'].forEach(function (v) { ok('number accepts ' + JSON.stringify(v), K.check(num, v).ok === true); });
  ok('number rejects a wrong count', K.check(num, '2654').ok === false && !K.check(num, '2654').malformed);
  ok('number flags words as malformed, not a miss', K.check(num, 'lots').malformed === true);
  ['08:05', '8:05', '08:05:59'].forEach(function (v) { ok('time accepts ' + v, K.check(tm, v).ok === true); });
  ok('time rejects another minute', K.check(tm, '08:06').ok === false);
  ok('time flags a bare number as malformed', K.check(tm, '805').malformed === true);
  ['sw-acc-tif-052', 'SW-ACC-TIF-052', ' sw-acc-tif-052 '].forEach(function (v) { ok('host accepts ' + JSON.stringify(v), K.check(host, v).ok === true); });
  ok('host rejects a neighbour', K.check(host, 'sw-acc-tif-051').ok === false);
  ok('app accepts any case', K.check(app, 'NGINX').ok === true);
  ok('an empty answer is malformed, not a miss', K.check(app, '   ').malformed === true);
})();

// --- progress and marks (P2) ---------------------------------------------
(function () {
  var list = [{ par: 1 }, { par: 1 }, { par: 1 }, { par: 1 }, { par: 1 }];
  var p = K.fresh(list);
  eq('a fresh set starts on case 1', K.current(p), 0);
  eq('nothing to mark before an answer', K.mark(list[0], p[0]), null);
  p[0] = { st: 'solved', q: 1, miss: 0 };
  eq('one query at par 1 is on par', K.mark(list[0], p[0]).label, 'On par');
  p[1] = { st: 'solved', q: 0, miss: 0 };
  eq('answering without a query is on par too', K.mark(list[1], p[1]).label, 'On par');
  p[2] = { st: 'solved', q: 4, miss: 1 };
  eq('three over, with a miss', K.mark(list[2], p[2]).label, '+3 over par, 1 miss');
  p[3] = { st: 'revealed', q: 2, miss: 3 };
  eq('a revealed case says so and loses par', K.mark(list[3], p[3]).label + '/' + K.mark(list[3], p[3]).par, 'Revealed/false');
  eq('the current case is the first still open', K.current(p), 4);
  p[4] = { st: 'solved', q: 1, miss: 2 };
  eq('two misses read as plural', K.mark(list[4], p[4]).label, 'On par, 2 misses');
  eq('all done', K.current(p), -1);
  var sm = K.summary(list, p);
  eq('solved counted', sm.solved, 4);
  eq('revealed counted', sm.revealed, 1);
  eq('on par counted among the solved', sm.onPar, 3);
  eq('misses counted', sm.misses, 6);
  ok('not a clean run', sm.clean === false);
  var clean = K.summary(list, list.map(function () { return { st: 'solved', q: 1, miss: 0 }; }));
  ok('five on par with no misses is a clean run', clean.clean === true);
})();

// --- the ladder (P3) -------------------------------------------------------
(function () {
  [0, 1, 2, 3, 4].forEach(function (sc) {
    var code = codeFor(sc, 5200 + sc, true), w = NS.world.build(code), cur = w.parsed;
    var tag = 'ladder from ' + w.tier.name + ': ';
    var n1 = K.nextCode(w), n2 = K.nextCode(NS.world.build(code));
    eq(tag + 'the same code always leads to the same next code', n1.code, n2.code);
    var p = C.parseCode(n1.code);
    ok(tag + 'the next code parses', !!p, n1.code);
    eq(tag + 'it is one tier up, or the top', p.scaleIdx, Math.min(sc + 1, M.TIERS.length - 1));
    eq(tag + 'and says which', n1.tier, M.TIERS[p.scaleIdx].name);
    eq(tag + 'the top is flagged only at the top', n1.top, sc === M.TIERS.length - 1);
    ok(tag + 'Cases is on', p.cases === true);
    ok(tag + 'every other setting is kept', p.familyIdx === cur.familyIdx && p.faultCountIdx === cur.faultCountIdx
      && p.transportIdx === cur.transportIdx && p.hints === cur.hints && p.assign === cur.assign);
    ok(tag + 'it is a different environment', n1.code !== code);
    eq(tag + 'Cases off on this code leads to the same next code',
      K.nextCode(NS.world.build(codeFor(sc, 5200 + sc, false))).code, n1.code);
    ok(tag + 'the next environment builds, with five cases', K.build(NS.world.build(n1.code)).length === 5);
  });

  // Only solved cases count (user, 2026-10-09).
  var w = NS.world.build(codeFor(1, 5300, true)), list = K.build(w), next = K.nextCode(w);
  function card(prog) {
    var box = document.createElement('div');
    box.appendChild(K.render(list, prog, { next: next }));
    return box;
  }
  var allSolved = list.map(function () { return { st: 'solved', q: 3, miss: 2 }; });
  var c1 = card(allSolved);
  var btn = c1.querySelector('[data-case-next]');
  ok('five solved, misses and all, earn the ladder', !!btn && btn.getAttribute('data-case-next') === next.code);
  ok('and the card names the next tier', c1.textContent.indexOf(next.tier + ' tier') >= 0, c1.textContent.slice(-200));
  var oneRevealed = allSolved.slice();
  oneRevealed[2] = { st: 'revealed', q: 0, miss: 3 };
  var c2 = card(oneRevealed);
  ok('a revealed case earns nothing', !c2.querySelector('[data-case-next]'));
  ok('and the card says why', /Only solved cases count, and 1 was revealed/.test(c2.textContent), c2.textContent.slice(-240));
  var two = oneRevealed.slice();
  two[0] = { st: 'revealed', q: 0, miss: 0 };
  ok('plural when more were revealed', /2 were revealed/.test(card(two).textContent));
  var open = list.map(function () { return { st: 'open', q: 0, miss: 0 }; });
  ok('no ladder before the cases are done', !card(open).querySelector('.fh-case-ladder'));
})();

// --- badges (P4) ------------------------------------------------------------
(function () {
  var w = NS.world.build(codeFor(2, 5400, true)), list = K.build(w);
  function prog(fill) {
    var p = list.map(function () { return { st: 'solved', q: 1, miss: 0, qs: [] }; });
    if (fill) fill(p);
    return p;
  }
  function got(p) {
    var out = {};
    K.badges(w, list, p).forEach(function (b) { if (b.earned) out[b.key] = b.why; });
    return out;
  }
  eq('four badges are defined', K.BADGES.length, 4);

  // Pivot: a host from one result filtered on in the next query.
  var a = 'severity<=notice | count by host | sort desc | head 3';
  var res = Q.run(w, Q.parse(a), { now: w.tEnd });
  var top = res.rows[0][0];
  var shown = {};
  res.rows.forEach(function (r) { shown[r[0]] = 1; });
  var absent = w.devices.map(function (d) { return d.host; }).filter(function (h) { return !shown[h]; })[0];
  function pivotWith(qs) { return got(prog(function (p) { p[1].qs = qs; p[1].q = qs.length; })).pivot; }
  ok('a host taken from a result and filtered on next is a pivot', !!pivotWith([a, 'host=' + top]));
  ok('and the badge says what was pivoted on', (pivotWith([a, 'host=' + top]) || '').indexOf(top) >= 0);
  ok('a host the result did not show is no pivot', !pivotWith([a, 'host=' + absent]));
  ok('a host the first query already named is no pivot', !pivotWith(['host=' + top + ' severity<=notice', 'host=' + top]));
  ok('one query alone is no pivot', !pivotWith(['host=' + top]));
  (function () {
    // A host the case's own question names was read off the question, not a result.
    var tl = list.filter(function (c) { return c.skill === 'timeline'; })[0];
    var named = tl.query.match(/host=(\S+)/);
    if (!named) return;
    var ti = list.indexOf(tl);
    var p = prog(function (pp) { pp[ti].qs = ['severity<=debug | count by host', 'host=' + named[1]]; });
    ok('a host the question already named is no pivot', !got(p).pivot);
  })();

  // Absence: a SOLVED case, with the student's own gap or silence.
  ok('a case solved with silence earns Absence Is Evidence',
    !!got(prog(function (p) { p[4].qs = ['| silence 45m']; })).absence);
  ok('gap counts too', !!got(prog(function (p) { p[0].qs = ['| gap']; })).absence);
  ok('a revealed case does not', !got(prog(function (p) { p[4] = { st: 'revealed', q: 1, miss: 0, qs: ['| silence 45m'] }; })).absence);
  ok('silence mentioned in text is not the stage', !got(prog(function (p) { p[4].qs = ['"silence"']; })).absence);

  // Prefix: a src filter on a prefix.
  ok('a src prefix earns Prefix Thinking', !!got(prog(function (p) { p[1].qs = ['src=10.146.0.0/19 severity<=err']; })).prefix);
  ok('a single address does not', !got(prog(function (p) { p[1].qs = ['src=10.146.0.10']; })).prefix);
  ok('a slash in bare text does not', !got(prog(function (p) { p[1].qs = ['"10.146.0.0/19"']; })).prefix);

  // Clean Run.
  ok('five on par with no misses is a Clean Run', !!got(prog()).clean);
  ok('one over par is not', !got(prog(function (p) { p[2].q = 3; })).clean);
  ok('one miss is not', !got(prog(function (p) { p[2].miss = 1; })).clean);

  // Shown on the completion card only.
  function cardOf(p) {
    var box = document.createElement('div');
    box.appendChild(K.render(list, p, { next: K.nextCode(w), badges: K.badges(w, list, p) }));
    return box;
  }
  var full = prog(function (p) { p[1].qs = [a, 'host=' + top]; p[1].q = 2; });
  var c1 = cardOf(full);
  ok('earned badges are on the card', c1.querySelectorAll('.fh-case-badge.is-earned').length >= 1);
  ok('and the rest say how to earn them', /Not this time/.test(c1.textContent));
  var mid = full.slice();
  mid[4] = { st: 'open', q: 0, miss: 0, qs: [] };
  var box = document.createElement('div');
  box.appendChild(K.render(list, mid, {}));
  ok('no badges while a case is open', !box.querySelector('.fh-case-badges'));
  var none = cardOf(list.map(function () { return { st: 'revealed', q: 0, miss: 3, qs: [] }; }));
  ok('with nothing earned the card says so', /No badges this time/.test(none.textContent) && /How to earn them/.test(none.textContent));
})();

// --- the hand-in report (P6) -------------------------------------------------
(function () {
  var w = NS.world.build(codeFor(2, 5400, true)), list = K.build(w);
  var a = 'severity<=notice | count by host | sort desc | head 3';
  var top = Q.run(w, Q.parse(a), { now: w.tEnd }).rows[0][0];
  var prog = list.map(function (c) { return { st: 'solved', q: 1, miss: 0, qs: [c.query] }; });
  prog[1] = { st: 'solved', q: 3, miss: 1, qs: [a, 'host=' + top, list[1].query] };
  prog[3] = { st: 'revealed', q: 0, miss: 3, qs: [] };
  var o = { next: K.nextCode(w), badges: K.badges(w, list, prog), when: new Date(2026, 9, 9, 14, 5) };
  var L = K.report(w, list, prog, o), text = (L || []).join('\n');
  function has(name, s) { ok(name, text.indexOf(s) >= 0, s); }

  ok('a finished set makes a report', !!L && L.length > 20);
  has('it names the environment', 'Environment : ' + w.code);
  has('and the company', 'Company     : ' + w.org.name + ', ' + w.tier.name + ' tier, ');
  has('and when it was made', '9 October 2026, 14:05');
  has('the marks side by side: solved', 'Solved      : 4 of 5');
  has('misses', 'Misses      : 4');
  has('revealed', 'Revealed    : 1');
  has('a revealed case earns no next tier, and it says why', 'Next tier   : not earned, because 1 case was revealed');
  list.forEach(function (c, i) {
    has('case ' + c.n + ' with its mark', 'Case ' + c.n + ', ' + c.label + ': ' + K.mark(c, prog[i]).label);
    has('case ' + c.n + ' with the query that finds it', 'One query that finds it: ' + c.query);
    c.ask.forEach(function (part) { if (part.line) has('case ' + c.n + ' quotes its log line', '             ' + part.line); });
  });
  has('every query that counted, numbered', '    1. ' + a + '\n    2. host=' + top + '\n    3. ' + list[1].query);
  has('par beside the count', '  Queries  : 3, par ' + list[1].par);
  has('a revealed answer says so', '  Answer   : ' + list[3].answer + ' (revealed)');
  has('an earned badge with its reason', '  Pivot: You took ' + String(top).toLowerCase());
  has('the badges in the header', 'Badges      : Pivot');
  ok('and the rest under Not this time', /Not this time\n(  .*\n)*  Clean Run: Solve all five/.test(text), text.slice(-700));
  has('how to check it', 'To check this report, open ' + w.code);
  ok('no dashes', !DASHES.test(text));
  ok('and no line runs on past the box', L.every(function (x) { return x.indexOf('\n') < 0; }));

  var mid = prog.slice();
  mid[4] = { st: 'open', q: 0, miss: 0, qs: [] };
  eq('no report while a case is open', K.report(w, list, mid, o), null);

  var clean = list.map(function (c) { return { st: 'solved', q: 1, miss: 0, qs: [c.query] }; });
  var t2 = K.report(w, list, clean, { next: K.nextCode(w), badges: K.badges(w, list, clean) }).join('\n');
  ok('five solved hand over the next code', t2.indexOf('Next tier   : ' + K.nextCode(w).code + ' (Enterprise tier)') >= 0,
    t2.split('\n').slice(0, 14).join(' | '));
  ok('and a clean run says so', /Badges      : .*Clean Run/.test(t2));
  ok('with no time given, no Made line', t2.indexOf('Made ') < 0);

  var old = clean.map(function (p) { return { st: p.st, q: p.q, miss: p.miss, qs: p.qs }; });
  old[0] = { st: 'solved', q: 2, miss: 0, qs: [] };
  ok('queries counted before their text was kept are owned up to',
    K.report(w, list, old, {}).join('\n').indexOf('(2 more queries not recorded)') >= 0);
  ok('with no badges given, no badge lines', K.report(w, list, old, {}).join('\n').indexOf('Badges') < 0);
})();

// --- the completion code (P7) ------------------------------------------------
(function () {
  var w = NS.world.build(codeFor(1, 777, true)), list = K.build(w);
  function b36(n, wd) { return ('000' + n.toString(36).toUpperCase()).slice(-wd); }
  function solvedAll() { return list.map(function (c) { return { st: 'solved', q: 1, miss: 0, qs: [c.query] }; }); }
  var prog = solvedAll();
  prog[1] = { st: 'solved', q: 3, miss: 2, qs: [] };
  prog[3] = { st: 'revealed', q: 0, miss: 3, qs: [] };
  var bl = K.badges(w, list, prog), cc = K.completionCode(w, list, prog, bl);
  ok('a finished set has a completion code', /^FHC-[0-9A-Z]{22}$/.test(cc), cc);
  eq('carrying the environment', cc.slice(4, 13), w.code.slice(4));
  var r = K.readCompletion(cc), sm = K.summary(list, prog);
  ok('it reads back', !!r && !r.error, JSON.stringify(r));
  eq('the environment', r.env, w.code);
  eq('the tier', r.tier, w.tier.name);
  ok('the marks agree with the card', r.solved === sm.solved && r.onPar === sm.onPar && r.misses === sm.misses
    && r.revealed === sm.revealed, JSON.stringify([r.solved, r.onPar, r.misses, r.revealed, sm]));
  eq('each case', JSON.stringify(r.cases.map(function (c) { return [c.solved, c.miss, c.q]; })),
    JSON.stringify(prog.map(function (p) { return [p.st === 'solved', p.miss, p.q]; })));
  eq('the badges', r.badges.join(), bl.filter(function (b) { return b.earned; }).map(function (b) { return b.key; }).join());
  eq('read from inside a line, in lower case', (K.readCompletion('Jordan: ' + cc.toLowerCase() + ' thanks') || {}).code, cc);
  eq('no code, no reading', K.readCompletion('Jordan Lee, no code'), null);

  var A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', body = cc.slice(4), slip = 0, n = 0, i, j;
  for (i = 0; i < body.length; i++) {
    for (j = 0; j < 36; j++) {
      if (A.charAt(j) === body.charAt(i)) continue;
      n++;
      var rr = K.readCompletion('FHC-' + body.slice(0, i) + A.charAt(j) + body.slice(i + 1));
      if (!rr || !rr.error) slip++;
    }
  }
  eq('every one of the ' + n + ' single character changes is refused', slip, 0);
  var swaps = 0;
  for (i = 0; i + 1 < body.length; i++) {
    if (body.charAt(i) === body.charAt(i + 1)) continue;
    var rs = K.readCompletion('FHC-' + body.slice(0, i) + body.charAt(i + 1) + body.charAt(i) + body.slice(i + 2));
    if (!rs || !rs.error) swaps++;
  }
  eq('every swap of two neighbours is refused', swaps, 0);

  // A body with a correct check, found by trying every check: what is left
  // to refuse it is the marks or the environment.
  function minted(b20) {
    for (var k = 0; k < 1296; k++) {
      var t = K.readCompletion('FHC-' + b20 + b36(k, 2));
      if (t && t.error !== 'check') return t;
    }
    return null;
  }
  var envB = cc.slice(4, 13), goodCases = cc.slice(13, 23), mask = cc.charAt(23);
  eq('a well formed body reads', (minted(envB + goodCases + mask) || {}).code, cc);
  eq('on par but not solved is refused', (minted(envB + b36(2, 2) + goodCases.slice(2) + mask) || {}).error, 'marks');
  eq('solved after three misses is refused', (minted(envB + b36(1 + 4 * 3 + 16, 2) + goodCases.slice(2) + mask) || {}).error, 'marks');
  eq('Clean Run with a miss is refused', (minted(envB + goodCases + b36(parseInt(mask, 36) | 8, 1)) || {}).error, 'marks');
  var noCases = C.mintCode({ scaleIdx: 1, familyIdx: 0, faultCountIdx: 0, transportIdx: 1, cases: false }, 777).slice(4);
  eq('an environment without Cases is refused', (minted(noCases + goodCases + mask) || {}).error, 'environment');

  var clean = solvedAll(), cb = K.badges(w, list, clean), ccl = K.readCompletion(K.completionCode(w, list, clean, cb));
  ok('a clean run carries Clean Run', ccl.badges.indexOf('clean') >= 0 && ccl.onPar === 5, JSON.stringify(ccl));
  eq('and a clean set without it is refused as edited',
    (minted(K.completionCode(w, list, clean, cb).slice(4, 23) + b36(parseInt(K.completionCode(w, list, clean, cb).charAt(23), 36) & 7, 1)) || {}).error,
    'marks');
  var many = solvedAll();
  many[0] = { st: 'solved', q: 250, miss: 0, qs: [] };
  var rm = K.readCompletion(K.completionCode(w, list, many, K.badges(w, list, many)));
  ok('queries stop counting at the cap, and say so', rm.cases[0].q === K.Q_CAP && rm.capped, JSON.stringify(rm.cases[0]));

  var mid = prog.slice();
  mid[4] = { st: 'open', q: 0, miss: 0, qs: [] };
  eq('no code while a case is open', K.completionCode(w, list, mid, bl), null);
  var rep = K.report(w, list, prog, { badges: bl }).join('\n');
  ok('the report carries it on its Completion line', rep.indexOf('Completion  : ' + cc) >= 0, rep.slice(0, 200));
  ok('and says what the line is for', rep.indexOf('The Completion line is what a faculty board reads') >= 0);
  ok('without the badges there is no Completion line', K.report(w, list, prog, {}).join('\n').indexOf('Completion') < 0);
})();

Object.keys(perTier).forEach(function (k) { out.notes.push(k + ': ' + perTier[k]); });
out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
