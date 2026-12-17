// A1 / G1 / G3 / G4: share codes, seed discipline, and the pass pipeline.
//
// This is the suite that proves a code fully pins its world, which is the
// promise every assignment rests on: faculty post one code and every student
// who opens it has to be looking at the same thing, this term and next term.
//
// Run: /c/Python314/python jsrun.py t_world.js
var NS = window.Firehose, M = NS.model, C = NS.codes, R = NS.rng;
var out = { fails: [], notes: [], tiers: {} };
function ok(n, c, x) { if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }

function opts(sc, fam, fc, tr, hints, assign, cases) {
  return { scaleIdx: sc, familyIdx: fam, faultCountIdx: fc, transportIdx: tr,
    hints: !!hints, assign: !!assign, cases: !!cases };
}

// --- mode chars: every reachable setting round-trips ------------------------
(function () {
  var bad = 0, n = 0, seen = {};
  for (var sc = 0; sc < M.TIERS.length; sc++) {
    for (var fam = 0; fam < 3; fam++) {
      for (var fc = 0; fc < 3; fc++) {
        for (var tr = 0; tr < 3; tr++) {
          for (var hi = 0; hi < 2; hi++) {
            for (var asn = 0; asn < 2; asn++) {
              for (var cs = 0; cs < 2; cs++) {
                var o = opts(sc, fam, fc, tr, hi, asn, cs);
                var idx = C.modeIdx(o);
                var chars = C.modeChars(o);
                var back = C.parseModeChars(chars.charAt(0), chars.charAt(1));
                n++;
                if (seen[idx]) bad++;                       // two settings, one index
                seen[idx] = 1;
                if (!back) { bad++; continue; }
                if (back.scaleIdx !== sc || back.familyIdx !== fam
                  || back.faultCountIdx !== fc || back.transportIdx !== tr
                  || back.hints !== !!hi || back.assign !== !!asn || back.cases !== !!cs) bad++;
                if (chars.length !== 2) bad++;
                // P1: Cases sits on top of the old index, so with it off every
                // code means exactly what it meant before Cases existed.
                if (!cs && idx >= C.CASES_AT) bad++;
              }
            }
          }
        }
      }
    }
  }
  eq('every reachable mode setting round-trips through two base36 chars', bad, 0);
  eq('the settings space is 5 tiers by 3 by 3 by 3 by 2 by 2 by 2', n, 1080);
  eq('and every one of them has a distinct index', Object.keys(seen).length, 1080);
  eq('the highest index used is the documented maximum', C.modeIdx(opts(4, 2, 2, 2, 1, 1, 1)), C.MAX_IDX);
  eq('the highest index without Cases is where it always was', C.modeIdx(opts(4, 2, 2, 2, 1, 1, 0)), 539);
})();

// --- an out-of-range mode index is REJECTED, never clamped ------------------
(function () {
  var A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function charsFor(idx) { return A.charAt((idx / 36) | 0) + A.charAt(idx % 36); }
  eq('the last valid index parses', !!C.parseModeChars(charsFor(1079).charAt(0), charsFor(1079).charAt(1)), true);
  eq('one past it does not', C.parseModeChars(charsFor(1080).charAt(0), charsFor(1080).charAt(1)), null);
  eq('nor does the top of the two-char space', C.parseModeChars('Z', 'Z'), null);
  ok('a code carrying a reserved mode index fails to load, rather than playing at the wrong tier',
    C.parseCode('FH1-' + charsFor(1200) + 'AAAAAAA') === null);
  ok('and resolveLoadCode refuses it too',
    C.resolveLoadCode('FH1-' + charsFor(1200) + 'AAAAAAA') === null);
})();

// --- code shape ------------------------------------------------------------
(function () {
  var code = C.mintCode(opts(2, 1, 0, 1), 0x1234567);
  ok('a minted code has the documented shape', /^FH1-[0-9A-Z]{2}[0-9A-Z]{7}$/.test(code), code);
  eq('the body is nine characters', code.length - 4, 9);
  var p = C.parseCode(code);
  ok('it parses back to its settings',
    p.scaleIdx === 2 && p.familyIdx === 1 && p.faultCountIdx === 0 && p.transportIdx === 1, JSON.stringify(p));
  eq('a lowercase code is accepted', !!C.parseCode(code.toLowerCase()), true);
  eq('a code with a short body is refused', C.parseCode('FH1-AAAA'), null);
  eq('a code with a long body is refused', C.parseCode('FH1-AAAAAAAAAAAA'), null);
  eq('a code with a bad seed character is refused', C.parseCode('FH1-00AAAA-AA'), null);
  eq('an unknown prefix is refused', C.parseCode('NS1-00AAAAAAA'), null);
  eq('an assignment code can never reach the generator', C.parseCode('FHO-00'), null);
})();

// --- seedFromCode strips the mode chars ------------------------------------
(function () {
  var seedN = 0xABCDEF;
  var a = C.mintCode(opts(2, 1, 0, 0, false), seedN);
  var b = C.mintCode(opts(2, 1, 0, 2, true), seedN);
  ok('two codes differing only in the toggles carry different mode chars', a !== b, a + ' vs ' + b);
  eq('but seedFromCode reads the same seed body', C.seedFromCode(a), C.seedFromCode(b));
  eq('and that seed body is the one that was minted', C.seedFromCode(a), seedN);
  eq('the world seeds are therefore identical too',
    C.parseCode(a).worldSeed, C.parseCode(b).worldSeed);
})();

// --- the three shape values ARE mixed in, the toggles are not --------------
(function () {
  var seedN = 777777;
  function ws(o) { return C.parseCode(C.mintCode(o, seedN)).worldSeed; }
  var base = ws(opts(2, 0, 0, 1, false));
  ok('changing scale changes the world seed', ws(opts(3, 0, 0, 1, false)) !== base);
  ok('changing family changes the world seed', ws(opts(2, 1, 0, 1, false)) !== base);
  ok('changing fault count changes the world seed', ws(opts(2, 0, 1, 1, false)) !== base);
  eq('changing transport realism does not', ws(opts(2, 0, 0, 2, false)), base);
  eq('changing hints does not', ws(opts(2, 0, 0, 1, true)), base);
})();

// --- resolveLoadCode is the only entry point -------------------------------
(function () {
  var code = C.mintCode(opts(1, 0, 0, 1), 42);
  eq('a playable code passes through unchanged', C.resolveLoadCode(code), code);
  eq('a leading hash is stripped', C.resolveLoadCode('#' + code), code);
  eq('surrounding space is stripped', C.resolveLoadCode('  ' + code + '  '), code);
  eq('lowercase is normalised up', C.resolveLoadCode(code.toLowerCase()), code);
  eq('an empty string is null', C.resolveLoadCode(''), null);
  eq('junk is null', C.resolveLoadCode('hello'), null);
  eq('a sibling tool code is null', C.resolveLoadCode('NS1-00AAAAAAA'), null);

  var assign = C.encodeOptionsCode(opts(3, 2, 1, 2, true, true));
  ok('an assignment code has the documented shape', /^FHO-[0-9A-Z]{2}$/.test(assign), assign);
  var minted = C.resolveLoadCode(assign);
  ok('resolving an assignment code mints a playable one', /^FH1-/.test(minted), minted);
  var mp = C.parseCode(minted);
  ok('and the minted code carries the assignment settings',
    mp.scaleIdx === 3 && mp.familyIdx === 2 && mp.faultCountIdx === 1
    && mp.transportIdx === 2 && mp.hints === true,
    JSON.stringify(mp));
  var second = C.resolveLoadCode(assign);
  ok('re-resolving an assignment code mints a DIFFERENT world', second !== minted, minted + ' vs ' + second);
  eq('but under the same settings', C.parseCode(second).scaleIdx, 3);
})();

// --- P5: today's environment ------------------------------------------------
(function () {
  var keep = JSON.parse(JSON.stringify(C.settings));
  var d = new Date(2026, 9, 9, 13, 5);
  C.applyMode(opts(2, 0, 0, 1, false, false, true));
  var a = C.dailyCode(d);
  eq('the same date gives the same code all day', C.dailyCode(new Date(2026, 9, 9, 23, 59)), a);
  ok('the next day gives another', C.dailyCode(new Date(2026, 9, 10, 0, 1)) !== a);
  eq('it is a playable code', C.resolveLoadCode(a), a);
  var p = C.parseCode(a);
  ok('at the current settings', p.scaleIdx === 2 && p.familyIdx === 0 && p.transportIdx === 1
    && p.cases === true && p.hints === false, JSON.stringify(p));
  eq('no date means today', C.dailyCode(), C.dailyCode(new Date()));
  var seen = {}, dup = 0;
  for (var i = 0; i < 365 * 3; i++) {
    var s = C.seedFromCode(C.dailyCode(new Date(2026, 0, 1 + i)));
    if (seen[s]) dup++;
    seen[s] = 1;
  }
  eq('three years of days are three years of environments', dup, 0);
  C.applyMode(opts(2, 0, 0, 1, false, false, false));
  var b = C.dailyCode(d);
  ok('Cases off is another code', b !== a, a + ' vs ' + b);
  eq('over the same world', C.parseCode(b).worldSeed, p.worldSeed);
  C.applyMode(opts(4, 0, 0, 1, false, false, true));
  var c = C.dailyCode(d);
  eq('another tier keeps the seed of the day', C.seedFromCode(c), C.seedFromCode(a));
  ok('and is another world', C.parseCode(c).worldSeed !== p.worldSeed);
  C.applyMode(keep);
})();

// --- determinism: a code rebuilds a byte-identical world -------------------
(function () {
  var code = C.mintCode(opts(2, 0, 0, 1), 20260815);
  var a = NS.world.build(code), b = NS.world.build(code);
  eq('the same code produces the same event count', a.n, b.n);
  eq('and a byte-identical fingerprint', M.fingerprint(a), M.fingerprint(b));
  eq('and the same device list',
    a.devices.map(function (d) { return d.host; }).join(','),
    b.devices.map(function (d) { return d.host; }).join(','));
  eq('and the same day', a.dayBase, b.dayBase);
  eq('and the same org name', a.org.name, b.org.name);
  out.notes.push('determinism world ' + code + ': ' + a.n + ' events, fingerprint ' + M.fingerprint(a));
})();

// --- the toggles leave the TRUTH byte-identical ----------------------------
// This is the promise the transport dial rests on: turning realism up may
// change what the collector received, and may never change what happened.
(function () {
  var seedN = 31337;
  var clean = NS.world.build(C.mintCode(opts(2, 0, 0, 0, false), seedN));
  var hostile = NS.world.build(C.mintCode(opts(2, 0, 0, 2, false), seedN));
  var hinted = NS.world.build(C.mintCode(opts(2, 0, 0, 0, true), seedN));

  eq('clean and hostile transport produce the same number of events', clean.n, hostile.n);
  eq('and a byte-identical truth', M.fingerprint(clean), M.fingerprint(hostile));
  eq('hints leave the truth byte-identical too', M.fingerprint(clean), M.fingerprint(hinted));
  eq('the transport level is still recorded on the projection', hostile.collector.level, 'hostile');
  eq('and differs from the clean one', clean.collector.level, 'clean');
})();

// --- changing a shape value DOES reshape the world -------------------------
(function () {
  var seedN = 555;
  var small = NS.world.build(C.mintCode(opts(1, 0, 0, 1), seedN));
  var campus = NS.world.build(C.mintCode(opts(2, 0, 0, 1), seedN));
  var famB = NS.world.build(C.mintCode(opts(2, 1, 0, 1), seedN));
  ok('a different scale is a different world', small.devices.length !== campus.devices.length);
  ok('a different family at the same scale is a different world',
    M.fingerprint(campus) !== M.fingerprint(famB));
})();

// --- the clean-baseline switch is in the shipped code ----------------------
(function () {
  var code = C.mintCode(opts(2, 0, 0, 1), 1234);
  var full = NS.world.build(code);
  var clean = NS.world.build(code, { noFaults: true, noHerrings: true });
  ok('a world builds with the fault and herring passes disabled', !!clean && clean.n > 0);
  eq('and in M1, with neither pass implemented, it is identical',
    M.fingerprint(full), M.fingerprint(clean));
  eq('no faults are present', (clean.faults || []).length, 0);
  eq('no herrings are present', (clean.herrings || []).length, 0);
})();

// --- the projection is a separate array from the truth ---------------------
(function () {
  var w = NS.world.build(C.mintCode(opts(1, 0, 0, 1), 8080));
  ok('the collector view exists', !!w.collector);
  ok('it is not the truth columns', w.collector.rows !== w.tStated);
  eq('in M1 it carries every row', w.collector.rows.length, w.n);
  ok('its row list is sorted after the remap', (function () {
    for (var i = 1; i < w.collector.rows.length; i++) {
      if (w.collector.rows[i] <= w.collector.rows[i - 1]) return false;
    }
    return true;
  })());
  ok('every row reads as received in M1', (function () {
    for (var i = 0; i < w.n; i += 37) if (!NS.transport.received(w, i)) return false;
    return true;
  })());
  eq('nothing was dropped', w.collector.dropped.length, 0);
})();

// --- remapRows walks recorded indices through the sort ---------------------
// Proven with a synthetic recorded list rather than a real fault, because the
// fault library does not exist yet and the trap has to be covered before it
// can be sprung.
(function () {
  var w = M.newWorld(64);
  var rowsEmitted = [];
  for (var i = 0; i < 20; i++) {
    // Emitted in DESCENDING time order, so the sort has to move every row.
    rowsEmitted.push(M.emit(w, { t: 20000 - i * 100, host: 'h', app: 'a', msg: 'm' + i, fmt: 0 }));
  }
  w.faults = [{ rows: rowsEmitted.slice(), evidenceRows: { key: [rowsEmitted[3]] }, stages: [{ rows: [rowsEmitted[7]] }] }];
  w.herrings = [{ rows: [rowsEmitted[11]] }];
  var msgBefore = [];
  for (i = 0; i < 20; i++) msgBefore.push(w.dict.msg.get(w.msg[rowsEmitted[i]]));

  NS.eventIndex.build(w);
  ok('the sort really did move the rows', w.dict.msg.get(w.msg[0]) !== msgBefore[0]);
  NS.world.remapRows(w);

  ok('every remapped fault row still addresses its own event', (function () {
    for (var k = 0; k < 20; k++) {
      if (w.dict.msg.get(w.msg[w.faults[0].rows[k]]) !== msgBefore[k]) return false;
    }
    return true;
  })());
  eq('an evidence row is remapped', w.dict.msg.get(w.msg[w.faults[0].evidenceRows.key[0]]), msgBefore[3]);
  eq('a stage row is remapped', w.dict.msg.get(w.msg[w.faults[0].stages[0].rows[0]]), msgBefore[7]);
  eq('a herring row is remapped', w.dict.msg.get(w.msg[w.herrings[0].rows[0]]), msgBefore[11]);
})();

// --- the sort comparator is a total order ---------------------------------
// Equal timestamps are the normal case, not an edge case: a busy device emits
// several lines in the same millisecond. Without the index tie-break the order
// would depend on the engine's sort stability, which is a Firefox-only
// divergence.
(function () {
  function buildTied() {
    var w = M.newWorld(64);
    for (var i = 0; i < 40; i++) M.emit(w, { t: 5000, host: 'h', app: 'a', msg: 'm' + i, fmt: 0 });
    NS.eventIndex.build(w);
    return w;
  }
  var a = buildTied(), b = buildTied();
  eq('forty events at the same instant sort identically every time',
    M.fingerprint(a), M.fingerprint(b));
  ok('and in their emission order', (function () {
    for (var i = 0; i < 40; i++) if (a.dict.msg.get(a.msg[i]) !== 'm' + i) return false;
    return true;
  })());
})();

// --- the tier ladder, measured ---------------------------------------------
// The design figures live in model.TIERS. What actually lands is measured
// here and recorded in CLAUDE.md beside them, rather than the design figures
// being quietly edited to match.
(function () {
  for (var sc = 0; sc < M.TIERS.length; sc++) {
    var tier = M.TIERS[sc];
    var devs = [], evts = [], quiet = [], ms = [];
    for (var s = 0; s < 4; s++) {
      var t0 = Date.now();
      var w = NS.world.build(C.mintCode(opts(sc, 0, 0, 1), 1000 + s * 7919));
      ms.push(Date.now() - t0);
      devs.push(w.devices.length);
      evts.push(w.n);
      // How long the median device has been quiet at the end of the window. If
      // this is large the baseline is running out of budget early and silence
      // is measuring the generator instead of the world.
      var gaps = w.devices
        .filter(function (d) { return d.status === 'in service'; })
        .map(function (d) { return Math.round((w.tEnd - (w.lastSeen[d.hostId] || 0)) / 60000); })
        .sort(function (a, b) { return a - b; });
      quiet.push(gaps[Math.floor(gaps.length / 2)]);

      ok(tier.name + ': device count is inside the design band',
        w.devices.length >= tier.devices[0] && w.devices.length <= tier.devices[1],
        w.devices.length + ' not in [' + tier.devices.join(', ') + ']');
      ok(tier.name + ': every device has a distinct hostname',
        (function () {
          var seen = {};
          for (var i = 0; i < w.devices.length; i++) {
            if (seen[w.devices[i].host]) return false;
            seen[w.devices[i].host] = 1;
          }
          return true;
        })());
      ok(tier.name + ': the window is the tier length',
        w.tEnd - w.t0 === tier.windowHours * M.HOUR);
      ok(tier.name + ': the day starts at 08:00 local',
        M.hhmm(w.t0, w.tzOffsetMin) === '08:00', M.hhmm(w.t0, w.tzOffsetMin));
      if (sc >= 1) {
        ok(tier.name + ': invariant 7, at least one benign quiet device exists',
          w.devices.some(function (d) { return d.status !== 'in service'; }));
      }
      if (tier.formatToggle) {
        ok(tier.name + ': every device emits RFC 3164 so the toggle has a partner',
          w.devices.every(function (d) { return d.fmt === M.FMT.rfc3164; }));
      }
      if (sc >= 2) {
        ok(tier.name + ': sequence numbers are on somewhere, so loss is provable',
          w.devices.some(function (d) { return d.seq; }));
        ok(tier.name + ': a relay exists',
          w.devices.some(function (d) { return d.relay; }));
      }
    }
    function med(a) { return a.slice().sort(function (x, y) { return x - y; })[a.length >> 1]; }
    out.tiers[tier.name] = {
      designDevices: tier.devices, measuredDevices: med(devs),
      measuredEvents: med(evts), buildMs: med(ms), medianQuietMin: med(quiet)
    };
    ok(tier.name + ': the median device is still talking at the end of the window',
      med(quiet) <= 15, 'median quiet ' + med(quiet) + ' minutes');
  }
})();

// --- G6: the collector's address belongs to nothing else ---------------------
// The collector sits on the management network at 10.<org>.250.10. No device
// may hold it, no site's /19 or device's /24 may contain it, and the only
// lines that name it are a device announcing that it logs there. Until
// 2026-10-07 it was 10.<org>.0.10, which is also the primary site's first
// device, so the Detail pane and the briefing showed two machines at one address.
(function () {
  var SITE_SPAN = 32 * 256;
  var ipKeys = Object.keys(M.TEMPLATES).filter(function (k) {
    return M.TEMPLATES[k].a0 === M.ARG.ip || M.TEMPLATES[k].a1 === M.ARG.ip;
  });
  for (var sc = 0; sc < M.TIERS.length; sc++) {
    for (var s = 0; s < 3; s++) {
      var w = NS.world.build(C.mintCode(opts(sc, s, 2, 1), 4400 + s * 131));
      var cip = w.collectorIp >>> 0, tag = w.tier.name + ' seed ' + s + ': ';
      eq(tag + 'the collector is at .250.10 in the org /16',
        M.ip4(cip), '10.' + ((w.devices[0].ip >>> 16) & 255) + '.250.10');
      ok(tag + 'no device holds the collector address',
        w.devices.every(function (d) { return (d.ip >>> 0) !== cip; }));
      ok(tag + 'no device /24 contains the collector',
        w.devices.every(function (d) { return ((d.ip & 0xFFFFFF00) >>> 0) !== ((cip & 0xFFFFFF00) >>> 0); }));
      ok(tag + 'no site /19 contains the collector',
        w.sites.every(function (st) { var b = st.netBase >>> 0; return cip < b || cip >= b + SITE_SPAN; }));
      var direct = w.devices.filter(function (d) { return d.forwardVia === 'collector'; });
      ok(tag + 'every direct sender forwards to the collector address',
        direct.length > 0 && direct.every(function (d) { return (d.forwardTo >>> 0) === cip; }));
      var stray = 0, named = 0, specOf = {};
      for (var i = 0; i < w.n; i++) {
        var id = w.msg[i], spec = specOf[id];
        if (spec === undefined) {
          var tpl = w.dict.msg.get(id);
          spec = specOf[id] = ipKeys.map(function (k) { return M.TEMPLATES[k]; })
            .filter(function (t) { return t.text === tpl; })[0] || null;
        }
        if (!spec) continue;
        var hit = (spec.a0 === M.ARG.ip && (w.arg0[i] >>> 0) === cip) || (spec.a1 === M.ARG.ip && (w.arg1[i] >>> 0) === cip);
        if (!hit) continue;
        if (spec.key === 'loggingHost') named++; else stray++;
      }
      eq(tag + 'only Logging to host lines name the collector', stray, 0);
      if (s === 0) out.notes.push(tag + named + ' Logging to host lines name ' + M.ip4(cip));
    }
  }
})();

out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
