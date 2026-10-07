/*
 * Firehose dashboard (U11): the environment at a glance, and the page every
 * environment opens on (user direction, 2026-10-07, after the Google SecOps,
 * Splunk Enterprise Security and CyberSilo dashboard references).
 *
 *   RANGES ............ the time-range chips, whole window down to 15 minutes
 *   model(w, opts) .... what the dashboard shows, as plain data
 *   render(m, opts) ... DOM for a model; charts are SVG built node by node
 *
 * EVERY PANEL IS A SAVED SEARCH, which is how a real SIEM dashboard works and
 * the reason this one teaches rather than replaces the query bar. Each tile,
 * bar, column and card carries the query that produces it, prints it, and
 * opens it in the collector when pressed. The numbers are counted here in one
 * pass over the window for speed, and testing/t_dash.js asserts every one of
 * them equals what the collector returns for the printed query, so the two can
 * never quietly disagree.
 *
 * READS ONLY THE RECEIVED STREAM AND THE INVENTORY, the two things a student
 * can already query. Nothing here may read the truth array, a fault, a herring
 * or an answer key once those exist: a dashboard that knew the root cause
 * would point at it. The panels that name hosts (errors and worse, auth
 * failures) are one example query away on the help card already; revisit them
 * when the fault library lands, as Nightshift did for its own dashboard.
 *
 * Pure: no handlers, no state, no clock. ui.js owns the toggle, the drill
 * downs, the tooltip and the measured chart width. Text goes in through
 * textContent, never a markup parser, as everywhere else in Firehose.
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
  var TOP = 8;

  function n(x) { return Math.round(x).toLocaleString('en-US'); }
  function plural(k, one, many) { return n(k) + ' ' + (k === 1 ? one : (many || one + 's')); }

  function rangeOf(key) {
    for (var i = 0; i < RANGES.length; i++) if (RANGES[i].key === key) return RANGES[i];
    return RANGES[0];
  }

  // The panel's query with the range applied. The builder's own helpers do
  // the composing, so a window lands in the search stage ahead of any pipe
  // and replaces rather than doubles one already there.
  function q(base, rg) {
    return rg.clause ? B.setClause(base, rg.clause, 'window') : base;
  }
  function withTerm(base, key, value, rg) {
    return q(B.insertTerm(base, B.termFor(key, '=', value), 'and'), rg);
  }

  // ---- the model ----------------------------------------------------------
  // Named build, exported as model: `model` is already NS.model in this file.

  function build(w, opts) {
    opts = opts || {};
    var rg = rangeOf(opts.range);
    var off = w.tzOffsetMin || 0;
    var to = w.tEnd, from = rg.ms ? Math.max(w.t0, to - rg.ms) : w.t0;
    var span = Math.max(MIN, to - from);
    var binMin = BIN_STEPS[BIN_STEPS.length - 1];
    for (var bi = 0; bi < BIN_STEPS.length; bi++) {
      if (BIN_STEPS[bi] * MIN * 40 >= span) { binMin = BIN_STEPS[bi]; break; }
    }
    var bin = binMin * MIN;

    // Bins on the primary site's wall clock, so a column reads 14:15 to 14:30
    // and its drill down is exactly `between 14:15 14:30`.
    var firstBin = w.dayBase + Math.floor((from - w.dayBase) / bin) * bin;
    var nb = Math.max(1, Math.ceil((to - firstBin) / bin));
    var bins = [];
    for (var b = 0; b < nb; b++) {
      var bf = Math.max(from, firstBin + b * bin), bt = Math.min(to, firstBin + (b + 1) * bin);
      bins.push({ from: bf, to: bt, total: 0, err: 0, warn: 0 });
    }

    // Per-host facts, read once.
    var hostN = w.dict.host.list.length;
    var roleOf = new Int16Array(hostN).fill(-1), siteOf = new Int16Array(hostN).fill(-1);
    var roleIdx = {};
    model.ROLES.forEach(function (r, i) { roleIdx[r.key] = i; });
    for (var h = 0; h < hostN; h++) {
      var rec = w.hostAttr ? w.hostAttr[h] : null;
      if (rec) { roleOf[h] = roleIdx[rec.role] === undefined ? -1 : roleIdx[rec.role]; siteOf[h] = rec.siteIdx; }
    }
    var authIds = {};
    [model.TEMPLATES.sshFail, model.TEMPLATES.sshInvalid].forEach(function (t) {
      var id = t ? w.dict.msg.idOf(t.text) : -1;
      if (id >= 0) authIds[id] = 1;
    });

    var rr = EI.timeRange(w, from, to), lo = rr[0], hi = rr[1];
    var sevN = new Float64Array(8), errByHost = new Float64Array(hostN), authByHost = new Float64Array(hostN);
    var appN = new Float64Array(w.dict.app.list.length), roleN = new Float64Array(model.ROLES.length);
    var nSites = w.sites.length, siteN = new Float64Array(nSites), siteBins = [];
    for (var s = 0; s < nSites; s++) siteBins.push(new Float64Array(nb));
    var mins = Math.ceil(span / MIN), perMin = new Float64Array(mins);
    var total = 0, err = 0, auth = 0;

    for (var i = lo; i < hi; i++) {
      var t = w.tStated[i], sev = w.sev[i], host = w.host[i];
      var k = Math.floor((t - firstBin) / bin);
      total++;
      sevN[sev]++;
      appN[w.app[i]]++;
      var m = Math.floor((t - from) / MIN);
      if (m >= 0 && m < mins) perMin[m]++;
      if (k >= 0 && k < nb) {
        bins[k].total++;
        if (sev <= 3) bins[k].err++;
        else if (sev === 4) bins[k].warn++;
      }
      if (sev <= 3) { err++; errByHost[host]++; }
      if (roleOf[host] >= 0) roleN[roleOf[host]]++;
      var si = siteOf[host];
      if (si >= 0) { siteN[si]++; if (k >= 0 && k < nb) siteBins[si][k]++; }
      if (authIds[w.msg[i]]) { auth++; authByHost[host]++; }
    }

    var peak = 0, peakAt = from;
    for (m = 0; m < mins; m++) if (perMin[m] > peak) { peak = perMin[m]; peakAt = from + m * MIN; }

    function top(arr, label) {
      var out = [];
      for (var j = 0; j < arr.length; j++) if (arr[j] > 0) out.push({ id: j, label: label(j), n: arr[j] });
      out.sort(function (a, c) { return (c.n - a.n) || (a.label < c.label ? -1 : (a.label > c.label ? 1 : 0)); });
      return out;
    }
    var hostName = function (j) { return w.dict.host.get(j); };
    var authHostCount = 0;
    for (h = 0; h < hostN; h++) if (authByHost[h] > 0) authHostCount++;

    // The two questions a search cannot answer come from the engine itself,
    // because they read the inventory and the sequence ladders rather than
    // rows, and that is the logic worth having exactly once.
    var silence = Q.run(w, Q.parse('| silence ' + QUIET), { now: w.tEnd });
    var quietRows = (silence && !silence.error) ? silence.rows : [];
    var quietByStatus = {};
    quietRows.forEach(function (r) { quietByStatus[r[5]] = (quietByStatus[r[5]] || 0) + 1; });
    var gapQ = q('| gap', rg);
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

    // Latest errors and worse, newest first, read backwards from the window end.
    var latest = [];
    for (i = hi - 1; i >= lo && latest.length < 8; i--) {
      if (w.sev[i] > 3) continue;
      latest.push({
        row: i, t: model.hhmmss(w.tStated[i], off), host: w.dict.host.get(w.host[i]),
        sev: model.SEVERITIES[w.sev[i]].key, text: model.msgText(w, i)
      });
    }

    var sitesOut = w.sites.map(function (st, j) {
      return { name: st.name, tag: st.tag, total: siteN[j], bins: Array.prototype.slice.call(siteBins[j]),
        query: withTerm('', 'site', st.name, rg) };
    }).sort(function (a, c) { return c.total - a.total; });

    return {
      range: rg, from: from, to: to, binMin: binMin, off: off,
      header: {
        org: w.org.name, tier: w.tier.name, devices: inv.length, sites: w.sites.length,
        window: model.hhmm(w.t0, off) + ' to ' + model.hhmm(w.tEnd, off), tz: w.sites[0].tzLabel, code: w.code
      },
      tiles: {
        total: { n: total, perMin: total / Math.max(1, span / MIN), peak: peak, peakAt: model.hhmm(peakAt, off), query: q('', rg) },
        err: { n: err, pct: total ? 100 * err / total : 0, query: q('severity<=err', rg) },
        auth: { n: auth, hosts: authHostCount, query: q(AUTH_RE, rg) },
        quiet: { n: quietRows.length, of: inv.length, byStatus: quietByStatus, query: '| silence ' + QUIET },
        gap: { holes: holes, missing: missing, hosts: gap && !gap.error ? gap.rows.length : 0,
          sequenced: sequenced, query: gapQ }
      },
      bins: bins.map(function (x) {
        var a = model.hhmm(x.from, off), c = model.hhmm(x.to, off);
        return { from: x.from, to: x.to, a: a, b: c, total: x.total, err: x.err, warn: x.warn,
          query: B.setClause('', 'between ' + a + ' ' + c, 'window'),
          warnQuery: B.setClause('severity<=warning', 'between ' + a + ' ' + c, 'window') };
      }),
      severities: model.SEVERITIES.map(function (sv) {
        return { key: sv.key, num: sv.num, label: sv.label, n: sevN[sv.num], query: withTerm('', 'severity', sv.key, rg) };
      }),
      errHosts: top(errByHost, hostName).slice(0, TOP).map(function (x) {
        x.query = withTerm('severity<=err', 'host', x.label, rg); return x;
      }),
      authHosts: top(authByHost, hostName).slice(0, TOP).map(function (x) {
        x.query = withTerm(AUTH_RE, 'host', x.label, rg); return x;
      }),
      // Untagged messages are a group of their own, as they are in the
      // printed `count by app`: Cisco lines carry a mnemonic, not an app-name.
      // Leaving them off would make the panel disagree with its own search.
      apps: top(appN, function (j) { return w.dict.app.get(j) || '(no app tag)'; }).slice(0, TOP).map(function (x) {
        x.key = x.id === 0 ? '' : x.label;
        x.query = withTerm('', 'app', x.key, rg);
        return x;
      }),
      roles: top(roleN, function (j) { return model.ROLES[j].key; }).map(function (x) {
        x.sub = model.ROLES[x.id].label; x.query = withTerm('', 'role', x.label, rg); return x;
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
        volume: q('| rate ' + binMin + 'm', rg),
        warn: q('severity<=warning | rate ' + binMin + 'm', rg),
        severity: q('| count by severity', rg),
        errHosts: q('severity<=err | count by host | sort desc | head ' + TOP, rg),
        apps: q('| count by app | sort desc | head ' + TOP, rg),
        roles: q('| count by role', rg),
        authHosts: q(AUTH_RE + ' | count by host | sort desc | head ' + TOP, rg),
        sites: q('| count by site', rg),
        latest: q('severity<=err', rg)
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
   * Columns over time. `layers` stacks bottom up; one layer is a single
   * series in the accent. Drawn at the width it is shown at (ui.js measures
   * the card), so axis text stays 11px instead of scaling with the picture.
   * Every column has a full-height hit target carrying its tip and its drill
   * down, so the reader aims at a time rather than at a sliver of bar.
   */
  function columns(m, layers, opts) {
    var W = Math.max(280, Math.min(1400, Math.round(opts.width || 720))), H = 200, L = 46, Rp = 14, T = 10, Bt = 24;
    var pw = W - L - Rp, ph = H - T - Bt, nb = m.bins.length, band = pw / nb;
    var cw = Math.max(2, Math.min(16, band - 2));
    var totals = m.bins.map(function (b) { return layers.reduce(function (s, ly) { return s + b[ly.key]; }, 0); });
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
      var present = layers.filter(function (ly) { return b[ly.key] > 0; });
      present.forEach(function (ly, j) {
        var h = (b[ly.key] / max) * ph, isTop = j === present.length - 1;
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
    while ((pw / ((m.to - m.from) / (step * every))) < 46) every++;
    var xOf = function (t) { return L + ((t - m.bins[0].from) / (m.to - m.bins[0].from)) * pw; };
    for (var t = Math.ceil(m.from / step) * step, c = 0; t <= m.to; t += step, c++) {
      if (c % every) continue;
      var lx = xOf(t), anchor = lx > W - Rp - 18 ? 'end' : (lx < L + 18 ? 'start' : 'middle');
      root.appendChild(svg('text', { 'class': 'fh-dash-axis', x: anchor === 'end' ? W - 2 : lx, y: H - 6, 'text-anchor': anchor },
        model.hhmm(t, m.off)));
    }
    root.appendChild(svg('line', { 'class': 'fh-dash-base', x1: L, x2: W - Rp, y1: T + ph, y2: T + ph }));
    m.bins.forEach(function (b, i) {
      var tip = b.a + ' to ' + b.b + ': ' + opts.tip(b);
      var hit = svg('rect', { 'class': 'fh-dash-hit', x: L + i * band, y: T, width: band, height: ph, tabindex: '0',
        'data-tip': tip, 'data-dash-query': opts.query(b), role: 'button',
        'aria-label': tip + '. Open in the Collector.' });
      hit.appendChild(svg('title', {}, tip));
      root.appendChild(hit);
    });
    return root;
  }

  /*
   * A site's events a minute in each bin, rather than the raw count, so a
   * short last bin still reads at its true rate. Each sparkline has its own
   * scale, so read its shape, which the card says in words.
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
      var hit = svg('rect', { 'class': 'fh-dash-hit', x: P + i * band, y: 0, width: band, height: H, 'data-tip': tip });
      hit.appendChild(svg('title', {}, tip));
      root.appendChild(hit);
    });
    return root;
  }

  // A labelled bar list: one series, one colour, the value at the tip, every
  // row a button that opens its own query.
  function bars(rows, empty) {
    if (!rows.length) return el('p', 'fh-dash-empty', empty);
    var max = Math.max.apply(null, rows.map(function (r) { return r.n; }).concat([1]));
    var box = el('div', 'fh-dash-bars');
    rows.forEach(function (r) {
      var b = el('button', 'fh-dash-bar fh-dash-act');
      b.type = 'button';
      b.setAttribute('data-dash-query', r.query);
      b.title = 'Open in the Collector: ' + r.query;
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

  function card(title, sub, cls) {
    var c = el('section', 'fh-dash-card' + (cls ? ' ' + cls : ''));
    c.appendChild(el('div', 'fh-dash-ctitle', title));
    if (sub) c.appendChild(el('div', 'fh-dash-csub', sub));
    return c;
  }

  // The card's own search, printed and pressable. This line is the lesson:
  // the panel above it is nothing but this query's answer.
  function footer(c, query) {
    var f = el('div', 'fh-dash-foot');
    var b = el('button', 'fh-dash-q fh-dash-act');
    b.type = 'button';
    b.setAttribute('data-dash-query', query);
    b.title = 'Open this search in the Collector';
    b.appendChild(el('span', 'fh-dash-qlabel', 'Search'));
    b.appendChild(el('code', null, query || '(everything)'));
    f.appendChild(b);
    c.appendChild(f);
  }

  function tile(label, value, unit, sub, query, cls) {
    var t = el('button', 'fh-dash-tile fh-dash-act' + (cls ? ' ' + cls : ''));
    t.type = 'button';
    t.setAttribute('data-dash-query', query);
    t.title = 'Open in the Collector: ' + (query || 'everything');
    t.appendChild(el('span', 'fh-dash-tlabel', label));
    var v = el('span', 'fh-dash-tvalue', value);
    if (unit) v.appendChild(el('span', 'fh-dash-unit', unit));
    t.appendChild(v);
    t.appendChild(el('span', 'fh-dash-tsub', sub));
    return t;
  }

  function table(head, rows, open, key) {
    var d = el('details', 'fh-dash-table');
    d.setAttribute('data-dash-table', key);
    if (open) d.open = true;
    d.appendChild(el('summary', null, 'Show as a table'));
    var t = el('table'), th = el('thead'), tr = el('tr');
    head.forEach(function (h) { tr.appendChild(el('th', null, h)); });
    th.appendChild(tr); t.appendChild(th);
    var tb = el('tbody');
    rows.forEach(function (r) {
      var row = el('tr');
      r.forEach(function (c) { row.appendChild(el('td', null, c)); });
      tb.appendChild(row);
    });
    t.appendChild(tb); d.appendChild(t);
    return d;
  }

  // ---- render -------------------------------------------------------------

  function render(m, opts) {
    opts = opts || {};
    var tables = opts.tables || {};
    var wrap = el('div', 'fh-dash-wrap'), h = m.header, t = m.tiles;

    // Head: the environment, and the one filter row that scopes every panel.
    var head = el('div', 'fh-dash-head');
    var who = el('div');
    who.appendChild(el('div', 'fh-dash-org', h.org));
    who.appendChild(el('div', 'fh-dash-meta', h.tier + ' tier, ' + plural(h.devices, 'device') + ' at ' +
      plural(h.sites, 'site') + ', ' + h.window + ' ' + h.tz + '. Every panel is a search: press one to open it in the Collector.'));
    head.appendChild(who);
    var chips = el('div', 'fh-dash-ranges');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Time range for every panel');
    RANGES.forEach(function (r) {
      var b = el('button', 'fh-dash-range' + (r.key === m.range.key ? ' on' : ''), r.label);
      b.type = 'button';
      b.setAttribute('data-dash-range', r.key);
      b.setAttribute('aria-pressed', r.key === m.range.key ? 'true' : 'false');
      b.title = r.clause ? 'Adds ' + r.clause + ' to every panel\'s search' : 'The whole environment, ' + h.window;
      chips.appendChild(b);
    });
    head.appendChild(chips);
    wrap.appendChild(head);

    // Key indicators, as Splunk's sit across the top.
    var tiles = el('div', 'fh-dash-tiles');
    tiles.appendChild(tile('Messages received', n(t.total.n), null,
      n(t.total.perMin) + ' a minute on average, peak ' + n(t.total.peak) + ' at ' + t.total.peakAt, t.total.query, 'fh-dash-hero'));
    tiles.appendChild(tile('Errors and worse', n(t.err.n), null,
      (t.err.n ? t.err.pct.toFixed(t.err.pct < 1 ? 2 : 1) + '% of messages, severity err to emerg' : 'nothing at err or worse'),
      t.err.query));
    tiles.appendChild(tile('Authentication failures', n(t.auth.n), null,
      t.auth.n ? 'failed or invalid logins on ' + plural(t.auth.hosts, 'host') : 'no failed logins', t.auth.query));
    var qs = [];
    Object.keys(t.quiet.byStatus).sort().forEach(function (k) { qs.push(t.quiet.byStatus[k] + ' ' + k); });
    tiles.appendChild(tile('Quiet devices', n(t.quiet.n), ' of ' + n(t.quiet.of),
      t.quiet.n ? 'nothing for ' + QUIET + ': ' + qs.join(', ') : 'every device heard in the last ' + QUIET, t.quiet.query));
    tiles.appendChild(tile('Sequence gaps', n(t.gap.missing), ' missing',
      t.gap.sequenced ? (t.gap.holes ? plural(t.gap.holes, 'hole') + ' on ' + plural(t.gap.hosts, 'device')
        : 'no holes in ' + plural(t.gap.sequenced, 'sequenced device'))
        : 'no device here sends sequence numbers', t.gap.query));
    wrap.appendChild(tiles);

    var grid = el('div', 'fh-dash-grid');
    var cw = opts.chartW;

    // Volume over time.
    var c1 = card('Message volume', 'Messages received per ' + m.binMin + ' minutes. Press a column to open that span.', 'fh-dash-span2');
    var box1 = el('div', 'fh-dash-chartbox');
    box1.appendChild(columns(m, [{ key: 'total', cls: 'fh-dash-c-total' }], {
      width: cw, label: 'Messages per ' + m.binMin + ' minutes, ' + n(t.total.n) + ' in all',
      tip: function (b) { return plural(b.total, 'message'); },
      query: function (b) { return b.query; }
    }));
    c1.appendChild(box1);
    c1.appendChild(table(['From', 'To', 'Messages'], m.bins.map(function (b) { return [b.a, b.b, n(b.total)]; }), tables.volume, 'volume'));
    footer(c1, m.queries.volume);
    grid.appendChild(c1);

    // Severity.
    var c2 = card('Severity', 'Lower is more severe: emerg is 0 and debug is 7, so severity<=err means err and worse.');
    c2.appendChild(bars(m.severities.map(function (s) {
      return { label: s.key, sub: s.num + ', ' + s.label, n: s.n, query: s.query };
    }), 'No messages in this range.'));
    footer(c2, m.queries.severity);
    grid.appendChild(c2);

    // Warnings and worse over time.
    var c3 = card('Warnings and worse', 'Per ' + m.binMin + ' minutes, split at the err line. Press a column to open those messages.', 'fh-dash-span2');
    var legend = el('div', 'fh-dash-legend');
    [['fh-dash-c-err', 'Error and worse (err, crit, alert, emerg)'], ['fh-dash-c-warn', 'Warning']].forEach(function (lg) {
      var s = el('span');
      s.appendChild(el('i', 'fh-dash-key ' + lg[0]));
      s.appendChild(document.createTextNode(lg[1]));
      legend.appendChild(s);
    });
    c3.appendChild(legend);
    var box3 = el('div', 'fh-dash-chartbox');
    box3.appendChild(columns(m, [{ key: 'err', cls: 'fh-dash-c-err' }, { key: 'warn', cls: 'fh-dash-c-warn' }], {
      width: cw, label: 'Warnings and worse per ' + m.binMin + ' minutes, by band',
      tip: function (b) { return (b.err + b.warn) ? b.err + ' err or worse, ' + b.warn + ' warning' : 'none'; },
      query: function (b) { return b.warnQuery; }
    }));
    c3.appendChild(box3);
    c3.appendChild(table(['From', 'To', 'Err and worse', 'Warning'], m.bins.map(function (b) { return [b.a, b.b, n(b.err), n(b.warn)]; }),
      tables.warn, 'warn'));
    footer(c3, m.queries.warn);
    grid.appendChild(c3);

    // Hosts with the most errors and worse.
    var c4 = card('Errors and worse, by host', 'The ' + TOP + ' busiest. A loud host is a lead, not a verdict: check who else spoke at the same time.');
    c4.appendChild(bars(m.errHosts.map(function (x) { return { label: x.label, n: x.n, query: x.query }; }), 'No errors in this range.'));
    footer(c4, m.queries.errHosts);
    grid.appendChild(c4);

    // Apps, roles, authentication.
    var c5 = card('Top apps', 'By the app-name or tag on each message.');
    c5.appendChild(bars(m.apps.map(function (x) { return { label: x.label, n: x.n, query: x.query }; }), 'No tagged messages in this range.'));
    footer(c5, m.queries.apps);
    grid.appendChild(c5);

    var c6 = card('Volume by role', 'Which kinds of device are doing the talking.');
    c6.appendChild(bars(m.roles.map(function (x) { return { label: x.label, sub: x.sub, n: x.n, query: x.query }; }), 'No messages in this range.'));
    footer(c6, m.queries.roles);
    grid.appendChild(c6);

    var c7 = card('Authentication failures, by host', 'Failed passwords and invalid users, by the host that logged them.');
    c7.appendChild(bars(m.authHosts.map(function (x) { return { label: x.label, n: x.n, query: x.query }; }), 'No failed logins in this range.'));
    footer(c7, m.queries.authHosts);
    grid.appendChild(c7);

    // Volume by site, small multiples.
    var c8 = card('Volume by site', 'Messages a minute per site. Each line has its own scale, so read its shape.', 'fh-dash-span2');
    var srcs = el('div', 'fh-dash-srcs');
    var sh = el('div', 'fh-dash-srow fh-dash-shead');
    ['Site', 'A minute, per ' + m.binMin + ' minutes', 'Messages', ''].forEach(function (x) { sh.appendChild(el('span', null, x)); });
    srcs.appendChild(sh);
    m.sites.forEach(function (st) {
      var row = el('div', 'fh-dash-srow');
      var nm = el('span', 'fh-dash-sname', st.name + ' ');
      nm.appendChild(el('code', null, st.tag));
      row.appendChild(nm);
      row.appendChild(sparkline(m, st));
      row.appendChild(el('span', 'fh-dash-snum', n(st.total)));
      var open = el('button', 'fh-dash-open fh-dash-act', 'Open');
      open.type = 'button';
      open.setAttribute('data-dash-query', st.query);
      open.title = 'Open in the Collector: ' + st.query;
      row.appendChild(open);
      srcs.appendChild(row);
    });
    c8.appendChild(srcs);
    footer(c8, m.queries.sites);
    grid.appendChild(c8);

    // Log source health: the inventory side, which the device filter speaks.
    var c9 = card('Log source health', 'What the collector can and cannot vouch for. Press a row to filter the device list.');
    var hl = el('div', 'fh-dash-health');
    function hrow(label, value, attrs) {
      var b = el('button', 'fh-dash-hrow fh-dash-act');
      b.type = 'button';
      for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) b.setAttribute(k, attrs[k]);
      b.appendChild(el('span', null, label));
      b.appendChild(el('span', 'fh-dash-hval', value));
      hl.appendChild(b);
    }
    var hh = m.health;
    hrow('Heard in the last ' + QUIET, n(hh.inventory - hh.quiet) + ' of ' + n(hh.inventory),
      { 'data-dash-query': '| silence ' + QUIET, title: 'Open | silence ' + QUIET + ' in the Collector' });
    hrow('Sending sequence numbers', n(hh.sequenced) + ' of ' + n(hh.inventory),
      { 'data-dash-query': m.tiles.gap.query, title: 'Only these can prove a loss. Open ' + m.tiles.gap.query });
    hl.appendChild(el('div', 'fh-dash-hhead', 'Wire format'));
    hh.formats.forEach(function (f) { hrow(f.label, n(f.n), { 'data-dash-devfilter': f.filter, title: 'Filter the devices: ' + f.filter }); });
    hl.appendChild(el('div', 'fh-dash-hhead', 'Transport'));
    hh.transports.forEach(function (f) {
      hrow(f.label + (f.key === 'udp514' ? ', no retransmit' : ''), n(f.n),
        { 'data-dash-devfilter': f.filter, title: 'Filter the devices: ' + f.filter });
    });
    c9.appendChild(hl);
    grid.appendChild(c9);

    // Latest errors.
    var c10 = card('Latest errors and worse', 'Newest first. Press one to open it decoded in the Collector.', 'fh-dash-span3');
    if (!m.latest.length) c10.appendChild(el('p', 'fh-dash-empty', 'No errors in this range.'));
    else {
      var lst = el('div', 'fh-dash-latest');
      m.latest.forEach(function (a) {
        var b = el('button', 'fh-dash-msg fh-dash-act');
        b.type = 'button';
        b.setAttribute('data-dash-query', m.queries.latest);
        b.setAttribute('data-dash-row', String(a.row));
        b.title = 'Open in the Collector and decode it';
        b.appendChild(el('span', 'fh-dash-mtime', a.t));
        b.appendChild(el('span', 'fh-dash-msev sev-' + a.sev, a.sev));
        b.appendChild(el('span', 'fh-dash-mhost', a.host));
        b.appendChild(el('span', 'fh-dash-mtext', a.text));
        lst.appendChild(b);
      });
      c10.appendChild(lst);
    }
    footer(c10, m.queries.latest);
    grid.appendChild(c10);

    wrap.appendChild(grid);
    return wrap;
  }

  NS.dash = { RANGES: RANGES, QUIET: QUIET, AUTH_RE: AUTH_RE, TOP: TOP, model: build, render: render, rangeOf: rangeOf };
})(window.Firehose = window.Firehose || {});
