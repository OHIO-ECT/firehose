/*
 * Firehose dashboard (U11, laid out after Wazuh's as U16): the environment at
 * a glance, and the page every environment opens on.
 *
 *   RANGES ................. the time picker's presets, whole window down to 15 minutes
 *   scope(search, range) ... the dashboard search read into its pills, filter and window
 *   compose(base, sc) ...... a panel's own query with the dashboard search applied
 *   model(w, opts) ......... what the dashboard shows, as plain data
 *   render(m, opts) ........ DOM for a model; charts are SVG built node by node
 *
 * LAID OUT LIKE WAZUH'S DASHBOARDS (user direction, 2026-10-09): Dashboard
 * and Events tabs, a search row with a time picker and Update over a row of
 * filter pills, a strip of large counters, titled panels with their legend at
 * the right, stacked histograms over time beside donuts for share, and an
 * alerts table last. In the Izzy palette rather than Wazuh's blue, by the
 * user's choice: the categorical slots are Cutler Green and Marigold first.
 *
 * THE SEARCH IS TEXT, AND THE PILLS ARE THAT TEXT. Wazuh keeps its filter
 * pills apart from its query; here each pill is one top-level term of the
 * dashboard search, removing a pill removes those words, and pressing a bar,
 * a legend entry or a donut segment writes a term into it. No filter exists
 * that the box does not say, which is the filter builder's rule, and the
 * search is the same language the Collector runs.
 *
 * EVERY PANEL IS STILL A SAVED SEARCH. A panel's query is the dashboard
 * search plus the panel's own terms and stage; it is printed at the panel's
 * foot and opened in the collector from there or from the panel's corner.
 * The numbers are counted here in one pass over the scoped rows, and
 * testing/t_dash.js proves every one of them against the engine, with and
 * without a search, so the two can never quietly disagree.
 *
 * READS ONLY THE RECEIVED STREAM AND THE INVENTORY, the two things a student
 * can already query. Nothing here may read the truth array, a fault, a herring
 * or an answer key once those exist: a dashboard that knew the root cause
 * would point at it. The panels that name hosts are one example query away on
 * the help card already; revisit them when the fault library lands, as
 * Nightshift did for its own dashboard.
 *
 * COLOUR FOLLOWS THE ENTITY, NEVER ITS RANK. An app, role or host keeps the
 * colour slot it was first drawn in while it stays on screen, so narrowing
 * the search never repaints the survivors; `opts.slots` is that memory, held
 * by ui.js per environment. Five slots and a neutral Other, validated with
 * the dataviz checks in both themes.
 *
 * Pure apart from the slot memory: no handlers, no clock. ui.js owns the
 * search box, the pills, the drill downs, the tooltip and the measured chart
 * width. Text goes in through textContent, never a markup parser.
 */
(function (NS) {
  'use strict';

  var model = NS.model, Q = NS.query, EI = NS.eventIndex, R = NS.render, B = NS.builder;
  var MIN = 60000;
  var SVGNS = 'http://www.w3.org/2000/svg';

  var RANGES = [
    { key: 'all', label: 'Whole window', clause: '' },
    { key: '4h', label: 'Last 4 hours', clause: 'last 4h', ms: 4 * 3600000 },
    { key: '1h', label: 'Last hour', clause: 'last 1h', ms: 3600000 },
    { key: '15m', label: 'Last 15 minutes', clause: 'last 15m', ms: 15 * MIN }
  ];
  var BIN_STEPS = [1, 5, 10, 15, 30, 60];     // minutes; whole minutes keep `between` exact
  var QUIET = '30m';                            // the silence window the health panels use
  var AUTH_RE = '/Failed password|Invalid user/';
  var OK_RE = '/Accepted publickey/';
  var TOP = 8;                                  // bar lists
  var SLOTS = 5;                                // donuts and stacked series, plus Other
  var LATEST = 8;                               // alerts rows; cases.js skips these rows (P1)

  // The severity histogram stacks four bands, err and worse at the baseline
  // where its height reads truest. Err and warning carry the validated pair;
  // notice and info are neutrals, so the bad slivers are what stands out.
  var BANDS = [
    { key: 'err', label: 'err and worse', term: 'severity<=err', cls: 'fh-dash-c-err' },
    { key: 'warn', label: 'warning', term: 'severity=warning', cls: 'fh-dash-c-warn' },
    { key: 'notice', label: 'notice', term: 'severity=notice', cls: 'fh-dash-c-notice' },
    { key: 'info', label: 'info and debug', term: 'severity>=info', cls: 'fh-dash-c-info' }
  ];
  function bandOf(sev) { return sev <= 3 ? 0 : (sev === 4 ? 1 : (sev === 5 ? 2 : 3)); }

  function n(x) { return Math.round(x).toLocaleString('en-US'); }
  function plural(k, one, many) { return n(k) + ' ' + (k === 1 ? one : (many || one + 's')); }

  function rangeOf(key) {
    for (var i = 0; i < RANGES.length; i++) if (RANGES[i].key === key) return RANGES[i];
    return RANGES[0];
  }

  // ---- the search and its pills -------------------------------------------

  function isWord(t, word) { return !!t && t.k === 'IDENT' && String(t.v).toLowerCase() === word; }

  /*
   * The top-level terms of a search, as the pills show them. Walks the same
   * grammar the parser does (parseAnd, parseNot, parsePrimary) over the real
   * tokens, so a quoted value or a regex holding a space or a pipe stays one
   * term. A top-level `or` makes the whole filter one expression and so one
   * pill: it cannot be taken apart without changing what it means.
   */
  function splitTerms(src) {
    var toks = Q.tokenize(src);
    if (!toks || toks.error) return [];
    var out = [], i, depth = 0, hasOr = false, last = toks.length - 1;
    for (i = 0; i < toks.length; i++) {
      if (toks[i].k === 'LPAREN') depth++;
      else if (toks[i].k === 'RPAREN') depth--;
      else if (depth === 0 && isWord(toks[i], 'or')) hasOr = true;
    }
    function text(a, b) { return src.slice(toks[a].at, toks[b].at + toks[b].len); }
    function windowEnd(k) {
      var t = toks[k], a = toks[k + 1], b = toks[k + 2];
      if (isWord(t, 'last') && a && a.k === 'DUR') return k + 1;
      if (isWord(t, 'since') && a && a.k === 'TIME') return k + 1;
      if (isWord(t, 'between') && a && a.k === 'TIME' && b && b.k === 'TIME') return k + 2;
      if (isWord(t, 'by') && a && /^(arrival|stated)$/i.test(String(a.v))) return k + 1;
      return -1;
    }
    function closeOf(k) {
      for (var d = 0, m = k; m < last; m++) {
        if (toks[m].k === 'LPAREN') d++;
        else if (toks[m].k === 'RPAREN' && --d === 0) return m;
      }
      return last - 1;
    }
    function primaryEnd(k) {
      var t = toks[k], nx = toks[k + 1];
      if (t.k === 'LPAREN') return closeOf(k);
      if (t.k === 'IDENT' && isWord(nx, 'in') && toks[k + 2] && toks[k + 2].k === 'LPAREN') return closeOf(k + 2);
      if (t.k === 'IDENT' && nx && nx.k === 'OP') return Math.min(k + 2, last - 1);
      return k;
    }
    var windows = [];
    for (i = 0; i < last && toks[i].k !== 'PIPE';) {
      var we = windowEnd(i);
      if (we >= 0) {
        windows.push({ kind: isWord(toks[i], 'by') ? 'clock' : 'window', text: text(i, we) });
        i = we + 1;
        continue;
      }
      if (hasOr || isWord(toks[i], 'and')) { i++; continue; }
      var st = i;
      while (i < last && (isWord(toks[i], 'not') || (toks[i].k === 'IDENT' && toks[i].v === '-'))) i++;
      if (i >= last) break;
      var en = primaryEnd(i);
      out.push({ kind: 'term', text: text(st, en) });
      i = en + 1;
    }
    if (hasOr) {
      var expr = B.setClause(B.setClause(src, '', 'window'), '', 'clock').trim();
      if (expr) out.push({ kind: 'expr', text: expr });
    }
    return out.concat(windows);
  }

  // A query split at its first pipe by the real tokenizer.
  function splitPipe(src) {
    var toks = Q.tokenize(src);
    if (toks && !toks.error) {
      for (var i = 0; i < toks.length; i++) {
        if (toks[i].k === 'PIPE') return { head: src.slice(0, toks[i].at), tail: src.slice(toks[i].at) };
      }
    }
    return { head: src, tail: '' };
  }

  /*
   * The dashboard search, read once. Refuses what the dashboard cannot honour
   * and says why: a pipe stage (the dashboard counts rows, and stages run in
   * the Collector) and `by arrival` (every column is a stated-time span, the
   * same edges `between` uses). A window in the search replaces the picker's
   * preset, as a second window in the query bar replaces the first.
   */
  function scope(search, rangeKey) {
    var src = String(search == null ? '' : search).trim();
    var sc = { src: src, pills: [], filter: '', filterTerm: '', window: '', rg: rangeOf(rangeKey), error: null };
    if (!src) return sc;
    var ast = Q.parse(src);
    if (ast.error) { sc.error = ast; return sc; }
    if (ast.stages.length > 1) {
      var pipe = splitPipe(src).head.length;
      sc.error = { msg: 'the dashboard search filters, and stages run in the Collector', at: pipe, len: 1,
        hint: 'remove the | and what follows, or open Events to run it there.' };
      return sc;
    }
    if (ast.stages[0].clock) {
      sc.error = { msg: 'the dashboard counts by the stated clock', at: 0, len: src.length,
        hint: 'remove by ' + ast.stages[0].clock + ' here; it works in the Collector.' };
      return sc;
    }
    var parts = splitTerms(src);
    var terms = parts.filter(function (p) { return p.kind === 'term' || p.kind === 'expr'; });
    var wins = parts.filter(function (p) { return p.kind === 'window'; });
    var win = wins.length ? wins[wins.length - 1] : null;
    sc.pills = terms.concat(win ? [win] : []);
    sc.filter = terms.map(function (p) { return p.text; }).join(' ');
    sc.filterTerm = (terms.length === 1 && terms[0].kind === 'expr') ? '(' + sc.filter + ')' : sc.filter;
    if (win) {
      sc.window = win.text;
      sc.rg = { key: 'custom', label: win.text, clause: win.text, custom: true };
    }
    sc.src = sc.pills.map(function (p) { return p.text; }).join(' ');
    return sc;
  }

  /*
   * The search rebuilt from its pills, which is how a press or a removal
   * edits it. An `or` expression is bracketed once it has company, or a term
   * appended after `a or b` would bind to b alone.
   */
  function joinPills(pills) {
    var many = pills.filter(function (p) { return p.kind !== 'window'; }).length > 1;
    return pills.map(function (p) { return p.kind === 'expr' && many ? '(' + p.text + ')' : p.text; }).join(' ');
  }

  // The search with one more term, or a new window in place of the old one.
  function withTerm(sc, term) {
    var isWin = /^(between|last|since)\s/i.test(term);
    var keep = sc.pills.filter(function (p) { return isWin ? p.kind !== 'window' : true; });
    if (!isWin && keep.some(function (p) { return p.text === term; })) return sc.src;
    var terms = keep.filter(function (p) { return p.kind !== 'window'; });
    var wins = keep.filter(function (p) { return p.kind === 'window'; });
    var add = { kind: isWin ? 'window' : 'term', text: term };
    return joinPills(isWin ? terms.concat([add]) : terms.concat([add]).concat(wins));
  }

  function withoutPill(sc, i) {
    return joinPills(sc.pills.filter(function (p, k) { return k !== i; }));
  }

  // A panel's query: the dashboard filter first, then the panel's own terms,
  // the window last in the search stage, then the panel's stages.
  function compose(base, sc, win) {
    var p = splitPipe(String(base || '')), head = p.head.trim(), tail = p.tail.trim();
    if (sc.filterTerm) head = sc.filterTerm + (head ? ' ' + head : '');
    var q = tail ? (head ? head + ' ' + tail : tail) : head;
    var clause = win !== undefined ? win : sc.rg.clause;
    return clause ? B.setClause(q, clause, 'window') : q;
  }

  /*
   * A slot per entity, kept while it stays on screen. An entity already
   * holding a slot keeps it unless another on screen holds the same one; a
   * newcomer takes the first slot nobody on screen is using.
   */
  function assignSlots(reg, keys) {
    var used = {}, out = {};
    keys.forEach(function (k) {
      var s = reg[k];
      if (s !== undefined && !used[s]) { out[k] = s; used[s] = 1; }
    });
    keys.forEach(function (k) {
      if (out[k] !== undefined) return;
      for (var s = 0; s < SLOTS; s++) {
        if (!used[s]) { out[k] = s; used[s] = 1; reg[k] = s; break; }
      }
    });
    return out;
  }

  // ---- the model ----------------------------------------------------------
  // Named build, exported as model: `model` is already NS.model in this file.

  function build(w, opts) {
    opts = opts || {};
    var sc = opts.scope || scope(opts.search, opts.range);
    if (sc.error) sc = scope('', opts.range);
    var slots = opts.slots || {};
    ['app', 'role', 'host'].forEach(function (k) { slots[k] = slots[k] || {}; });
    var rg = sc.rg, off = w.tzOffsetMin || 0, from, to;
    if (rg.custom) {
      var win = Q.resolveWindow(w, Q.parse(rg.clause).stages[0].window, w.tEnd);
      from = Math.max(w.t0, win.from === null ? w.t0 : win.from);
      to = Math.min(w.tEnd, win.to === null ? w.tEnd : win.to);
      if (to < from) to = from;
    } else {
      to = w.tEnd;
      from = rg.ms ? Math.max(w.t0, to - rg.ms) : w.t0;
    }
    var span = Math.max(MIN, to - from);
    var binMin = BIN_STEPS[BIN_STEPS.length - 1];
    for (var bi = 0; bi < BIN_STEPS.length; bi++) {
      if (BIN_STEPS[bi] * MIN * 40 >= span) { binMin = BIN_STEPS[bi]; break; }
    }
    var bin = binMin * MIN;

    // Bins on the primary site's wall clock, so a column reads 14:15 to 14:30
    // and its zoom is exactly `between 14:15 14:30`.
    var firstBin = w.dayBase + Math.floor((from - w.dayBase) / bin) * bin;
    var nb = Math.max(1, Math.ceil((Math.max(to, from + 1) - firstBin) / bin));

    // Per-host facts, read once.
    var hostN = w.dict.host.list.length;
    var roleOf = new Int16Array(hostN).fill(-1), siteOf = new Int16Array(hostN).fill(-1);
    var roleIdx = {};
    model.ROLES.forEach(function (r, i) { roleIdx[r.key] = i; });
    for (var h = 0; h < hostN; h++) {
      var rec = w.hostAttr ? w.hostAttr[h] : null;
      if (rec) { roleOf[h] = roleIdx[rec.role] === undefined ? -1 : roleIdx[rec.role]; siteOf[h] = rec.siteIdx; }
    }
    function idsOf(tpls) {
      var out = {};
      tpls.forEach(function (t) { var id = t ? w.dict.msg.idOf(t.text) : -1; if (id >= 0) out[id] = 1; });
      return out;
    }
    var failIds = idsOf([model.TEMPLATES.sshFail, model.TEMPLATES.sshInvalid]);
    var okIds = idsOf([model.TEMPLATES.sshAccept]);

    // The scoped rows: the window alone, or the engine's own answer for the
    // filter, so a pill means here exactly what it means in the Collector.
    var rr = EI.timeRange(w, from, to), lo = rr[0], hi = rr[1];
    var rows = null, truncated = false;
    if (sc.filterTerm) {
      var fr = Q.run(w, Q.parse(compose('', sc)), { now: w.tEnd, limit: Infinity, deadline: 20000 });
      if (fr && !fr.error) { rows = fr.rows; truncated = !!fr.truncated; } else rows = new Int32Array(0);
    }

    var sevN = new Float64Array(8), bandN = new Float64Array(4);
    var bandBins = [0, 1, 2, 3].map(function () { return new Float64Array(nb); });
    var errByHost = new Float64Array(hostN), failByHost = new Float64Array(hostN);
    var errBins = new Float64Array(hostN * nb);
    var appN = new Float64Array(w.dict.app.list.length), roleN = new Float64Array(model.ROLES.length);
    var nSites = w.sites.length, siteN = new Float64Array(nSites), siteBins = [];
    for (var s = 0; s < nSites; s++) siteBins.push(new Float64Array(nb));
    var mins = Math.ceil(span / MIN), perMin = new Float64Array(mins);
    var total = 0, err = 0, fail = 0, okN = 0;

    function count(i) {
      var t = w.tStated[i], sev = w.sev[i], host = w.host[i];
      var k = Math.floor((t - firstBin) / bin);
      var inBin = k >= 0 && k < nb;
      total++;
      sevN[sev]++;
      var bd = bandOf(sev);
      bandN[bd]++;
      if (inBin) bandBins[bd][k]++;
      appN[w.app[i]]++;
      var m = Math.floor((t - from) / MIN);
      if (m >= 0 && m < mins) perMin[m]++;
      if (sev <= 3) {
        err++;
        errByHost[host]++;
        if (inBin) errBins[host * nb + k]++;
      }
      if (roleOf[host] >= 0) roleN[roleOf[host]]++;
      var si = siteOf[host];
      if (si >= 0) { siteN[si]++; if (inBin) siteBins[si][k]++; }
      var msg = w.msg[i];
      if (failIds[msg]) { fail++; failByHost[host]++; }
      else if (okIds[msg]) okN++;
    }
    var j;
    if (rows) for (j = 0; j < rows.length; j++) count(rows[j]);
    else for (j = lo; j < hi; j++) count(j);

    var peak = 0, peakAt = from;
    for (var mm = 0; mm < mins; mm++) if (perMin[mm] > peak) { peak = perMin[mm]; peakAt = from + mm * MIN; }

    function top(arr, label) {
      var out = [];
      for (var q = 0; q < arr.length; q++) if (arr[q] > 0) out.push({ id: q, label: label(q), n: arr[q] });
      out.sort(function (a, c) { return (c.n - a.n) || (a.label < c.label ? -1 : (a.label > c.label ? 1 : 0)); });
      return out;
    }
    var hostName = function (q) { return w.dict.host.get(q); };
    var failHosts = 0;
    for (h = 0; h < hostN; h++) if (failByHost[h] > 0) failHosts++;

    // A donut or a stacked chart: the top five of this view, each in its own
    // remembered slot, and Other for the rest, which is also a search.
    function share(list, field, keyOf, reg, extra) {
      var items = list.slice(0, SLOTS);
      var keys = items.map(keyOf);
      var map = assignSlots(reg, keys);
      var sum = 0;
      var out = items.map(function (x, k) {
        sum += x.n;
        var term = B.termFor(field, '=', keys[k]);
        var o = { key: keys[k], label: x.label, n: x.n, slot: map[keys[k]], pill: term,
          query: compose((extra ? extra + ' ' : '') + term, sc), id: x.id };
        return o;
      });
      var all = list.reduce(function (a, x) { return a + x.n; }, 0);
      var rest = (extra ? all : total) - sum;
      var notIn = keys.length ? 'not ' + field + ' in (' + keys.map(function (k) { return B.quoteValue(k); }).join(', ') + ')' : '';
      return { items: out, other: { n: rest, query: compose((extra ? extra + ' ' : '') + notIn, sc) },
        total: extra ? all : total };
    }

    var appList = top(appN, function (q) { return w.dict.app.get(q) || '(no app tag)'; });
    // Untagged messages are a group of their own, as they are in the printed
    // `count by app`: Cisco lines carry a mnemonic, not an app-name.
    var apps = share(appList, 'app', function (x) { return x.id === 0 ? '' : x.label; }, slots.app);
    var roles = share(top(roleN, function (q) { return model.ROLES[q].key; }), 'role',
      function (x) { return x.label; }, slots.role);
    roles.items.forEach(function (x) { x.sub = model.ROLES[x.id].label; });
    var errList = top(errByHost, hostName);
    var errHosts = share(errList, 'host', function (x) { return x.label; }, slots.host, 'severity<=err');

    // Latest errors and worse, newest first, read backwards from the end.
    // Eight, because cases.js never asks a Last question about a row the
    // unfiltered card shows: change the two together.
    var latest = [];
    function late(i) {
      if (w.sev[i] > 3 || latest.length >= LATEST) return;
      var fac = model.FACILITIES[w.fac[i]];
      latest.push({
        row: i, t: model.hhmmss(w.tStated[i], off), host: w.dict.host.get(w.host[i]),
        app: w.dict.app.get(w.app[i]) || '', sev: model.SEVERITIES[w.sev[i]].key,
        fac: fac ? fac.key : String(w.fac[i]), text: model.msgText(w, i)
      });
    }
    if (rows) for (j = rows.length - 1; j >= 0 && latest.length < LATEST; j--) late(rows[j]);
    else for (j = hi - 1; j >= lo && latest.length < LATEST; j--) late(j);

    // The two questions a search cannot answer come from the engine itself.
    // Silence asks about every device whatever the filter, because a filter
    // cannot make a device quiet; gap asks about the matched devices.
    var silence = Q.run(w, Q.parse('| silence ' + QUIET), { now: w.tEnd });
    var quietRows = (silence && !silence.error) ? silence.rows : [];
    var quietByStatus = {};
    quietRows.forEach(function (r) { quietByStatus[r[5]] = (quietByStatus[r[5]] || 0) + 1; });
    var gapQ = compose('| gap', sc);
    var gap = Q.run(w, Q.parse(gapQ), { now: w.tEnd });
    var holes = 0, missing = 0;
    if (gap && !gap.error) gap.rows.forEach(function (r) { holes += r[1]; missing += r[2]; });

    var inv = w.inventory || [];
    var sequenced = inv.filter(function (d) { return d.seq; }).length;
    function tallyDevices(field, labelOf) {
      var map = {}, order = [];
      inv.forEach(function (d) {
        var v = d[field];
        if (map[v] === undefined) { map[v] = 0; order.push(v); }
        map[v]++;
      });
      return order.map(function (v) { return { key: v, label: labelOf(v), n: map[v] }; })
        .sort(function (a, c) { return c.n - a.n; });
    }

    var bins = [];
    for (var b = 0; b < nb; b++) {
      var bf = Math.max(from, firstBin + b * bin), bt = Math.min(Math.max(to, from), firstBin + (b + 1) * bin);
      var a = model.hhmm(bf, off), c = model.hhmm(bt, off), clause = 'between ' + a + ' ' + c;
      var x = { from: bf, to: bt, a: a, b: c, pill: clause, query: compose('', sc, clause), total: 0, bands: [], hosts: [] };
      for (var bd = 0; bd < 4; bd++) { x.bands.push(bandBins[bd][b]); x.total += bandBins[bd][b]; }
      var hsum = 0;
      errHosts.items.forEach(function (it) { var v = errBins[it.id * nb + b]; x.hosts.push(v); hsum += v; });
      x.err = bandBins[0][b];
      x.hostOther = x.err - hsum;
      bins.push(x);
    }
    errHosts.items.forEach(function (it) { it.bins = bins.map(function (x, k) { return x.hosts[k]; }); });

    var sitesOut = w.sites.map(function (st, k) {
      var term = B.termFor('site', '=', st.name);
      return { name: st.name, tag: st.tag, total: siteN[k], bins: Array.prototype.slice.call(siteBins[k]),
        pill: term, query: compose(term, sc) };
    }).sort(function (p, q) { return q.total - p.total; });

    return {
      scope: sc, range: rg, from: from, to: to, binMin: binMin, off: off, truncated: truncated,
      header: {
        org: w.org.name, tier: w.tier.name, devices: inv.length, sites: w.sites.length,
        window: model.hhmm(w.t0, off) + ' to ' + model.hhmm(w.tEnd, off), tz: w.sites[0].tzLabel,
        span: model.hhmm(from, off) + ' to ' + model.hhmm(Math.max(to, from), off), code: w.code
      },
      tiles: {
        total: { n: total, perMin: total / Math.max(1, span / MIN), peak: peak, peakAt: model.hhmm(peakAt, off), query: compose('', sc) },
        err: { n: err, pct: total ? 100 * err / total : 0, query: compose('severity<=err', sc) },
        fail: { n: fail, hosts: failHosts, query: compose(AUTH_RE, sc) },
        ok: { n: okN, query: compose(OK_RE, sc) },
        quiet: { n: quietRows.length, of: inv.length, byStatus: quietByStatus, query: '| silence ' + QUIET },
        gap: { holes: holes, missing: missing, hosts: gap && !gap.error ? gap.rows.length : 0,
          sequenced: sequenced, query: gapQ }
      },
      bands: BANDS.map(function (bd, k) {
        return { key: bd.key, label: bd.label, cls: bd.cls, n: bandN[k], pill: bd.term, query: compose(bd.term, sc) };
      }),
      bins: bins,
      severities: model.SEVERITIES.map(function (sv) {
        var term = B.termFor('severity', '=', sv.key);
        return { key: sv.key, num: sv.num, label: sv.label, n: sevN[sv.num], pill: term, query: compose(term, sc) };
      }),
      apps: apps,
      roles: roles,
      errHosts: errHosts,
      failHosts: top(failByHost, hostName).slice(0, TOP).map(function (x) {
        var term = B.termFor('host', '=', x.label);
        return { label: x.label, n: x.n, pill: term, query: compose(AUTH_RE + ' ' + term, sc) };
      }),
      sites: sitesOut,
      health: {
        inventory: inv.length, quiet: quietRows.length, sequenced: sequenced,
        formats: tallyDevices('fmt', function (v) { return model.FORMATS[v].label; })
          .map(function (x) { x.filter = 'fmt=' + model.FORMATS[x.key].key; return x; }),
        transports: tallyDevices('transport', function (v) {
          var tr = model.TRANSPORTS.filter(function (z) { return z.key === v; })[0];
          return tr ? tr.label : v;
        }).map(function (x) { x.filter = 'transport=' + x.key; return x; })
      },
      latest: latest,
      queries: {
        events: compose('', sc),
        volume: compose('| rate ' + binMin + 'm', sc),
        severity: compose('| count by severity', sc),
        apps: compose('| count by app | sort desc | head ' + SLOTS, sc),
        roles: compose('| count by role | sort desc | head ' + SLOTS, sc),
        errHosts: compose('severity<=err | count by host | sort desc | head ' + SLOTS, sc),
        failHosts: compose(AUTH_RE + ' | count by host | sort desc | head ' + TOP, sc),
        sites: compose('| count by site', sc),
        latest: compose('severity<=err', sc)
      }
    };
  }

  // ---- drawing helpers ----------------------------------------------------

  function el(tag, cls, text) { return R.el(tag, cls, text); }

  function svg(tag, attrs, text) {
    var e = document.createElementNS(SVGNS, tag);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = String(text);
    return e;
  }

  function button(cls, text, attrs) {
    var b = el('button', cls, text);
    b.type = 'button';
    for (var k in attrs || {}) if (Object.prototype.hasOwnProperty.call(attrs, k)) b.setAttribute(k, attrs[k]);
    return b;
  }

  // A small line icon, drawn rather than fetched: open, list, search, clock.
  function icon(kind) {
    var s = svg('svg', { 'class': 'fh-dash-ico', viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' });
    var d = {
      open: 'M9 2h5v5M14 2 7.5 8.5M12 9.5V14H2V4h4.5',
      list: 'M5 4h9M5 8h9M5 12h9M2 4h.01M2 8h.01M2 12h.01',
      search: 'M7 12.5a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11zM11 11l3.5 3.5',
      clock: 'M8 14.5a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13zM8 4.5V8l2.5 1.5'
    }[kind];
    s.appendChild(svg('path', { d: d }));
    return s;
  }

  // Whole-number ticks on a clean step, at most four above zero, so every
  // gridline lands on a count that can happen. Nightshift's, unchanged.
  function ticks(v) {
    var step = 1, k = 0;
    while (Math.ceil(Math.max(v, 1) / step) > 4) step = [1, 2, 5][(++k) % 3] * Math.pow(10, Math.floor(k / 3));
    var top = Math.max(step, Math.ceil(Math.max(v, 1) / step) * step), out = [];
    for (var t = 0; t <= top; t += step) out.push(t);
    return out;
  }

  // A column segment, square at the baseline, a 4px rounded top when it is
  // the data end of its column.
  function seg(x, y, w, h, top, cls) {
    if (h <= 0) return null;
    if (!top) return svg('rect', { 'class': cls, x: x, y: y, width: w, height: h });
    var r = Math.min(4, w / 2, h);
    return svg('path', { 'class': cls, d: 'M' + x + ',' + (y + h) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
      'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + h) + 'Z' });
  }

  /*
   * Stacked columns over time. `layers` stack bottom up, each read from a
   * column by `get`. Drawn at the width it is shown at (ui.js measures the
   * box), so axis text stays 11px. Every column has a full-height hit target
   * carrying its tip; pressing it zooms the dashboard to that span by writing
   * its `between` into the search, as a histogram brush does in Wazuh.
   */
  function columns(m, layers, opts) {
    var W = Math.max(260, Math.min(1400, Math.round(opts.width || 640))), H = 210, L = 46, Rp = 8, T = 10, Bt = 38;
    var pw = W - L - Rp, ph = H - T - Bt, nb = m.bins.length, band = pw / nb;
    var cw = Math.max(2, Math.min(18, band - 2));
    var totals = m.bins.map(function (b) { return layers.reduce(function (s, ly) { return s + ly.get(b); }, 0); });
    var tk = ticks(Math.max.apply(null, totals.concat([0]))), max = tk[tk.length - 1];
    var y = function (v) { return T + ph - (v / max) * ph; };
    var root = svg('svg', { 'class': 'fh-dash-svg', width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img',
      'aria-label': opts.label });
    tk.forEach(function (v) {
      root.appendChild(svg('line', { 'class': 'fh-dash-gline', x1: L, x2: W - Rp, y1: y(v), y2: y(v) }));
      root.appendChild(svg('text', { 'class': 'fh-dash-axis', x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, n(v)));
    });
    m.bins.forEach(function (b, i) {
      var x = L + i * band + (band - cw) / 2, base = T + ph;
      var present = layers.filter(function (ly) { return ly.get(b) > 0; });
      present.forEach(function (ly, k) {
        var h = (ly.get(b) / max) * ph, isTop = k === present.length - 1;
        // A 2px surface gap above every segment but the top one keeps stacked
        // segments apart without drawing a border.
        var node = seg(x, base - h, cw, Math.max(1, h - (isTop ? 0 : 2)), isTop, ly.cls);
        if (node) root.appendChild(node);
        base -= h;
      });
    });
    // Time labels at whole hours, thinned when they would touch.
    var spanH = (m.to - m.from) / 3600000, step = 60 * MIN;
    if (spanH <= 1.01) step = 15 * MIN;
    if (spanH <= 0.26) step = 5 * MIN;
    var every = 1;
    while ((pw / Math.max(1, (m.to - m.from) / (step * every))) < 46) every++;
    var first = m.bins[0].from, lastT = m.bins[nb - 1].to;
    var xOf = function (t) { return L + ((t - first) / Math.max(1, lastT - first)) * pw; };
    for (var t = Math.ceil(m.from / step) * step, c = 0; t <= m.to; t += step, c++) {
      if (c % every) continue;
      var lx = xOf(t), anchor = lx > W - Rp - 18 ? 'end' : (lx < L + 18 ? 'start' : 'middle');
      root.appendChild(svg('text', { 'class': 'fh-dash-axis', x: anchor === 'end' ? W - 2 : lx, y: T + ph + 16, 'text-anchor': anchor },
        model.hhmm(t, m.off)));
    }
    // The axis title says what a column is, as Wazuh's "timestamp per 30 minutes" does.
    root.appendChild(svg('text', { 'class': 'fh-dash-atitle', x: L + pw / 2, y: H - 4, 'text-anchor': 'middle' },
      'time, per ' + m.binMin + ' minute' + (m.binMin === 1 ? '' : 's')));
    root.appendChild(svg('line', { 'class': 'fh-dash-base', x1: L, x2: W - Rp, y1: T + ph, y2: T + ph }));
    m.bins.forEach(function (b, i) {
      var tip = b.a + ' to ' + b.b + ': ' + opts.tip(b) + '. Press to zoom the dashboard to this span.';
      var hit = svg('rect', { 'class': 'fh-dash-hit', x: L + i * band, y: T, width: band, height: ph, tabindex: '0',
        'data-tip': tip, 'data-dash-pill': b.pill, role: 'button', 'aria-label': tip });
      hit.appendChild(svg('title', {}, tip));
      root.appendChild(hit);
    });
    return root;
  }

  /*
   * A donut for share at a glance, at most five slots and Other, with the
   * total in its hole. Segments keep a 2px surface gap and each is a hit
   * target that filters the dashboard; Other carries its count but no term,
   * because "everything but these five" is not a filter anyone reaches for.
   */
  function donut(sh, label, unit) {
    var S = 176, cx = S / 2, cy = S / 2, ro = 80, ri = 52;
    var root = svg('svg', { 'class': 'fh-dash-donut', viewBox: '0 0 ' + S + ' ' + S, width: S, height: S, role: 'img',
      'aria-label': label });
    var parts = sh.items.map(function (x) {
      return { n: x.n, cls: 'fh-dash-k' + x.slot, tip: x.label + ': ' + n(x.n) + ' ' + unit + ', ' + pct(x.n, sh.total), pill: x.pill };
    });
    if (sh.other.n > 0) parts.push({ n: sh.other.n, cls: 'fh-dash-k-other', tip: 'Other: ' + n(sh.other.n) + ' ' + unit + ', ' + pct(sh.other.n, sh.total) });
    var sum = parts.reduce(function (a, p) { return a + p.n; }, 0);
    if (!sum) {
      root.appendChild(svg('circle', { 'class': 'fh-dash-ring-empty', cx: cx, cy: cy, r: (ro + ri) / 2, 'stroke-width': ro - ri }));
    } else {
      var a0 = -Math.PI / 2;
      parts.forEach(function (p) {
        var a1 = a0 + (p.n / sum) * Math.PI * 2;
        var d;
        if (p.n === sum) {
          // One part is the whole ring: two half arcs, since one arc cannot close.
          d = ring(cx, cy, ro, ri, -Math.PI / 2, Math.PI / 2) + ring(cx, cy, ro, ri, Math.PI / 2, Math.PI * 1.5);
        } else d = ring(cx, cy, ro, ri, a0, a1);
        var attrs = { 'class': 'fh-dash-seg ' + p.cls, d: d, 'data-tip': p.tip };
        if (p.pill) {
          attrs['data-dash-pill'] = p.pill; attrs.tabindex = '0'; attrs.role = 'button';
          attrs['aria-label'] = p.tip + '. Press to filter the dashboard to ' + p.pill;
        }
        var node = svg('path', attrs);
        node.appendChild(svg('title', {}, p.tip));
        root.appendChild(node);
        a0 = a1;
      });
    }
    root.appendChild(svg('text', { 'class': 'fh-dash-dtotal', x: cx, y: cy + 2, 'text-anchor': 'middle' }, n(sh.total)));
    root.appendChild(svg('text', { 'class': 'fh-dash-dunit', x: cx, y: cy + 20, 'text-anchor': 'middle' }, unit));
    return root;
  }
  function ring(cx, cy, ro, ri, a0, a1) {
    var big = (a1 - a0) > Math.PI ? 1 : 0;
    function pt(r, a) { return (cx + r * Math.cos(a)).toFixed(2) + ',' + (cy + r * Math.sin(a)).toFixed(2); }
    return 'M' + pt(ro, a0) + 'A' + ro + ',' + ro + ' 0 ' + big + ' 1 ' + pt(ro, a1) +
      'L' + pt(ri, a1) + 'A' + ri + ',' + ri + ' 0 ' + big + ' 0 ' + pt(ri, a0) + 'Z';
  }
  function pct(v, of) { return of ? (100 * v / of).toFixed(v / of < 0.1 ? 1 : 0) + '%' : '0%'; }

  /*
   * The legend at the right of a chart, Wazuh's place for it: a key that
   * mirrors the mark, the label, and the value, so no number needs a hover.
   * An entry with a term is a button that writes it into the search.
   */
  function legend(entries) {
    var ul = el('ul', 'fh-dash-legend');
    entries.forEach(function (e) {
      var li = el('li');
      var inner = e.pill
        ? button('fh-dash-li fh-dash-act', null, { 'data-dash-pill': e.pill, title: 'Filter the dashboard: ' + e.pill })
        : el('span', 'fh-dash-li');
      inner.appendChild(el('i', 'fh-dash-key ' + e.cls));
      var lab = el('span', 'fh-dash-llabel', e.label);
      if (e.sub) { lab.appendChild(document.createTextNode(' ')); lab.appendChild(el('span', 'fh-dash-bsub', e.sub)); }
      inner.appendChild(lab);
      inner.appendChild(el('span', 'fh-dash-lval', n(e.n)));
      li.appendChild(inner);
      ul.appendChild(li);
    });
    return ul;
  }

  /*
   * A site's events a minute in each bin, rather than the raw count, so a
   * short last bin still reads at its true rate. Each sparkline has its own
   * scale, so read its shape, which the panel says in words.
   */
  function sparkline(m, site) {
    var W = 180, H = 34, P = 5, nb = site.bins.length;
    var vals = site.bins.map(function (v, i) {
      var mins = (m.bins[i].to - m.bins[i].from) / MIN;
      return mins > 0 ? v / mins : 0;
    });
    var max = Math.max.apply(null, vals.concat([1]));
    var xOf = function (i) { return P + (i + 0.5) * ((W - 2 * P) / nb); };
    var yOf = function (v) { return H - P - (v / max) * (H - 2 * P); };
    var root = svg('svg', { 'class': 'fh-dash-spark', viewBox: '0 0 ' + W + ' ' + H, role: 'img',
      'aria-label': site.name + ', messages a minute in each ' + m.binMin + ' minute step' });
    if (nb > 1) {
      var line = vals.map(function (v, i) { return (i ? 'L' : 'M') + xOf(i).toFixed(1) + ',' + yOf(v).toFixed(1); }).join('');
      root.appendChild(svg('path', { 'class': 'fh-dash-wash', d: line + 'L' + xOf(nb - 1).toFixed(1) + ',' + (H - P) +
        'L' + xOf(0).toFixed(1) + ',' + (H - P) + 'Z' }));
      root.appendChild(svg('path', { 'class': 'fh-dash-line', d: line }));
    }
    root.appendChild(svg('circle', { 'class': 'fh-dash-dot', cx: xOf(nb - 1).toFixed(1), cy: yOf(vals[nb - 1]).toFixed(1), r: 4 }));
    var band = (W - 2 * P) / nb;
    vals.forEach(function (v, i) {
      var tip = site.name + ', ' + m.bins[i].a + ' to ' + m.bins[i].b + ': ' + plural(site.bins[i], 'message') +
        ', ' + n(v) + ' a minute';
      var hit = svg('rect', { 'class': 'fh-dash-hit fh-dash-hit-quiet', x: P + i * band, y: 0, width: band, height: H, 'data-tip': tip });
      hit.appendChild(svg('title', {}, tip));
      root.appendChild(hit);
    });
    return root;
  }

  // A labelled bar list: one series, one colour, the value at the tip, every
  // row a button that writes its term into the search.
  function bars(rows, empty) {
    if (!rows.length) return el('p', 'fh-dash-empty', empty);
    var max = Math.max.apply(null, rows.map(function (r) { return r.n; }).concat([1]));
    var box = el('div', 'fh-dash-bars');
    rows.forEach(function (r) {
      var b = button('fh-dash-bar fh-dash-act', null, { 'data-dash-pill': r.pill, title: 'Filter the dashboard: ' + r.pill });
      var lab = el('span', 'fh-dash-blabel', r.label);
      if (r.sub) { lab.appendChild(document.createTextNode(' ')); lab.appendChild(el('span', 'fh-dash-bsub', r.sub)); }
      b.appendChild(lab);
      var track = el('span', 'fh-dash-btrack'), fill = el('span', 'fh-dash-bfill');
      fill.style.width = (r.n ? Math.max(2, Math.round(100 * r.n / max)) : 0) + '%';
      track.appendChild(fill);
      b.appendChild(track);
      b.appendChild(el('span', 'fh-dash-bval', n(r.n)));
      box.appendChild(b);
    });
    return box;
  }

  /*
   * A panel, Wazuh's shape: the title at the top left and its search one
   * press away at the top right; the chart with its legend at the right;
   * and at the foot the table toggle and the search printed in full. That
   * printed line is the lesson: the panel is nothing but its answer.
   */
  function panel(title, opts) {
    var c = el('section', 'fh-dash-card ' + (opts.span || 'fh-dash-s4'));
    var head = el('div', 'fh-dash-chead');
    head.appendChild(el('h3', 'fh-dash-ctitle', title));
    if (opts.query !== undefined) {
      var open = button('fh-dash-copen fh-dash-act', null, { 'data-dash-query': opts.query,
        title: 'Open this panel\'s search in the Collector', 'aria-label': 'Open the ' + title + ' search in the Collector' });
      open.appendChild(icon('open'));
      head.appendChild(open);
    }
    c.appendChild(head);
    if (opts.sub) c.appendChild(el('div', 'fh-dash-csub', opts.sub));
    var body = el('div', 'fh-dash-cbody' + (opts.side ? ' fh-dash-cside' : ''));
    c.appendChild(body);
    c.body = body;
    c.foot = function (query, table) {
      if (table && table.open) c.appendChild(table.node);
      var f = el('div', 'fh-dash-foot');
      if (table) {
        var tb = button('fh-dash-tbtn fh-dash-act', null, { 'data-dash-table': table.key,
          'aria-expanded': table.open ? 'true' : 'false', title: table.open ? 'Hide the table' : 'Show as a table',
          'aria-label': (table.open ? 'Hide' : 'Show') + ' the ' + title + ' table' });
        tb.appendChild(icon('list'));
        f.appendChild(tb);
      }
      var q = button('fh-dash-q fh-dash-act', null, { 'data-dash-query': query, title: 'Open this search in the Collector' });
      q.appendChild(el('span', 'fh-dash-qlabel', 'Search'));
      q.appendChild(el('code', null, query || '(everything)'));
      f.appendChild(q);
      c.appendChild(f);
    };
    return c;
  }

  function tableNode(head, rows) {
    var wrap = el('div', 'fh-dash-table');
    var t = el('table'), th = el('thead'), tr = el('tr');
    head.forEach(function (h) { tr.appendChild(el('th', null, h)); });
    th.appendChild(tr); t.appendChild(th);
    var tb = el('tbody');
    rows.forEach(function (r) {
      var row = el('tr');
      r.forEach(function (c) { row.appendChild(el('td', null, c)); });
      tb.appendChild(row);
    });
    t.appendChild(tb); wrap.appendChild(t);
    return wrap;
  }

  // A counter in the strip: label, the figure, one line of context. Status
  // colour on a figure only where the label says what is bad about it.
  function counter(label, value, unit, sub, query, tone) {
    var t = button('fh-dash-counter fh-dash-act', null, { 'data-dash-query': query,
      title: 'Open in the Collector: ' + (query || 'everything') });
    t.appendChild(el('span', 'fh-dash-klabel', label));
    var v = el('span', 'fh-dash-kvalue' + (tone ? ' fh-dash-tone-' + tone : ''), value);
    if (unit) v.appendChild(el('span', 'fh-dash-unit', unit));
    t.appendChild(v);
    t.appendChild(el('span', 'fh-dash-ksub', sub));
    return t;
  }

  // ---- render -------------------------------------------------------------

  function render(m, opts) {
    opts = opts || {};
    var tables = opts.tables || {};
    var wrap = el('div', 'fh-dash-wrap'), h = m.header, t = m.tiles, sc = m.scope;

    // Tabs, as Wazuh's: this page, and Events, which is the Collector on the
    // same search.
    var top = el('div', 'fh-dash-top');
    var tabs = el('div', 'fh-dash-tabs');
    tabs.setAttribute('role', 'tablist');
    var t1 = el('span', 'fh-dash-tab on', 'Dashboard');
    t1.setAttribute('role', 'tab');
    t1.setAttribute('aria-selected', 'true');
    tabs.appendChild(t1);
    tabs.appendChild(button('fh-dash-tab fh-dash-act', 'Events', { role: 'tab', 'aria-selected': 'false',
      'data-dash-query': m.queries.events, title: 'Open these messages in the Collector: ' + (m.queries.events || 'everything') }));
    top.appendChild(tabs);
    var who = el('div', 'fh-dash-who');
    who.appendChild(el('span', 'fh-dash-org', h.org));
    who.appendChild(el('span', 'fh-dash-meta', h.tier + ' tier, ' + plural(h.devices, 'device') + ' at ' +
      plural(h.sites, 'site') + ', ' + h.window + ' ' + h.tz));
    top.appendChild(who);
    wrap.appendChild(top);

    // The search row: the box, the time picker, and Update.
    var row = el('div', 'fh-dash-searchrow');
    row.id = 'fh-dash-searchrow';
    var box = el('label', 'fh-dash-sbox');
    box.appendChild(icon('search'));
    var input = el('input', 'fh-dash-sinput');
    input.id = 'fh-dash-search';
    input.type = 'text';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Dashboard search, in the query language. It scopes every panel.');
    input.placeholder = 'Search every panel, in the query language: ' +
      (m.sites.length > 1 ? m.sites[m.sites.length - 1].pill + ' ' : '') + 'severity<=warning';
    input.value = opts.draft !== undefined && opts.draft !== null ? opts.draft : sc.src;
    box.appendChild(input);
    box.appendChild(el('span', 'fh-dash-lang', 'Query'));
    row.appendChild(box);
    var when = el('label', 'fh-dash-when');
    when.appendChild(icon('clock'));
    var sel = el('select', 'fh-dash-range');
    sel.id = 'fh-dash-range';
    sel.setAttribute('aria-label', 'Time range for every panel');
    if (m.range.custom) {
      var oc = el('option', null, m.range.label);
      oc.value = 'custom';
      oc.selected = true;
      sel.appendChild(oc);
    }
    RANGES.forEach(function (r) {
      var o = el('option', null, r.label);
      o.value = r.key;
      if (!m.range.custom && r.key === m.range.key) o.selected = true;
      sel.appendChild(o);
    });
    when.appendChild(sel);
    when.appendChild(el('span', 'fh-dash-dates', m.header.span));
    row.appendChild(when);
    var dirty = opts.draft !== undefined && opts.draft !== null && opts.draft.trim() !== sc.src;
    row.appendChild(button('fh-btn fh-dash-update' + (dirty ? ' fh-btn-primary' : ''), dirty ? 'Update' : 'Refresh',
      { 'data-dash-update': '1', title: dirty ? 'Apply the search to every panel' : 'Count again' }));
    wrap.appendChild(row);

    if (opts.error) {
      var er = el('div', 'fh-dash-err');
      er.setAttribute('role', 'alert');
      er.appendChild(document.createTextNode(opts.error.msg + (opts.error.hint ? '. ' + opts.error.hint : '')));
      wrap.appendChild(er);
    }

    // The pills: the search's own terms, each removable, and Add filter.
    var pills = el('div', 'fh-dash-pills');
    sc.pills.forEach(function (p, i) {
      var pl = el('span', 'fh-dash-pill' + (p.kind === 'window' ? ' fh-dash-pill-when' : ''));
      pl.appendChild(el('code', null, p.text));
      pl.appendChild(button('fh-dash-unpill', '×', { 'data-dash-unpill': String(i),
        'aria-label': 'Remove the filter ' + p.text, title: 'Remove ' + p.text }));
      pills.appendChild(pl);
    });
    pills.appendChild(button('fh-dash-addf fh-dash-act', '+ Add filter', { 'data-dash-addfilter': '1',
      'aria-expanded': 'false', title: 'Build a term with the filter builder and add it to the search' }));
    if (!sc.pills.length) pills.appendChild(el('span', 'fh-dash-phint', 'Press a bar, a legend entry or a donut segment to filter by it.'));
    wrap.appendChild(pills);

    if (m.truncated) {
      wrap.appendChild(el('div', 'fh-dash-err', 'This search stopped at the time limit, so the counts below are incomplete.'));
    }

    // The counters, Wazuh's strip of figures.
    var strip = el('div', 'fh-dash-counters');
    strip.appendChild(counter('Messages', n(t.total.n), null,
      n(t.total.perMin) + ' a minute, peak ' + n(t.total.peak) + ' at ' + t.total.peakAt, t.total.query, 'accent'));
    strip.appendChild(counter('Errors and worse', n(t.err.n), null,
      t.err.n ? t.err.pct.toFixed(t.err.pct < 1 ? 2 : 1) + '% of messages, err to emerg' : 'nothing at err or worse',
      t.err.query, t.err.n ? 'bad' : ''));
    strip.appendChild(counter('Authentication failures', n(t.fail.n), null,
      t.fail.n ? 'failed or invalid logins on ' + plural(t.fail.hosts, 'host') : 'no failed logins', t.fail.query, t.fail.n ? 'bad' : ''));
    strip.appendChild(counter('Authentication successes', n(t.ok.n), null, 'accepted SSH sign-ins', t.ok.query, 'accent'));
    var qs = [];
    Object.keys(t.quiet.byStatus).sort().forEach(function (k) { qs.push(t.quiet.byStatus[k] + ' ' + k); });
    strip.appendChild(counter('Quiet devices', n(t.quiet.n), ' of ' + n(t.quiet.of),
      t.quiet.n ? 'every device, nothing for ' + QUIET + ': ' + qs.join(', ') : 'every device heard in the last ' + QUIET, t.quiet.query, ''));
    strip.appendChild(counter('Missing messages', n(t.gap.missing), null,
      t.gap.sequenced ? (t.gap.holes ? plural(t.gap.holes, 'sequence gap') + ' on ' + plural(t.gap.hosts, 'device')
        : 'no gaps in ' + plural(t.gap.sequenced, 'sequenced device'))
        : 'no device here sends sequence numbers', t.gap.query, t.gap.missing ? 'bad' : ''));
    wrap.appendChild(strip);

    var grid = el('div', 'fh-dash-grid');
    var cw = opts.chartW;

    // Messages by severity over time, Wazuh's "alerts level evolution".
    var p1 = panel('Messages by severity', { span: 'fh-dash-s8', side: true, query: m.queries.volume,
      sub: 'Per ' + m.binMin + ' minutes, err and worse at the baseline. Press a column to zoom to it.' });
    var box1 = el('div', 'fh-dash-chartbox');
    box1.appendChild(columns(m, m.bands.map(function (bd, k) {
      return { cls: bd.cls, get: function (b) { return b.bands[k]; } };
    }), {
      width: cw, label: 'Messages per ' + m.binMin + ' minutes by severity band, ' + n(t.total.n) + ' in all',
      tip: function (b) {
        return b.total ? m.bands.map(function (bd, k) { return n(b.bands[k]) + ' ' + bd.label; }).join(', ') : 'no messages';
      }
    }));
    p1.body.appendChild(box1);
    p1.body.appendChild(legend(m.bands.map(function (bd) { return { cls: bd.cls, label: bd.label, n: bd.n, pill: bd.pill }; })));
    p1.foot(m.queries.volume, { key: 'volume', open: !!tables.volume,
      node: tableNode(['From', 'To'].concat(m.bands.map(function (bd) { return bd.label; })).concat(['All']),
        m.bins.map(function (b) { return [b.a, b.b].concat(b.bands.map(function (v) { return n(v); })).concat([n(b.total)]); })) });
    grid.appendChild(p1);

    // Top apps, Wazuh's donut beside the histogram.
    function donutPanel(title, sh, unit, query, sub, span) {
      var p = panel(title, { span: span || 'fh-dash-s4', side: true, query: query, sub: sub });
      if (!sh.total) {
        p.body.appendChild(el('p', 'fh-dash-empty', 'No messages in this range.'));
      } else {
        p.body.appendChild(donut(sh, title + ', ' + n(sh.total) + ' ' + unit, unit));
        var entries = sh.items.map(function (x) {
          return { cls: 'fh-dash-k' + x.slot, label: x.label, sub: x.sub, n: x.n, pill: x.pill };
        });
        if (sh.other.n > 0) entries.push({ cls: 'fh-dash-k-other', label: 'Other', n: sh.other.n });
        p.body.appendChild(legend(entries));
      }
      p.foot(query);
      return p;
    }
    grid.appendChild(donutPanel('Top apps', m.apps, 'messages', m.queries.apps,
      'By the app-name or tag on each message.'));

    grid.appendChild(donutPanel('Volume by role', m.roles, 'messages', m.queries.roles,
      'Which kinds of device are doing the talking.'));

    // Errors and worse over time, five hosts, Wazuh's "alerts evolution, top 5 agents".
    var eh = m.errHosts;
    var p4 = panel('Errors and worse, top 5 hosts', { span: 'fh-dash-s8', side: true, query: m.queries.errHosts,
      sub: 'A loud host is a lead, not a verdict: check who else spoke at the same time.' });
    if (!eh.total) {
      p4.body.appendChild(el('p', 'fh-dash-empty', 'No errors in this range.'));
    } else {
      var box4 = el('div', 'fh-dash-chartbox');
      var layers = eh.items.map(function (it, k) {
        return { cls: 'fh-dash-k' + it.slot, get: function (b) { return b.hosts[k]; } };
      });
      layers.push({ cls: 'fh-dash-k-other', get: function (b) { return b.hostOther; } });
      box4.appendChild(columns(m, layers, {
        width: cw, label: 'Errors and worse per ' + m.binMin + ' minutes, by host, ' + n(eh.total) + ' in all',
        tip: function (b) {
          if (!b.err) return 'no errors';
          var parts = eh.items.map(function (it, k) { return b.hosts[k] ? n(b.hosts[k]) + ' ' + it.label : ''; })
            .filter(function (x) { return x; });
          if (b.hostOther) parts.push(n(b.hostOther) + ' other hosts');
          return parts.join(', ');
        }
      }));
      p4.body.appendChild(box4);
      var e4 = eh.items.map(function (it) { return { cls: 'fh-dash-k' + it.slot, label: it.label, n: it.n, pill: it.pill }; });
      if (eh.other.n > 0) e4.push({ cls: 'fh-dash-k-other', label: 'Other hosts', n: eh.other.n });
      p4.body.appendChild(legend(e4));
    }
    p4.foot(m.queries.errHosts, eh.total ? { key: 'hosts', open: !!tables.hosts,
      node: tableNode(['From', 'To'].concat(eh.items.map(function (it) { return it.label; })).concat(['Other']),
        m.bins.map(function (b) { return [b.a, b.b].concat(b.hosts.map(function (v) { return n(v); })).concat([n(b.hostOther)]); })) } : null);
    grid.appendChild(p4);

    // The severity ladder, all eight, zeros included, because the ladder is the lesson.
    var p5 = panel('Severity', { query: m.queries.severity,
      sub: 'Lower is more severe: emerg is 0 and debug is 7, so severity<=err means err and worse.' });
    p5.body.appendChild(bars(m.severities.map(function (s) {
      return { label: s.key, sub: s.num + ', ' + s.label, n: s.n, pill: s.pill };
    }), 'No messages in this range.'));
    p5.foot(m.queries.severity);
    grid.appendChild(p5);

    var p6 = panel('Authentication failures, by host', { query: m.queries.failHosts,
      sub: 'Failed passwords and invalid users, by the host that logged them.' });
    p6.body.appendChild(bars(m.failHosts, 'No failed logins in this range.'));
    p6.foot(m.queries.failHosts);
    grid.appendChild(p6);

    // Log source health: the inventory side, which the device filter speaks.
    // Three groups, which sit side by side when the panel has the width.
    var p7 = panel('Log source health', { span: 'fh-dash-s4 fh-dash-hl',
      sub: 'What the collector can and cannot vouch for. Press a row to filter the device list.' });
    var hl = el('div', 'fh-dash-health'), grp = null;
    function group(head) {
      grp = el('div', 'fh-dash-hgroup');
      if (head) grp.appendChild(el('div', 'fh-dash-hhead', head));
      hl.appendChild(grp);
    }
    function hrow(label, value, attrs) {
      var b = button('fh-dash-hrow fh-dash-act', null, attrs);
      b.appendChild(el('span', null, label));
      b.appendChild(el('span', 'fh-dash-hval', value));
      grp.appendChild(b);
    }
    var hh = m.health;
    group('');
    hrow('Heard in the last ' + QUIET, n(hh.inventory - hh.quiet) + ' of ' + n(hh.inventory),
      { 'data-dash-query': '| silence ' + QUIET, title: 'Open | silence ' + QUIET + ' in the Collector' });
    hrow('Sending sequence numbers', n(hh.sequenced) + ' of ' + n(hh.inventory),
      { 'data-dash-query': m.tiles.gap.query, title: 'Only these can prove a loss. Open ' + m.tiles.gap.query });
    group('Wire format');
    hh.formats.forEach(function (f) { hrow(f.label, n(f.n), { 'data-dash-devfilter': f.filter, title: 'Filter the devices: ' + f.filter }); });
    group('Transport');
    hh.transports.forEach(function (f) {
      hrow(f.label + (f.key === 'udp514' ? ', no retransmit' : ''), n(f.n),
        { 'data-dash-devfilter': f.filter, title: 'Filter the devices: ' + f.filter });
    });
    p7.body.appendChild(hl);
    grid.appendChild(p7);

    // Volume by site, small multiples.
    var p8 = panel('Volume by site', { span: 'fh-dash-s12', query: m.queries.sites,
      sub: 'Messages a minute per site. Each line has its own scale, so read its shape. Press a site to filter by it.' });
    var srcs = el('div', 'fh-dash-srcs');
    var sh = el('div', 'fh-dash-srow fh-dash-shead');
    ['Site', 'A minute, per ' + m.binMin + ' minutes', 'Messages'].forEach(function (x) { sh.appendChild(el('span', null, x)); });
    srcs.appendChild(sh);
    m.sites.forEach(function (st) {
      var rw = el('div', 'fh-dash-srow');
      var nm = button('fh-dash-sname fh-dash-act', st.name + ' ', { 'data-dash-pill': st.pill, title: 'Filter the dashboard: ' + st.pill });
      nm.appendChild(el('code', null, st.tag));
      rw.appendChild(nm);
      rw.appendChild(sparkline(m, st));
      rw.appendChild(el('span', 'fh-dash-snum', n(st.total)));
      srcs.appendChild(rw);
    });
    p8.body.appendChild(srcs);
    p8.foot(m.queries.sites);
    grid.appendChild(p8);

    // Latest errors, Wazuh's alerts table: newest first, the host a filter,
    // the row a press away from being decoded in the Collector.
    var p9 = panel('Latest errors and worse', { span: 'fh-dash-s12', query: m.queries.latest,
      sub: 'Newest first. Press a row to open it decoded in the Collector, or a host to filter by it.' });
    if (!m.latest.length) p9.body.appendChild(el('p', 'fh-dash-empty', 'No errors in this range.'));
    else {
      var tw = el('div', 'fh-dash-alerts-wrap');
      var at = el('table', 'fh-dash-alerts');
      var ah = el('thead'), ahr = el('tr');
      ['Time', 'Host', 'App', 'Severity', 'Facility', 'Message'].forEach(function (x, i) {
        var thc = el('th', null, x);
        if (!i) thc.setAttribute('aria-sort', 'descending');
        ahr.appendChild(thc);
      });
      ah.appendChild(ahr); at.appendChild(ah);
      var ab = el('tbody');
      m.latest.forEach(function (a) {
        var tr = el('tr', 'fh-dash-arow fh-dash-act');
        tr.setAttribute('data-dash-query', m.queries.latest);
        tr.setAttribute('data-dash-row', String(a.row));
        tr.setAttribute('tabindex', '0');
        tr.title = 'Open in the Collector and decode it';
        tr.appendChild(el('td', 'fh-dash-atime', '› ' + a.t));
        var hc = el('td');
        var hostTerm = B.termFor('host', '=', a.host);
        hc.appendChild(button('fh-dash-alink', a.host, { 'data-dash-pill': hostTerm, title: 'Filter the dashboard: ' + hostTerm }));
        tr.appendChild(hc);
        tr.appendChild(el('td', 'fh-dash-amono', a.app || '-'));
        tr.appendChild(el('td', 'fh-dash-msev sev-' + a.sev, a.sev));
        tr.appendChild(el('td', 'fh-dash-amono', a.fac));
        tr.appendChild(el('td', 'fh-dash-amsg', a.text));
        ab.appendChild(tr);
      });
      at.appendChild(ab);
      tw.appendChild(at);
      p9.body.appendChild(tw);
    }
    p9.foot(m.queries.latest);
    grid.appendChild(p9);

    wrap.appendChild(grid);
    return wrap;
  }

  NS.dash = {
    RANGES: RANGES, BANDS: BANDS, QUIET: QUIET, AUTH_RE: AUTH_RE, OK_RE: OK_RE, TOP: TOP, SLOTS: SLOTS,
    LATEST: LATEST,
    scope: scope, compose: compose, splitTerms: splitTerms, withTerm: withTerm, withoutPill: withoutPill,
    assignSlots: assignSlots,
    model: build, render: render, rangeOf: rangeOf
  };
})(window.Firehose = window.Firehose || {});
