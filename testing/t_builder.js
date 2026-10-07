// U7: the filter builder and the device filter grammar. Drives the pure half
// of src/builder.js against real worlds: what it writes must parse, must mean
// what the panel says it means, and the counts it shows a student must be the
// counts the query bar would return. The panel itself is checked by shot.py.
//
// Run: /c/Python314/python jsrun.py t_builder.js
var NS = window.Firehose, M = NS.model, C = NS.codes, Q = NS.query, EI = NS.eventIndex, B = NS.builder;
var out = { fails: [], notes: [] };
function ok(n, c, x) { if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }

var code = C.mintCode({ scaleIdx: 2, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 20260815);
var w = NS.world.build(code);
out.notes.push('campus ' + code + ': ' + w.n + ' events, ' + w.devices.length + ' devices');

function total(s) {
  var a = Q.parse(s);
  if (a.error) return 'PARSE:' + a.msg;
  var r = Q.run(w, a);
  return r.error ? ('RUN:' + r.msg) : r.total;
}

// --- termFor and quoting ----------------------------------------------------
eq("a plain value goes in bare", B.termFor("host", "=", "web01"), "host=web01");
eq('a value with a space is quoted', B.termFor('site', '=', 'Bowling Green'), 'site="Bowling Green"');
eq('plain text is written as bare text', B.termFor('line', '~', 'timeout'), 'timeout');
eq('negated plain text is written with not', B.termFor('line', '!~', 'timeout'), 'not timeout');
eq('a keyword as plain text is quoted', B.termFor('line', '~', 'or'), '"or"');
eq('a stage word as plain text is quoted', B.termFor('line', '~', 'count'), '"count"');
eq('a window word as plain text is quoted', B.termFor('line', '~', 'last'), '"last"');
eq('a regex goes in as written', B.termFor('msg', '~', '/BGP-5/i'), 'msg~/BGP-5/i');
eq('a CIDR stays bare, so it is still a prefix', B.termFor('src', '=', '10.14.0.0/19'), 'src=10.14.0.0/19');
eq('a leading slash that is not a regex is quoted', B.termFor('msg', '~', '/var/log'), 'msg~"/var/log"');
eq('severity is field, operator, value', B.termFor('severity', '<=', 'err'), 'severity<=err');
eq('a negative sequence number stays bare', B.termFor('seq', '=', '-1'), 'seq=-1');

// Round trip: whatever the student picks, the parser reads back exactly that
// value. A builder that wrote something the parser reads differently would be
// teaching the wrong syntax.
['a b', 'x|y', 'p(q)', 'a,b', 'k=v', 'n<3', 'tilde~', 'bang!', "it's", 'back\\slash',
  'say "hi"', '/var/log', '-', 'or', 'by', 'link down', 'sshd[42]'].forEach(function (v) {
  ['msg', 'line', 'app'].forEach(function (f) {
    var op = f === 'app' ? '=' : '~';
    var t = B.termFor(f, op, v), a = Q.parse(t);
    ok('termFor(' + f + ', ' + JSON.stringify(v) + ') parses', !a.error, t + ' :: ' + (a.msg || ''));
    if (a.error) return;
    var node = a.stages[0].where;
    ok('termFor(' + f + ', ' + JSON.stringify(v) + ') reads back as one term', node && node.k === 'cmp', t);
    if (node && node.k === 'cmp') eq('termFor(' + f + ', ' + JSON.stringify(v) + ') round trips', node.val.raw, v);
  });
});

// Parsing alone does not catch these: the parser only tokenizes a regex and
// an address, and the engine checks both at run time. The panel checks them
// first so Add is never offered for a term that would fail.
ok('a regex that will not compile is caught', /did not compile/.test(B.valueProblem('msg', '/unclosed[/') || ''));
eq('a regex that compiles is fine', B.valueProblem('msg', '/BGP-5/i'), null);
ok('a malformed address is caught', /not an address/.test(B.valueProblem('src', '10.1.2') || ''));
ok('a malformed prefix is caught', /not a valid prefix/.test(B.valueProblem('src', '10.1.2.0/40') || ''));
eq('a good prefix is fine', B.valueProblem('src', '10.14.0.0/19'), null);
eq('a good address is fine', B.valueProblem('src', '10.14.3.21'), null);
(function () {
  // Whatever valueProblem lets through, the engine runs; whatever it stops,
  // the engine would have refused.
  ['10.146.0.10', '10.146.0.0/19', '10.1.2', '10.1.2.0/40', 'nope'].forEach(function (v) {
    var a = Q.parse('src=' + v), r = a.error ? a : Q.run(w, a);
    eq('valueProblem agrees with the engine on src=' + v, !!B.valueProblem('src', v), !!r.error);
  });
  ['/ok/', '/a(b/', '/[z-a]/', '/x/i'].forEach(function (v) {
    var a = Q.parse('msg~' + v), r = a.error ? a : Q.run(w, a);
    eq('valueProblem agrees with the engine on msg~' + v, !!B.valueProblem('msg', v), !!r.error);
  });
})();

// --- insertTerm ---------------------------------------------------------------
eq('into an empty box', B.insertTerm('', 't=1', 'and'), 't=1');
eq('and is a space', B.insertTerm('a', 't=1', 'and'), 'a t=1');
eq('or is written out', B.insertTerm('a', 't=1', 'or'), 'a or t=1');
eq('ahead of the first pipe', B.insertTerm('a | count by host', 't=1', 'and'), 'a t=1 | count by host');
eq('ahead of a pipe with no filter yet', B.insertTerm('| gap', 't=1', 'and'), 't=1 | gap');
eq('a pipe inside quotes is not a pipe', B.insertTerm('msg~"x|y" | head 5', 't=1', 'and'), 'msg~"x|y" t=1 | head 5');
eq('a pipe inside a regex is not a pipe', B.insertTerm('/a|b/ | head 5', 't=1', 'and'), '/a|b/ t=1 | head 5');
eq('a box that does not tokenize gets the term appended', B.insertTerm('"unclosed', 't=1', 'and'), '"unclosed t=1');
eq('trailing spaces do not double up', B.insertTerm('a   ', 't=1', 'and'), 'a t=1');

// --- setClause ----------------------------------------------------------------
eq('a window replaces the window already there',
  B.setClause('severity<=err last 30m | count by host', 'since 14:00', 'window'),
  'severity<=err since 14:00 | count by host');
eq('between is removed whole', B.setClause('between 13:45 14:15 timeout', 'last 1h', 'window'), 'timeout last 1h');
eq('spaces inside a quoted value survive', B.setClause('msg~"a  b" last 5m', 'last 1h', 'window'), 'msg~"a  b" last 1h');
eq('a clock replaces the clock already there', B.setClause('x by arrival', 'by stated', 'clock'), 'x by stated');
eq('the last stage is not a window', B.setClause('x | last by host', 'last 30m', 'window'), 'x last 30m | last by host');
eq('a clock leaves the window alone', B.setClause('x last 30m', 'by arrival', 'clock'), 'x last 30m by arrival');
eq('a window into an empty box', B.setClause('', 'last 30m', 'window'), 'last 30m');
(function () {
  var a = Q.parse(B.setClause('severity<=err since 09:00 by arrival | count by host', 'between 10:00 11:00', 'window'));
  ok('a replaced window parses', !a.error, a.msg);
  if (!a.error) {
    eq('and the window that runs is the new one', a.stages[0].window && a.stages[0].window.kind, 'between');
    eq('and the clock survived', a.stages[0].clock, 'arrival');
  }
})();

// --- the values offered match what the query bar returns ---------------------
(function () {
  var sev = B.queryValues(w, 'severity');
  eq('all eight severities are offered', sev.list.length, 8);
  eq('err is the default severity', sev.def, 'err');
  M.SEVERITIES.forEach(function (s) {
    eq('severity=' + s.key + ' returns the count shown', total('severity=' + s.key), EI.countOf(w, 'severity', s.num));
  });
  var fac = B.queryValues(w, 'facility').list;
  ok('only facilities present are offered', fac.length > 0 && fac.length < M.FACILITIES.length, fac.length);
  fac.forEach(function (o) {
    var c = EI.countOf(w, 'facility', M.facByKey(o.value).num);
    ok('facility ' + o.value + ' is present', c > 0);
    eq('facility=' + o.value + ' returns the count shown', total('facility=' + o.value), c);
    ok('facility ' + o.value + ' label carries its count', o.label.indexOf('(' + c.toLocaleString() + ')') >= 0, o.label);
  });
  var apps = B.queryValues(w, 'app').list;
  var present = 0;
  for (var a = 1; a < w.dict.app.list.length; a++) if (EI.countOf(w, 'app', a)) present++;
  eq('every app with messages is offered, and no other', apps.length, present);
  ok('apps sort without regard to case', apps.every(function (o, i) {
    return !i || apps[i - 1].value.toLowerCase() <= o.value.toLowerCase();
  }), apps.map(function (o) { return o.value; }).join(','));
  apps.forEach(function (o) {
    var c = EI.countOf(w, 'app', w.dict.app.idOf(o.value));
    ok('app ' + o.value + ' has messages', c > 0);
    eq('app=' + o.value + ' returns the count shown', total('app=' + B.quoteValue(o.value)), c);
  });
  ['role', 'site', 'fmt'].forEach(function (k) {
    var list = B.queryValues(w, k).list;
    ok(k + ' values are offered', list.length > 0);
    list.forEach(function (o) {
      var t = total(k + '=' + B.quoteValue(o.value));
      ok(k + '=' + o.value + ' runs', typeof t === 'number', t);
      ok(k + ' count is labelled as devices', / devices\)$/.test(o.label), o.label);
    });
  });
  var host = w.devices[3].host;
  var built = B.insertTerm(B.insertTerm('', B.termFor('severity', '<=', 'warning'), 'and'),
    B.termFor('host', '=', host), 'and');
  eq('a built query returns what the typed one does', total(built), total('severity<=warning host=' + host));
})();

// --- the device grammar ---------------------------------------------------------
// The box before it had fields: one substring over host, role, site, address.
function oldFilter(wd, s) {
  var f = s.toLowerCase();
  return f ? wd.devices.filter(function (d) {
    return d.host.toLowerCase().indexOf(f) >= 0 || d.role.indexOf(f) >= 0
      || d.site.toLowerCase().indexOf(f) >= 0 || d.addr.indexOf(f) >= 0;
  }) : wd.devices;
}
function hosts(list) { return list.map(function (d) { return d.host; }).join(','); }
function devs(wd, s) { return B.matchDevices(wd, s).list; }

var ent = NS.world.build(C.mintCode({ scaleIdx: 3, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 20261006));
out.notes.push('enterprise: ' + ent.devices.length + ' devices, sites ' + ent.sites.map(function (s) { return s.name; }).join(', '));

['', 'sw', 'web', 'core', 'ath', '10.', ent.sites[0].name.toLowerCase().split(' ')[0], ent.devices[5].host, 'zzz']
  .forEach(function (p) {
    eq('a bare word filters as it always did: ' + JSON.stringify(p), hosts(devs(ent, p)), hosts(oldFilter(ent, p)));
  });

function where(wd, fn) { return wd.devices.filter(fn); }
eq('role=web', hosts(devs(ent, 'role=web')), hosts(where(ent, function (d) { return d.role === 'web'; })));
eq('role by its label', hosts(devs(ent, 'role="Web server"')), hosts(devs(ent, 'role=web')));
eq('role!=ap is the complement', devs(ent, 'role!=ap').length + devs(ent, 'role=ap').length, ent.devices.length);
ent.sites.forEach(function (s) {
  var mine = hosts(where(ent, function (d) { return d.siteIdx === s.idx; }));
  eq('site by name: ' + s.name, hosts(devs(ent, 'site=' + B.deviceQuote(s.name))), mine);
  eq('site by tag: ' + s.tag, hosts(devs(ent, 'site=' + s.tag)), mine);
});
eq('vendor is case-insensitive', hosts(devs(ent, 'vendor=cisco')),
  hosts(where(ent, function (d) { return d.vendor === 'Cisco'; })));
eq('transport by key and by label agree', hosts(devs(ent, 'transport=udp514')), hosts(devs(ent, 'transport="UDP 514"')));
eq('fmt=cisco', hosts(devs(ent, 'fmt=cisco')), hosts(where(ent, function (d) { return d.fmt === M.FMT.cisco; })));
eq('terms AND together', hosts(devs(ent, 'host~sw-core role=core')),
  hosts(where(ent, function (d) { return d.role === 'core' && d.host.indexOf('sw-core') >= 0; })));
(function () {
  var quiet = devs(ent, 'status!="in service"');
  ok('a benign quiet device is findable by status', quiet.length >= 1, quiet.length);
  ok('and every one of them is decommissioned or lab', quiet.every(function (d) { return d.status !== 'in service'; }));
})();

(function () {
  var r = B.matchDevices(ent, 'colour=red role=web');
  ok('an unknown field is an error', !!r.error && /no device field called colour/.test(r.error.msg), JSON.stringify(r.error));
  eq('and the rest of the filter still applies', hosts(r.list), hosts(devs(ent, 'role=web')));
  var e = B.matchDevices(ent, 'role=');
  ok('an empty value is an error', !!e.error && /needs a value/.test(e.error.msg), JSON.stringify(e.error));
  eq('and does not empty the list', e.list.length, ent.devices.length);
  eq('a clean filter has no error', B.matchDevices(ent, 'role=web').error, null);
})();

['Bowling Green', 'a=b', 'x', 'say "hi"', 'in service'].forEach(function (v) {
  var t = B.parseDeviceFilter('site=' + B.deviceQuote(v, false)).terms[0];
  eq('device value round trips: ' + JSON.stringify(v), t && t.value, v);
  var b = B.parseDeviceFilter(B.deviceQuote(v, true)).terms[0];
  eq('device bare word round trips: ' + JSON.stringify(v), b && b.bare, v.toLowerCase());
});

['site="unclosed', '=', '==', '!~', '"', "''", 'role=="x"', '   ', 'a=b=c', 'addr=10.0.0.0/99', 'addr=junk/8']
  .forEach(function (s) {
    var threw = null;
    try { B.matchDevices(ent, s); } catch (ex) { threw = String(ex); }
    ok('junk does not throw: ' + JSON.stringify(s), !threw, threw);
  });

// Every value the device dropdown offers returns exactly the count it shows.
['role', 'site', 'vendor', 'status', 'fmt', 'transport'].forEach(function (k) {
  B.deviceValues(ent, k).list.forEach(function (o) {
    var n = devs(ent, k + '=' + B.deviceQuote(o.value)).length;
    ok(k + '=' + o.value + ' returns the count shown', o.label.indexOf('(' + n.toLocaleString() + ')') >= 0,
      o.label + ' vs ' + n);
  });
});

// The address list offers each site's /19. That is only honest if every
// device at a site sits inside it, at every tier.
[0, 1, 2, 3, 4].forEach(function (s) {
  var wt = s === 3 ? ent : NS.world.build(C.mintCode({ scaleIdx: s, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 4100 + s));
  var sug = B.deviceValues(wt, 'addr').suggest;
  wt.sites.forEach(function (site, i) {
    eq(wt.tier.name + ': the first suggestions are the site prefixes', sug[i].value, M.ip4(site.netBase) + '/19');
    eq(wt.tier.name + ': ' + site.name + '/19 is exactly that site',
      hosts(devs(wt, 'addr=' + sug[i].value)), hosts(where(wt, function (d) { return d.siteIdx === site.idx; })));
  });
});

out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
