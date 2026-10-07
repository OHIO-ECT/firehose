// U13: the company briefing. It must describe the estate exactly as the
// inventory has it, at every tier, and it must never read anything a student
// cannot see: faults, herrings, the context registers and the collector's
// projection all throw here if the briefing touches them.
//
// Run: /c/Python314/python jsrun.py t_company.js
var NS = window.Firehose, M = NS.model, C = NS.codes, CO = NS.company;
var out = { fails: [], notes: [] };
function ok(n, c, x) { if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }

// A view of the world whose hidden parts throw when read.
function guarded(w) {
  var g = Object.create(w);
  ['faults', 'herrings', 'context', 'collector', 'truth'].forEach(function (k) {
    Object.defineProperty(g, k, { get: function () { throw new Error('the briefing read w.' + k); } });
  });
  return g;
}

[0, 1, 2, 3, 4].forEach(function (s) {
  var w = NS.world.build(C.mintCode({ scaleIdx: s, familyIdx: 0, faultCountIdx: 0, transportIdx: 1 }, 6100 + s));
  var tag = w.tier.name + ': ', d, dom, err = null;
  try { d = CO.describe(guarded(w)); dom = CO.render(guarded(w)); } catch (e) { err = String(e); }
  ok(tag + 'reads only what a student can see', !err, err);
  if (err) return;

  eq(tag + 'every device is on a site', d.sites.reduce(function (a, x) { return a + x.n; }, 0), w.devices.length);
  d.sites.forEach(function (st) {
    var g = st.groups;
    eq(tag + st.name + ' groups cover its devices', g.network + g.wireless + g.servers + (st.relay ? 1 : 0), st.n);
    eq(tag + st.name + ' every device has a path', st.viaRelay + st.direct + (st.relay ? 1 : 0), st.n);
    var mine = w.devices.filter(function (x) { return x.site === st.name; });
    if (st.relay) {
      var rd = mine.filter(function (x) { return x.relay; })[0];
      eq(tag + st.name + ' relay forwards to the collector', rd.forwardTo, w.collectorIp);
      eq(tag + st.name + ' via-relay count matches the inventory', st.viaRelay,
        mine.filter(function (x) { return x.forwardVia === st.relay.host; }).length);
    } else {
      eq(tag + st.name + ' without a relay sends direct', st.direct,
        mine.filter(function (x) { return x.forwardTo === w.collectorIp; }).length);
    }
    eq(tag + st.name + ' prefix holds every device', mine.every(function (x) {
      var c = M.parseCidr(st.prefix), v = M.parseIp4(x.addr) >>> 0;
      return v >= c.lo && v <= c.hi;
    }), true);
  });
  eq(tag + 'roles cover every device', d.roles.reduce(function (a, r) { return a + r.n; }, 0), w.devices.length);
  eq(tag + 'transports cover every device', d.transports.reduce(function (a, r) { return a + r.n; }, 0), w.devices.length);
  eq(tag + 'formats cover every device', d.formats.reduce(function (a, r) { return a + r.n; }, 0), w.devices.length);
  eq(tag + 'sequenced count matches', d.sequenced, w.devices.filter(function (x) { return x.seq; }).length);
  d.roles.forEach(function (r) { ok(tag + 'role ' + r.key + ' says what it logs', r.info.length > 20); });

  // The rendered briefing.
  eq(tag + 'two maps', dom.querySelectorAll('svg.fh-co-svg').length, 2);
  ok(tag + 'tables for transports, plan, devices, formats, accounts', dom.querySelectorAll('table.fh-co-table').length >= 4);
  var text = dom.textContent;
  w.sites.forEach(function (st) { ok(tag + 'names site ' + st.name, text.indexOf(st.name) >= 0); });
  ok(tag + 'names the collector address', text.indexOf(M.ip4(w.collectorIp)) >= 0);
  var mg = M.parseCidr(d.mgmt), cip = w.collectorIp >>> 0;
  ok(tag + 'the management network holds the collector and is named', cip >= mg.lo && cip <= mg.hi && text.indexOf(d.mgmt) >= 0);
  ok(tag + 'no site prefix holds the collector', d.sites.every(function (st) {
    var c = M.parseCidr(st.prefix); return cip < c.lo || cip > c.hi;
  }));
  [/undefined/, /NaN/, /\b1 devices\b/, /\b1 servers\b/, /\b1 sites\b/, /\b0 devices send\b/, /\b1 people\b/]
    .forEach(function (re) { ok(tag + 'no "' + re.source + '" in the text', !re.test(text), (text.match(re) || [])[0]); });
  var labels = Array.prototype.map.call(dom.querySelectorAll('text'), function (t) { return t.textContent; }).join(' | ');
  ok(tag + 'no empty map labels', !/\|\s*\|/.test(labels));
  out.notes.push(tag + d.sites.length + ' sites, ' + d.sites.filter(function (x) { return x.relay; }).length + ' relays, '
    + d.roles.length + ' roles');
});

out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
