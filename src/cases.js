/*
 * Cases (P1 to P7): five questions about the environment on screen, each one
 * proved by a query the engine runs.
 *
 *   build(w) ................ the five cases for this environment
 *   check(c, text) .......... {ok} for a typed answer, or {malformed, hint}
 *   fresh(list) ............. progress for a set nobody has touched
 *   current(prog) ........... the case being worked, or -1 when all are done
 *   mark(c, p) .............. the rating line for one finished case (P2)
 *   summary(list, prog) ..... the completion card's figures (P2)
 *   nextCode(w) ............. the ladder's code, one tier up (P3)
 *   badges(w, list, prog) ... what the queries earned, for the card (P4)
 *   report(w, list, prog, o)  the completion card as hand-in text (P6)
 *   completionCode(w, list, prog, badges)  the one line a board reads (P7)
 *   readCompletion(text) .... that line read back, or why it cannot be
 *   render(list, prog, o) ... the panel, as DOM (pure: no handlers, no state)
 *
 * ONE PER SKILL, IN ORDER: Find (a quoted phrase), Count (a filter and a
 * window), Rank (count by, sort, head), Timeline (first or last, on the clock
 * the query bar speaks) and Absence (silence). Each opens when the one
 * before it is done, so the queries a student runs always count toward one
 * case, which is what makes par mean something.
 *
 * GENERATED FROM THE CODE, ON A STREAM OF ITS OWN. Each skill draws from
 * rng.STREAM.cases mixed with its own index, after the world is built, and
 * the world never reads it: turning Cases on cannot change a world, and a
 * new variant for one skill cannot reshuffle another. A class holding one
 * code gets the same five. testing/t_cases.js asserts both.
 *
 * EVERY ANSWER IS COUNTED HERE BY A DIRECT SCAN, and t_cases.js runs every
 * reference query through the engine and fails on any difference: the same
 * arrangement that holds the dashboard to its printed searches. Computing
 * the answer by running the reference query would make that check prove
 * nothing.
 *
 * NO CASE IS ANSWERED BY THE DASHBOARD. Count is scoped to a site or a role
 * and an hour, Rank to warnings by role or apps in a two hour span, Timeline
 * skips a last error the Latest errors card already shows, and Absence never
 * uses the dashboard's 30 minute silence. The harness also checks that no
 * reference query is one the dashboard prints.
 *
 * DRAWS ARE FIXED. Candidates are shuffled once and walked in that order;
 * checking whether one is usable draws nothing.
 */
(function (NS) {
  'use strict';

  var model = NS.model, EI = NS.eventIndex, B = NS.builder, rngLib = NS.rng, CODES = NS.codes, Q = NS.query;
  var MIN = 60000, HOUR = 3600000;
  var MAX_MISSES = 3;
  var QUIETS = [15, 20, 45, 60, 90];       // never 30: the dashboard's quiet tile

  var SKILLS = [
    { key: 'find', label: 'Find', tool: 'a quoted phrase. Bare text searches every message.' },
    { key: 'count', label: 'Count', tool: 'a filter and a time window. The count is under the results.' },
    { key: 'rank', label: 'Rank', tool: 'count by, then sort and head.' },
    { key: 'timeline', label: 'Timeline', tool: 'first or last. Times are on the primary site\'s clock, as in the query bar.' },
    { key: 'absence', label: 'Absence', tool: 'silence, which lists the devices that have gone quiet.' }
  ];

  // Lines a Find case may quote. Each starts and ends with fixed text around
  // its arguments, so two rows of the same kind contain one another only when
  // they are equal, and uniqueness of the whole line is a plain count.
  var FIND_KEYS = ['sshAccept', 'sshFail', 'dnsQuery', 'dhcpAck', 'ospfAdj', 'linkUp',
    'protoUp', 'dupIp', 'backupDone'];

  // Phrases a Timeline case may ask about, with the kinds of line that carry them.
  var PHRASES = [
    { phrase: '%LINK-3-UPDOWN', keys: ['linkDown', 'linkUp'] },
    { phrase: '%LINEPROTO-5-UPDOWN', keys: ['protoDown', 'protoUp'] },
    { phrase: '%SYS-5-CONFIG_I', keys: ['configI'] },
    { phrase: '%SPANTREE-5-TOPOTRAP', keys: ['stpChange'] },
    { phrase: '%OSPF-5-ADJCHG', keys: ['ospfAdj'] },
    { phrase: 'Failed password for', keys: ['sshFail'] },
    { phrase: 'Started unit', keys: ['systemdStart'] },
    { phrase: 'backup job', keys: ['backupStart', 'backupDone'] }
  ];

  function sevNum(key) {
    for (var i = 0; i < model.SEVERITIES.length; i++) if (model.SEVERITIES[i].key === key) return model.SEVERITIES[i].num;
    return 7;
  }
  function msgIds(w, keys) {
    var out = {};
    keys.forEach(function (k) {
      var t = model.TEMPLATES[k];
      var id = t ? w.dict.msg.idOf(t.text) : -1;
      if (id >= 0) out[id] = 1;
    });
    return out;
  }
  function phraseQ(text) { return B.quoteText(text); }
  function term(key, value) { return B.termFor(key, '=', value); }
  function hhmm(w, t) { return model.hhmm(t, w.tzOffsetMin || 0); }
  // "Access switch" reads as "access switch" mid-sentence; "DNS server" keeps its capitals.
  function lowerFirst(label) {
    var l = String(label);
    return /^[A-Z][a-z]/.test(l) ? l.charAt(0).toLowerCase() + l.slice(1) : l;
  }
  function plural(label) {
    var l = lowerFirst(label);
    return /(ch|s|x)$/.test(l) ? l + 'es' : l + 's';
  }
  function streamFor(w, j) {
    return rngLib.derive(w.parsed.worldSeed, (rngLib.STREAM.cases + Math.imul(j + 1, 0x632BE5AB)) >>> 0);
  }
  function hostName(w, id) { return w.dict.host.get(id); }

  // Roles with at least two devices, in the model's order.
  function rolesPresent(w) {
    var n = {};
    w.devices.forEach(function (d) { n[d.role] = (n[d.role] || 0) + 1; });
    return model.ROLES.filter(function (r) { return n[r.key] >= 2; });
  }

  // Whole hours of the window, as [from, to) on the primary site's clock.
  function hours(w, span) {
    var out = [];
    for (var t = w.t0; t + span <= w.tEnd; t += HOUR) out.push([t, t + span]);
    return out;
  }

  // The top of a tally, or null when the top is shared or empty.
  function uniqueTop(counts) {
    var best = -1, bestN = 0, second = 0;
    for (var k in counts) {
      if (!Object.prototype.hasOwnProperty.call(counts, k)) continue;
      var n = counts[k];
      if (n > bestN) { second = bestN; bestN = n; best = k; }
      else if (n > second) second = n;
    }
    return (bestN > 0 && bestN > second) ? { key: best, n: bestN } : null;
  }

  // ---- the five generators ------------------------------------------------

  function genFind(w, r) {
    var cands = FIND_KEYS.map(function (k) {
      var t = model.TEMPLATES[k];
      return { key: k, id: t ? w.dict.msg.idOf(t.text) : -1 };
    }).filter(function (x) { return x.id >= 0; });
    r.shuffle(cands);
    var rowsOf = {};
    cands.forEach(function (x) { rowsOf[x.id] = []; });
    for (var i = 0; i < w.n; i++) {
      var b = rowsOf[w.msg[i]];
      if (b && w.sev[i] > 3) b.push(i);       // never an error line: the dashboard lists those
    }
    for (var c = 0; c < cands.length; c++) {
      var rows = rowsOf[cands[c].id];
      if (!rows.length) continue;
      var texts = new Array(rows.length), seen = new Map();
      for (var j = 0; j < rows.length; j++) {
        texts[j] = model.msgText(w, rows[j]);
        seen.set(texts[j], (seen.get(texts[j]) || 0) + 1);
      }
      var start = r.int(0, rows.length - 1);
      for (var k = 0; k < rows.length; k++) {
        var at = (start + k) % rows.length;
        if (seen.get(texts[at]) !== 1) continue;
        // One device answers "which device" by itself, so a Single tier
        // environment asks when instead.
        if (w.devices.length === 1) {
          return {
            type: 'time', answer: hhmm(w, w.tStated[rows[at]]),
            query: phraseQ(texts[at]),
            ask: [{ t: 'At what time was this line logged, on the primary site\'s clock?' }, { line: texts[at] }]
          };
        }
        return {
          type: 'host', answer: hostName(w, w.host[rows[at]]),
          query: phraseQ(texts[at]),
          ask: [{ t: 'Which device logged this line?' }, { line: texts[at] }]
        };
      }
    }
    return null;
  }

  function genCount(w, r) {
    var scopes = [];
    if (w.sites.length > 1) {
      w.sites.forEach(function (s) { scopes.push({ key: 'site', value: s.name, label: 'devices at ' + s.name }); });
    }
    rolesPresent(w).forEach(function (ro) {
      scopes.push({ key: 'role', value: ro.key, label: 'the ' + plural(ro.label) });
    });
    r.shuffle(scopes);
    if (!scopes.length) scopes.push({ key: null, label: w.devices.length === 1 ? 'the device' : 'the devices' });
    // With no scope the dashboard's warnings chart would answer a warning
    // count, so an unscoped case asks about notices and worse instead.
    var sevs = scopes[0].key ? ['warning', 'notice', 'err'] : ['notice'];
    var sev = sevs[r.int(0, sevs.length - 1)], thr = sevNum(sev);
    var spans = hours(w, HOUR);
    r.shuffle(spans);
    for (var s = 0; s < scopes.length; s++) {
      var sc = scopes[s];
      for (var h = 0; h < spans.length; h++) {
        var from = spans[h][0], to = spans[h][1];
        var rr = EI.timeRange(w, from, to), n = 0;
        for (var i = rr[0]; i < rr[1]; i++) {
          if (w.sev[i] > thr) continue;
          if (sc.key) {
            var rec = w.hostAttr[w.host[i]];
            if (!rec || rec[sc.key] !== sc.value) continue;
          }
          n++;
        }
        if (!n) continue;
        var win = 'between ' + hhmm(w, from) + ' ' + hhmm(w, to);
        return {
          type: 'number', answer: String(n),
          query: (sc.key ? term(sc.key, sc.value) + ' ' : '') + 'severity<=' + sev + ' ' + win,
          ask: [{ t: 'How many messages at ' + sev + ' or worse did ' + sc.label + ' log between '
            + hhmm(w, from) + ' and ' + hhmm(w, to) + '?' }]
        };
      }
    }
    return null;
  }

  /*
   * Hosts of one role at warning or worse (or notice or worse, where warnings
   * tie), then apps at a site over each two hour span, until one has a single
   * winner. The dashboard ranks hosts by errors over the whole estate and apps
   * over the whole window, so neither answers these.
   */
  function genRank(w, r) {
    var variants = [];
    rolesPresent(w).forEach(function (ro) {
      variants.push({ kind: 'role', role: ro, sev: 'warning' });
      variants.push({ kind: 'role', role: ro, sev: 'notice' });
    });
    var spans = hours(w, 2 * HOUR);
    (w.sites.length > 1 ? w.sites : [null]).forEach(function (s) {
      spans.forEach(function (sp) { variants.push({ kind: 'app', site: s, span: sp }); });
    });
    if (w.devices.length > 1) spans.forEach(function (sp) { variants.push({ kind: 'busiest', span: sp }); });
    r.shuffle(variants);
    // Warnings before notices for the same role, whatever the shuffle did.
    variants.sort(function (a, b) {
      return (a.kind === b.kind && a.kind === 'role' && a.role === b.role) ? (a.sev === 'warning' ? -1 : 1) : 0;
    });
    for (var v = 0; v < variants.length; v++) {
      var va = variants[v], counts = {}, i, rec;
      if (va.kind === 'role') {
        var thr = sevNum(va.sev);
        for (i = 0; i < w.n; i++) {
          if (w.sev[i] > thr) continue;
          rec = w.hostAttr[w.host[i]];
          if (!rec || rec.role !== va.role.key) continue;
          counts[w.host[i]] = (counts[w.host[i]] || 0) + 1;
        }
        var top = uniqueTop(counts);
        if (!top) continue;
        return {
          type: 'host', answer: hostName(w, +top.key),
          query: term('role', va.role.key) + ' severity<=' + va.sev + ' | count by host | sort desc | head 1',
          ask: [{ t: 'Which ' + lowerFirst(va.role.label) + ' logged the most messages at ' + va.sev + ' or worse?' }]
        };
      }
      var rr = EI.timeRange(w, va.span[0], va.span[1]);
      var a = hhmm(w, va.span[0]), b = hhmm(w, va.span[1]);
      if (va.kind === 'busiest') {
        for (i = rr[0]; i < rr[1]; i++) counts[w.host[i]] = (counts[w.host[i]] || 0) + 1;
        var topHost = uniqueTop(counts);
        if (!topHost) continue;
        return {
          type: 'host', answer: hostName(w, +topHost.key),
          query: 'between ' + a + ' ' + b + ' | count by host | sort desc | head 1',
          ask: [{ t: 'Which device logged the most messages between ' + a + ' and ' + b + '?' }]
        };
      }
      // Untagged lines (Cisco gear carries a mnemonic, not an app-name) are
      // left out, in the question and in the query alike: a top that has no
      // name cannot be typed.
      for (i = rr[0]; i < rr[1]; i++) {
        if (!w.dict.app.get(w.app[i])) continue;
        if (va.site) {
          rec = w.hostAttr[w.host[i]];
          if (!rec || rec.site !== va.site.name) continue;
        }
        counts[w.app[i]] = (counts[w.app[i]] || 0) + 1;
      }
      var topApp = uniqueTop(counts);
      if (!topApp) continue;
      return {
        type: 'app', answer: w.dict.app.get(+topApp.key),
        query: (va.site ? term('site', va.site.name) + ' ' : '') + 'app!="" between ' + a + ' ' + b
          + ' | count by app | sort desc | head 1',
        ask: [{ t: 'Leaving out untagged lines, which app logged the most messages'
          + (va.site ? ' at ' + va.site.name : '') + ' between ' + a + ' and ' + b + '?' }]
      };
    }
    return null;
  }

  function genTimeline(w, r) {
    // The rows the dashboard's Latest errors card shows, so a Last case never
    // asks about one of them.
    var latest = {}, seenN = 0;
    for (var i = w.n - 1; i >= 0 && seenN < 8; i--) {
      if (w.sev[i] <= 3) { latest[i] = 1; seenN++; }
    }
    var hosts = w.devices.map(function (d) { return d.hostId; }).sort(function (a, b) { return a - b; });
    var variants = PHRASES.map(function (p) { return { kind: 'first', p: p }; });
    variants.push({ kind: 'last' });
    r.shuffle(variants);
    r.shuffle(hosts);
    for (var v = 0; v < variants.length; v++) {
      var va = variants[v];
      var ids = va.kind === 'first' ? msgIds(w, va.p.keys) : null;
      // First and last row per host, in one pass.
      var first = {}, last = {}, n = {};
      for (i = 0; i < w.n; i++) {
        if (ids ? !ids[w.msg[i]] : w.sev[i] > 3) continue;
        var h = w.host[i];
        if (first[h] === undefined) first[h] = i;
        last[h] = i;
        n[h] = (n[h] || 0) + 1;
      }
      for (var k = 0; k < hosts.length; k++) {
        var hid = hosts[k];
        if (va.kind === 'first') {
          if (!(n[hid] >= 2)) continue;
          var name = hostName(w, hid);
          return {
            type: 'time', answer: hhmm(w, w.tStated[first[hid]]),
            query: term('host', name) + ' ' + phraseQ(va.p.phrase) + ' | first',
            ask: [{ t: 'At what time did ' + name + ' first log a line containing ' }, { code: va.p.phrase }, { t: '?' }]
          };
        }
        if (last[hid] === undefined || latest[last[hid]]) continue;
        var nm = hostName(w, hid);
        return {
          type: 'time', answer: hhmm(w, w.tStated[last[hid]]),
          query: term('host', nm) + ' severity<=err | last',
          ask: [{ t: 'At what time did ' + nm + ' last log a message at err or worse?' }]
        };
      }
    }
    return null;
  }

  function genAbsence(w, r) {
    var ns = QUIETS.slice();
    r.shuffle(ns);
    var inv = w.inventory || [], counts = [];
    for (var j = 0; j < ns.length; j++) {
      var cutoff = w.tEnd - ns[j] * MIN, quiet = [], live = [];
      for (var i = 0; i < inv.length; i++) {
        var d = inv[i], hid = w.dict.host.idOf(d.host);
        var lastT = (hid >= 0 && w.lastSeen) ? w.lastSeen[hid] : 0;
        if (lastT >= cutoff) continue;
        quiet.push(d);
        if ((d.status || 'in service') === 'in service') live.push(d);
      }
      counts.push(quiet.length);
      if (live.length === 1) {
        return {
          type: 'host', answer: live[0].host, query: '| silence ' + ns[j] + 'm',
          ask: [{ t: 'Which device that is still in service has sent nothing for the last ' + ns[j]
            + ' minutes of the window?' }]
        };
      }
    }
    // No single answer at any window: ask for the count, decommissioned
    // devices included, at the first window where anything is quiet.
    var pick = 0;
    for (j = 0; j < ns.length; j++) if (counts[j] > 0) { pick = j; break; }
    return {
      type: 'number', answer: String(counts[pick]), query: '| silence ' + ns[pick] + 'm',
      ask: [{ t: 'How many devices have sent nothing for the last ' + ns[pick]
        + ' minutes of the window, decommissioned ones included?' }]
    };
  }

  var GENS = { find: genFind, count: genCount, rank: genRank, timeline: genTimeline, absence: genAbsence };

  function build(w) {
    if (!w || !w.parsed) return [];
    var out = [];
    SKILLS.forEach(function (sk, j) {
      var c = GENS[sk.key](w, streamFor(w, j));
      if (!c) return;
      c.skill = sk.key;
      c.label = sk.label;
      c.tool = sk.tool;
      c.par = 1;            // P2: every case so far is one query
      out.push(c);
    });
    out.forEach(function (c, i) { c.n = i + 1; });
    return out;
  }

  // ---- answers ----------------------------------------------------------------

  var FORMS = { number: 'a number, such as 42', time: 'a clock time, such as 09:05', host: 'a device name', app: 'an app name' };

  function check(c, text) {
    var s = String(text == null ? '' : text).trim().replace(/^["']+|["']+$/g, '').trim();
    if (!s) return { malformed: true, hint: 'Type ' + FORMS[c.type] + '.' };
    if (c.type === 'number') {
      var digits = s.replace(/[,\s]/g, '');
      if (!/^\d+$/.test(digits)) return { malformed: true, hint: 'The answer is ' + FORMS.number + '.' };
      return { ok: parseInt(digits, 10) === parseInt(c.answer, 10) };
    }
    if (c.type === 'time') {
      var m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
      if (!m) return { malformed: true, hint: 'The answer is ' + FORMS.time + '.' };
      var a = /^(\d{2}):(\d{2})$/.exec(c.answer);
      return { ok: parseInt(m[1], 10) === parseInt(a[1], 10) && parseInt(m[2], 10) === parseInt(a[2], 10) };
    }
    return { ok: s.toLowerCase() === String(c.answer).toLowerCase() };
  }

  // ---- progress and marks ----------------------------------------------------

  // `qs` is the text of every query that counted toward the case, in order,
  // which is what the badges read (P4).
  function fresh(list) { return list.map(function () { return { st: 'open', q: 0, miss: 0, qs: [] }; }); }

  function current(prog) {
    for (var i = 0; i < prog.length; i++) if (prog[i].st === 'open') return i;
    return -1;
  }

  // P2: par is the fewest queries that answer a case; the queries counted are
  // the ones run while it was the case being worked.
  function mark(c, p) {
    if (!p || p.st === 'open') return null;
    if (p.st === 'revealed') return { cls: 'rev', label: 'Revealed', par: false };
    var over = Math.max(0, p.q - c.par);
    var label = over ? '+' + over + ' over par' : 'On par';
    if (p.miss) label += ', ' + p.miss + ' miss' + (p.miss === 1 ? '' : 'es');
    return { cls: over ? 'over' : 'par', label: label, par: !over };
  }

  function summary(list, prog) {
    var s = { total: list.length, done: 0, solved: 0, revealed: 0, onPar: 0, misses: 0, clean: false };
    prog.forEach(function (p, i) {
      if (p.st === 'open') return;
      s.done++;
      s.misses += p.miss;
      if (p.st === 'revealed') { s.revealed++; return; }
      s.solved++;
      if (mark(list[i], p).par) s.onPar++;
    });
    s.clean = s.total > 0 && s.solved === s.total && s.onPar === s.total && s.misses === 0;
    return s;
  }

  // ---- the ladder (P3) --------------------------------------------------------
  /*
   * Solving every case hands over the code for an environment one tier up,
   * like Hostbound's cipher ladder: the progression is carried in codes, so
   * nothing has to be stored and it works in any browser. ONLY SOLVED CASES
   * COUNT (user, 2026-10-09): a revealed case shows its answer, so it cannot
   * earn anything.
   *
   * The next code keeps every setting but the tier, has Cases on, and takes
   * its seed from this world's on the cases stream, so the same code always
   * leads to the same next code and a class on one code climbs together. At
   * Firehose tier there is nothing above, so the ladder hands over another
   * environment at the top.
   */
  var LADDER_K = 0x2F0E1C3B;
  function nextCode(w) {
    if (!w || !w.parsed || !CODES) return null;
    var p = w.parsed, top = model.TIERS.length - 1;
    var r = rngLib.derive(p.worldSeed, (rngLib.STREAM.cases ^ LADDER_K) >>> 0);
    var seed = Math.floor(r() * 4294967296) >>> 0;
    var code = CODES.mintCode({
      scaleIdx: Math.min(p.scaleIdx + 1, top), familyIdx: p.familyIdx, faultCountIdx: p.faultCountIdx,
      transportIdx: p.transportIdx, hints: p.hints, assign: p.assign, cases: true
    }, seed);
    return { code: code, tier: model.TIERS[Math.min(p.scaleIdx + 1, top)].name, top: p.scaleIdx >= top };
  }

  // ---- badges (P4) ------------------------------------------------------------
  /*
   * Worked out from the queries that counted toward the cases, and shown only
   * on the completion card, never while a case is open, so a badge can never
   * point at an answer. Each names a habit worth having:
   *
   *   Pivot ................ a value from one result used as the next filter.
   *                          The earlier query is run again to see what it
   *                          returned; a value the next case's question
   *                          already named does not count.
   *   Absence Is Evidence .. a case SOLVED with gap or silence. A revealed
   *                          case does not count, and the chip on a finished
   *                          case never counts, so it has to be the
   *                          student's own query.
   *   Prefix Thinking ...... a src filter on a prefix rather than addresses.
   *   Clean Run ............ all five solved on par, no misses, none revealed.
   */
  var BADGES = [
    { key: 'pivot', label: 'Pivot', how: 'Take a value from one result, a host or an address, and filter on it in your next query.' },
    { key: 'absence', label: 'Absence Is Evidence', how: 'Solve a case with gap or silence: what is missing is evidence too.' },
    { key: 'prefix', label: 'Prefix Thinking', how: 'Filter on an address prefix, such as src=10.146.0.0/19, instead of listing addresses.' },
    { key: 'clean', label: 'Clean Run', how: 'Solve all five on par, with no misses and nothing revealed.' }
  ];
  var PIVOT_FIELDS = { host: 1, src: 1, app: 1 };

  function walk(node, fn) {
    if (!node) return;
    if (node.k === 'and' || node.k === 'or') { walk(node.a, fn); walk(node.b, fn); }
    else if (node.k === 'not') walk(node.a, fn);
    else fn(node);
  }
  function termsOf(ast) {
    var out = [];
    (ast.stages || []).forEach(function (st) {
      if (st.op === 'search' || st.op === 'join') walk(st.where, function (n) { out.push(n); });
    });
    return out;
  }
  function askText(c) {
    return c.ask.map(function (p) { return p.t || p.code || p.line || ''; }).join(' ').toLowerCase();
  }

  // The host, address and app values a query's result shows, lower-cased.
  function resultValues(w, src) {
    var ast = Q.parse(src);
    if (ast.error) return null;
    var res = Q.run(w, ast, { now: w.tEnd });
    if (!res || res.error) return null;
    var vals = {}, i;
    if (res.kind === 'table') {
      res.rows.slice(0, 500).forEach(function (r) { r.forEach(function (cell) { vals[String(cell).toLowerCase()] = 1; }); });
    } else {
      for (i = 0; i < res.rows.length && i < 2000; i++) {
        var row = res.rows[i];
        vals[String(w.dict.host.get(w.host[row])).toLowerCase()] = 1;
        vals[model.ip4(w.src[row])] = 1;
        var app = w.dict.app.get(w.app[row]);
        if (app) vals[String(app).toLowerCase()] = 1;
      }
    }
    return vals;
  }

  function badges(w, list, prog) {
    var earned = {}, why = {}, seq = [];
    prog.forEach(function (p, i) { (p.qs || []).forEach(function (q) { seq.push({ q: q, i: i }); }); });

    for (var k = 1; k < seq.length && !earned.pivot; k++) {
      var a = seq[k - 1].q, bAst = Q.parse(seq[k].q);
      if (bAst.error) continue;
      var named = askText(list[seq[k].i]), aLow = a.toLowerCase();
      var cands = termsOf(bAst).filter(function (n) {
        return n.k === 'cmp' && n.op === '=' && n.f && PIVOT_FIELDS[n.f.key] && n.val && n.val.raw;
      }).map(function (n) { return String(n.val.raw).toLowerCase(); }).filter(function (v) {
        return aLow.indexOf(v) < 0 && named.indexOf(v) < 0;
      });
      if (!cands.length) continue;
      var vals = resultValues(w, a);
      if (!vals) continue;
      for (var j = 0; j < cands.length; j++) {
        if (!vals[cands[j]]) continue;
        earned.pivot = true;
        why.pivot = [{ t: 'You took ' }, { code: cands[j] }, { t: ' from the result of ' }, { code: a }, { t: ' and filtered on it next.' }];
        break;
      }
    }

    prog.forEach(function (p, i) {
      if (earned.absence || p.st !== 'solved') return;
      (p.qs || []).some(function (q) {
        var ast = Q.parse(q);
        if (ast.error || !ast.stages.some(function (st) { return st.op === 'gap' || st.op === 'silence'; })) return false;
        earned.absence = true;
        why.absence = [{ t: 'You solved case ' + (i + 1) + ' with ' }, { code: q }, { t: '.' }];
        return true;
      });
    });

    seq.some(function (x) {
      var ast = Q.parse(x.q);
      if (ast.error) return false;
      return termsOf(ast).some(function (n) {
        if (!n.f || n.f.key !== 'src') return false;
        var vs = n.k === 'in' ? (n.vals || []) : [n.val];
        if (!vs.some(function (v) { return v && /\//.test(String(v.raw)); })) return false;
        earned.prefix = true;
        why.prefix = [{ t: 'You filtered on a prefix: ' }, { code: x.q }, { t: '.' }];
        return true;
      });
    });

    if (summary(list, prog).clean) {
      earned.clean = true;
      why.clean = [{ t: 'All five solved on par, with no misses and nothing revealed.' }];
    }
    // `whyParts` puts queries in code; `why` is the same sentence as text.
    return BADGES.map(function (b) {
      var parts = why[b.key] || [];
      return { key: b.key, label: b.label, how: b.how, earned: !!earned[b.key], whyParts: parts,
        why: parts.map(function (x) { return x.t || x.code; }).join('') };
    });
  }

  // ---- the completion code (P7) -----------------------------------------------
  /*
   * The one line of the hand-in report that a faculty board reads (user,
   * 2026-10-09, choosing a one-line code over pasting whole reports):
   *
   *   FHC-<B9><C10><G1><K2>       22 characters after the prefix
   *
   *   B9   the environment code's body, its two mode chars and seven seed
   *        chars, so the board can name the tier and open the environment
   *   C10  the five cases, two base36 places each:
   *          solved + 2 * onPar + 4 * misses + 16 * min(queries, 80)
   *        which is at most 1295, exactly two places
   *   G1   the badges as a four bit mask in BADGES order
   *   K2   two check characters: ISO/IEC 7064's pure system with modulus
   *        1271 and radix 36, which catches every single mistyped character
   *        and every pair of neighbours swapped, because 1271 is 31 times 41
   *        and no difference between two base36 digits, nor 36 or 35, shares
   *        a factor with it
   *
   * The check catches typing, not forgery: the arithmetic is here for anyone
   * to read, so a student who wants to can mint a perfect code. TODO P7
   * accepted that from the start: practice, never a grade. A code whose marks
   * contradict one another (on par but not solved, solved after three misses,
   * Clean Run with a miss) is refused as edited. A change of format takes a
   * new prefix, never a new meaning for FHC-.
   */
  var COMPLETION_RE = /FHC-[0-9A-Z]{22}/i;
  var Q_CAP = 80;
  var BADGE_BIT = {};
  BADGES.forEach(function (b, i) { BADGE_BIT[b.key] = 1 << i; });

  function b36(n, width) { return ('000' + n.toString(36).toUpperCase()).slice(-width); }

  function checkOf(body) {
    var M = 1271, p = 0;
    for (var i = 0; i < body.length; i++) p = (p * 36 + parseInt(body.charAt(i), 36)) % M;
    p = (p * 36 * 36) % M;
    return b36((1 - p + M) % M, 2);
  }

  function completionCode(w, list, prog, badgeList) {
    if (!w || !w.code || !list || list.length !== SKILLS.length || current(prog) >= 0) return null;
    var body = String(w.code).replace(CODES.CODE_RE, '').toUpperCase();
    if (body.length !== 9) return null;
    list.forEach(function (c, i) {
      var p = prog[i], solved = p.st === 'solved' ? 1 : 0, par = solved && mark(c, p).par ? 1 : 0;
      body += b36(solved + 2 * par + 4 * Math.min(p.miss, MAX_MISSES) + 16 * Math.min(p.q, Q_CAP), 2);
    });
    var mask = 0;
    (badgeList || []).forEach(function (b) { if (b.earned) mask |= BADGE_BIT[b.key]; });
    body += b36(mask, 1);
    return 'FHC-' + body + checkOf(body);
  }

  /*
   * The first completion code in `text`, read back. {code, error} when it is
   * there but cannot be trusted: 'check' (mistyped or changed), 'environment'
   * (not an environment this version can open, or one without Cases) or
   * 'marks' (marks that cannot happen together).
   */
  function readCompletion(text) {
    var m = COMPLETION_RE.exec(String(text == null ? '' : text));
    if (!m) return null;
    var code = m[0].toUpperCase(), body = code.slice(4, 24);
    function bad(why) { return { code: code, error: why }; }
    if (checkOf(body) !== code.slice(24)) return bad('check');
    var env = CODES.parseCode('FH1-' + body.slice(0, 9));
    if (!env || !env.cases) return bad('environment');
    var out = { code: code, env: env.code, scaleIdx: env.scaleIdx, tier: model.TIERS[env.scaleIdx].name,
      cases: [], badges: [], solved: 0, onPar: 0, misses: 0, revealed: 0, queries: 0, capped: false };
    for (var i = 0; i < SKILLS.length; i++) {
      var v = parseInt(body.substr(9 + 2 * i, 2), 36);
      var c = { solved: !!(v & 1), onPar: !!(v & 2), miss: (v >> 2) & 3, q: v >> 4 };
      if (c.q > Q_CAP || (c.onPar && !c.solved) || (c.solved && c.miss >= MAX_MISSES)) return bad('marks');
      out.cases.push(c);
      if (c.solved) out.solved++; else out.revealed++;
      if (c.onPar) out.onPar++;
      out.misses += c.miss;
      out.queries += c.q;
      if (c.q === Q_CAP) out.capped = true;
    }
    var mask = parseInt(body.charAt(19), 36);
    if (mask > 15) return bad('marks');
    BADGES.forEach(function (b) { if (mask & BADGE_BIT[b.key]) out.badges.push(b.key); });
    var clean = out.solved === SKILLS.length && out.onPar === SKILLS.length && out.misses === 0;
    if ((mask & BADGE_BIT.clean) && !clean) return bad('marks');
    if (clean && !(mask & BADGE_BIT.clean)) return bad('marks');
    return out;
  }

  // ---- the hand-in report (P6) -----------------------------------------------
  /*
   * The completion card as plain text a student can hand in, after
   * Hostbound's run report: the code, the marks side by side, every case with
   * its question, answer, mark and each query that counted toward it, then
   * the badges. Only once all five are done, like the badges, so it is never
   * printed with a case still open. Text rather than a file format, because a
   * text box and a data: link both work from file://.
   *
   * A report, not proof: the text can be edited. What makes it checkable is
   * the code at the top. Opening it builds the same five cases, and every
   * query listed can be run again and read.
   */
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
    'September', 'October', 'November', 'December'];

  function two(n) { return (n < 10 ? '0' : '') + n; }
  function madeAt(d) {
    return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear()
      + ', ' + two(d.getHours()) + ':' + two(d.getMinutes());
  }

  // The question as one line of text, plus any log line it quotes.
  function questionLines(c) {
    var out = [c.ask.map(function (p) { return p.t || p.code || ''; }).join('')];
    c.ask.forEach(function (p) { if (p.line) out.push(p.line); });
    return out;
  }

  function some(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  /*
   * o.next is nextCode(w), o.badges is badges(w, list, prog) and o.when the
   * time the report was made; each line is left out when it is not given.
   */
  function report(w, list, prog, o) {
    if (!w || !list || !list.length || current(prog) >= 0) return null;
    o = o || {};
    var sm = summary(list, prog), L = [];
    function kv(k, v) { L.push((k + '            ').slice(0, 11) + ' : ' + v); }

    L.push('Firehose: Cases report');
    L.push('======================');
    kv('Environment', w.code);
    // P7: the line a faculty board reads. Only with the badges, which it carries.
    var cc = o.badges ? completionCode(w, list, prog, o.badges) : null;
    if (cc) kv('Completion', cc);
    kv('Company', w.org.name + ', ' + w.tier.name + ' tier, ' + some(w.devices.length, 'device')
      + ', ' + some(w.sites.length, 'site'));
    if (o.when) kv('Made', madeAt(o.when));
    kv('Solved', sm.solved + ' of ' + sm.total);
    kv('On par', sm.onPar + ' of ' + sm.total);
    kv('Misses', String(sm.misses));
    kv('Revealed', String(sm.revealed));
    var got = (o.badges || []).filter(function (b) { return b.earned; });
    var not = (o.badges || []).filter(function (b) { return !b.earned; });
    if (o.badges) kv('Badges', got.length ? got.map(function (b) { return b.label; }).join(', ') : 'none');
    if (sm.solved === sm.total && o.next) {
      kv('Next tier', o.next.code + ' (' + o.next.tier + ' tier' + (o.next.top ? ', the top' : '') + ')');
    } else {
      kv('Next tier', 'not earned, because ' + some(sm.revealed, 'case') + (sm.revealed === 1 ? ' was' : ' were')
        + ' revealed');
    }
    L.push('');

    list.forEach(function (c, i) {
      var p = prog[i], qs = p.qs || [];
      L.push('Case ' + c.n + ', ' + c.label + ': ' + mark(c, p).label);
      var q = questionLines(c);
      L.push('  Question : ' + q[0]);
      q.slice(1).forEach(function (x) { L.push('             ' + x); });
      L.push('  Answer   : ' + c.answer + (p.st === 'revealed' ? ' (revealed)' : ''));
      L.push('  Queries  : ' + p.q + ', par ' + c.par);
      qs.forEach(function (x, k) { L.push('    ' + (k + 1) + '. ' + x); });
      // Progress saved before P4 counted queries without keeping their text.
      var lost = p.q - qs.length;
      if (lost > 0) L.push('    (' + lost + ' more quer' + (lost === 1 ? 'y' : 'ies') + ' not recorded)');
      L.push('  One query that finds it: ' + c.query);
      L.push('');
    });

    if (o.badges) {
      L.push(got.length ? 'Badges earned' : 'No badges this time');
      got.forEach(function (b) { L.push('  ' + b.label + ': ' + b.why); });
      if (not.length) {
        L.push(got.length ? 'Not this time' : 'How to earn them');
        not.forEach(function (b) { L.push('  ' + b.label + ': ' + b.how); });
      }
      L.push('');
    }
    L.push('Each mark stands on its own; they are not added into a score.');
    if (cc) L.push('The Completion line is what a faculty board reads: the code and the marks, not the queries.');
    L.push('To check this report, open ' + w.code + ' in Firehose: the code builds the same five');
    L.push('cases, and every query above can be run again.');
    return L;
  }

  // ---- the panel -------------------------------------------------------------

  function el(tag, cls, text) { return NS.render.el(tag, cls, text); }

  function askNode(c) {
    var p = el('p', 'fh-case-q');
    c.ask.forEach(function (part) {
      if (part.t) p.appendChild(document.createTextNode(part.t));
      else if (part.code) p.appendChild(el('code', null, part.code));
    });
    var frag = document.createDocumentFragment();
    frag.appendChild(p);
    c.ask.forEach(function (part) { if (part.line) frag.appendChild(el('pre', 'fh-case-line', part.line)); });
    return frag;
  }

  function runChip(q) {
    var b = el('button', 'fh-example', q);
    b.type = 'button';
    b.setAttribute('data-case-run', q);
    b.title = 'Run this query in the Collector';
    return b;
  }

  /*
   * o.msg is the feedback line for the case being worked; o.queries is how
   * many queries have counted toward it so far.
   */
  function render(list, prog, o) {
    o = o || {};
    var f = document.createDocumentFragment();
    var head = el('div', 'fh-cases-head');
    head.appendChild(el('h2', 'fh-cases-title', 'Cases'));
    var x = el('button', 'fh-linkbtn fh-cases-close', 'Close');
    x.type = 'button';
    x.setAttribute('data-case-close', '');
    head.appendChild(x);
    f.appendChild(head);

    var cur = current(prog), sm = summary(list, prog);
    f.appendChild(el('p', 'fh-cases-progress', cur >= 0
      ? 'Case ' + (cur + 1) + ' of ' + list.length + '. ' + sm.solved + ' solved so far.'
      : 'All ' + list.length + ' cases done.'));

    var ol = el('ol', 'fh-case-list');
    list.forEach(function (c, i) {
      var p = prog[i];
      var li = el('li', 'fh-case');
      var title = el('div', 'fh-case-title');
      title.appendChild(el('span', 'fh-case-n', String(c.n)));
      title.appendChild(el('span', 'fh-case-skill', c.label));
      var mk = mark(c, p);
      if (mk) title.appendChild(el('span', 'fh-case-mark fh-case-mark-' + mk.cls, mk.label));
      else if (i === cur) title.appendChild(el('span', 'fh-case-par', 'Par ' + c.par + ' quer' + (c.par === 1 ? 'y' : 'ies')));
      li.appendChild(title);

      if (i > cur && cur >= 0) {
        li.classList.add('is-locked');
        li.appendChild(el('p', 'fh-case-locked', 'Opens when case ' + (i) + ' is done.'));
      } else if (i === cur) {
        li.classList.add('is-current');
        li.appendChild(askNode(c));
        li.appendChild(el('p', 'fh-case-tool', 'Uses ' + c.tool));
        var form = el('form', 'fh-case-form');
        form.setAttribute('data-case-form', '');
        var input = el('input', 'fh-case-input');
        input.id = 'fh-case-input';
        input.setAttribute('aria-label', 'Your answer to case ' + c.n);
        input.placeholder = FORMS[c.type];
        input.autocomplete = 'off';
        input.spellcheck = false;
        form.appendChild(input);
        var go = el('button', 'fh-btn fh-btn-primary', 'Check');
        go.type = 'submit';
        form.appendChild(go);
        li.appendChild(form);
        if (o.msg) li.appendChild(el('p', 'fh-case-msg' + (o.msgBad ? ' is-bad' : ''), o.msg));
        var meta = el('div', 'fh-case-meta');
        meta.appendChild(el('span', null, (o.queries || 0) + ' quer' + (o.queries === 1 ? 'y' : 'ies')
          + ' so far, ' + (MAX_MISSES - p.miss) + ' tr' + (MAX_MISSES - p.miss === 1 ? 'y' : 'ies') + ' left'));
        var show = el('button', 'fh-linkbtn', 'Show me');
        show.type = 'button';
        show.setAttribute('data-case-show', '');
        show.title = 'Reveal the answer and the query that finds it. A revealed case gives up its par mark.';
        meta.appendChild(show);
        li.appendChild(meta);
      } else {
        li.classList.add('is-done');
        li.appendChild(askNode(c));
        li.appendChild(el('p', 'fh-case-answer', 'Answer: ' + c.answer));
        var one = el('div', 'fh-case-oneway');
        one.appendChild(el('span', null, 'One query that finds it: '));
        one.appendChild(runChip(c.query));
        li.appendChild(one);
      }
      ol.appendChild(li);
    });
    f.appendChild(ol);

    if (cur < 0 && list.length) {
      var card = el('div', 'fh-case-done');
      card.appendChild(el('h3', null, sm.clean ? 'Clean run' : 'All five done'));
      var t = el('table', 'fh-case-sum');
      [['Solved', sm.solved + ' of ' + sm.total], ['On par', sm.onPar + ' of ' + sm.total],
        ['Misses', String(sm.misses)], ['Revealed', String(sm.revealed)]].forEach(function (row) {
        var tr = el('tr');
        tr.appendChild(el('th', null, row[0]));
        tr.appendChild(el('td', null, row[1]));
        t.appendChild(tr);
      });
      card.appendChild(t);
      card.appendChild(el('p', 'fh-note', sm.clean
        ? 'Every case solved on par with no misses.'
        : 'Each mark stands on its own; they are not added into a score.'));
      if (o.badges) card.appendChild(badgesNode(o.badges));
      card.appendChild(ladderNode(sm, o.next));
      card.appendChild(reportNode());
      f.appendChild(card);
    }
    return f;
  }

  // P4: what was earned and why, then what was not and how to earn it.
  function badgesNode(list) {
    var box = el('div', 'fh-case-badges');
    var got = list.filter(function (b) { return b.earned; }), not = list.filter(function (b) { return !b.earned; });
    box.appendChild(el('h4', null, got.length ? 'Badges' : 'No badges this time'));
    if (got.length) {
      var ul = el('ul', 'fh-case-badge-list');
      got.forEach(function (b) {
        var li = el('li', 'fh-case-badge is-earned');
        li.appendChild(el('span', 'fh-case-badge-name', b.label));
        var why = el('span', 'fh-case-badge-why');
        (b.whyParts || [{ t: b.why }]).forEach(function (x) {
          if (x.code) why.appendChild(el('code', null, x.code));
          else why.appendChild(document.createTextNode(x.t));
        });
        li.appendChild(why);
        ul.appendChild(li);
      });
      box.appendChild(ul);
    }
    if (not.length) {
      box.appendChild(el('p', 'fh-case-badge-more', got.length ? 'Not this time:' : 'How to earn them:'));
      var ul2 = el('ul', 'fh-case-badge-list');
      not.forEach(function (b) {
        var li = el('li', 'fh-case-badge');
        li.appendChild(el('span', 'fh-case-badge-name', b.label));
        li.appendChild(el('span', 'fh-case-badge-why', b.how));
        ul2.appendChild(li);
      });
      box.appendChild(ul2);
    }
    return box;
  }

  // P3: the next tier's code, or why there is none yet.
  function ladderNode(sm, next) {
    var box = el('div', 'fh-case-ladder');
    if (sm.solved < sm.total || !next) {
      box.appendChild(el('p', null, 'Solve all ' + sm.total + ' to earn the code for the next tier. Only solved '
        + 'cases count, and ' + sm.revealed + (sm.revealed === 1 ? ' was' : ' were') + ' revealed. Press New '
        + 'for another environment at this tier and try again.'));
      return box;
    }
    box.appendChild(el('p', 'fh-case-ladder-lead', next.top
      ? 'All five solved. There is no tier above ' + next.tier + ', so the ladder goes on at the top:'
      : 'All five solved. Your next environment is one tier up, at ' + next.tier + ' tier:'));
    var row = el('div', 'fh-case-ladder-row');
    row.appendChild(el('code', 'fh-case-ladder-code', next.code));
    var go = el('button', 'fh-btn fh-btn-primary', 'Open it');
    go.type = 'button';
    go.setAttribute('data-case-next', next.code);
    go.title = 'Open the ' + next.tier + ' tier environment, with Cases on';
    row.appendChild(go);
    box.appendChild(row);
    box.appendChild(el('p', 'fh-note', 'The code is yours to keep: it opens the same environment anywhere.'));
    return box;
  }

  // P6: the way to the hand-in report, last on the card. ui.js opens it.
  function reportNode() {
    var box = el('div', 'fh-case-report');
    var b = el('button', 'fh-btn', 'Hand-in report');
    b.type = 'button';
    b.setAttribute('data-case-report', '');
    b.title = 'Your marks, badges and every query you ran, as text to copy or download';
    box.appendChild(b);
    box.appendChild(el('span', 'fh-note', 'Your marks, badges and queries, to copy or download.'));
    return box;
  }

  NS.cases = {
    SKILLS: SKILLS, MAX_MISSES: MAX_MISSES, QUIETS: QUIETS,
    build: build, check: check, fresh: fresh, current: current,
    mark: mark, summary: summary, nextCode: nextCode, badges: badges, BADGES: BADGES, report: report,
    COMPLETION_RE: COMPLETION_RE, Q_CAP: Q_CAP, completionCode: completionCode, readCompletion: readCompletion,
    render: render
  };
})(window.Firehose = window.Firehose || {});
