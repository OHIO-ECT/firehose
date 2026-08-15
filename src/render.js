/*
 * Firehose rendering. PURE: takes the world and a result set, produces DOM.
 * Holds no state, binds no handlers, and never reads a preference. Everything
 * it needs arrives in `ctx`.
 *
 *   devices(w, list, ctx) ..... the virtualized inventory pane
 *   logs(w, res, ctx) ......... the virtualized collector pane
 *   detail(w, row, ctx) ....... one message, decoded and raw
 *   helpCard() ................ query.HELP rendered
 *   queryMessage(...) ......... the line under the query bar
 *
 * THE COLLECTOR PANE IS WINDOWED AND THAT IS A CORRECTNESS PROPERTY, not an
 * optimisation. A naive render of 700,000 rows hangs the tab, and a pane that
 * cannot paint is a pane a student cannot read. The spacer is a one-pixel
 * strut whose height is the whole virtual list, so the scrollbar tells the
 * truth; the rows container is translated to the scroll offset and holds only
 * `clientHeight / rowHeight + overscan` nodes at any moment.
 *
 * Text goes in through textContent, never innerHTML. A syslog message is
 * attacker-influenced data in the fiction and arbitrary generated data in
 * fact, and neither belongs in a markup parser.
 */
(function (NS) {
  'use strict';

  var model = NS.model, Q = NS.query;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }

  // The per-device facts the formatters need and the columns deliberately do
  // not duplicate: the site's offset, the FQDN, and whether the clock is
  // synced.
  function ctxFor(w, row) {
    var dev = w.hostAttr ? w.hostAttr[w.host[row]] : null;
    if (!dev) return { offsetMin: w.tzOffsetMin || 0 };
    return { offsetMin: dev.offsetMin, fqdn: dev.fqdn, synced: dev.clockSynced };
  }

  // ---- device pane --------------------------------------------------------
  /*
   * The status dot is DERIVED from lastSeen rather than stored, so a device
   * that goes quiet greys out on its own without anything having to remember
   * to update it. That is the same argument as alerts being derived in
   * Nightshift, applied to one pixel.
   */
  function deviceState(w, dev, now) {
    if (dev.status === 'decommissioned') return { cls: 'off', label: 'decommissioned' };
    var last = w.lastSeen ? (w.lastSeen[dev.hostId] || 0) : 0;
    if (!last) return { cls: 'off', label: 'never heard' };
    var quietMin = Math.round((now - last) / 60000);
    if (quietMin >= 30) return { cls: 'quiet', label: 'quiet ' + quietMin + 'm' };
    if (quietMin >= 10) return { cls: 'warn', label: 'quiet ' + quietMin + 'm' };
    return { cls: '', label: model.hhmm(last, dev.offsetMin) };
  }

  function devices(w, list, ctx) {
    var rowH = ctx.rowHeight, scroll = ctx.scrollEl, spacer = ctx.spacerEl, rows = ctx.rowsEl;
    spacer.style.height = (list.length * rowH) + 'px';

    var top = scroll.scrollTop;
    var vis = Math.ceil(scroll.clientHeight / rowH) + 4;
    var first = Math.max(0, Math.floor(top / rowH) - 2);
    var last = Math.min(list.length, first + vis);

    rows.style.transform = 'translateY(' + (first * rowH) + 'px)';
    rows.textContent = '';
    var frag = document.createDocumentFragment();

    for (var i = first; i < last; i++) {
      var dev = list[i];
      var st = deviceState(w, dev, ctx.now);
      var row = el('div', 'fh-dev' + (ctx.selectedHost === dev.host ? ' sel' : ''));
      row.setAttribute('data-device', dev.host);
      row.setAttribute('role', 'listitem');
      row.title = dev.host + '  ' + dev.addr + '\n' + dev.roleLabel + ', ' + dev.vendor
        + '\n' + dev.site + ' (' + dev.tzLabel + ')\n' + dev.transportLabel
        + ' to ' + dev.forwardVia + '\n' + st.label;

      row.appendChild(el('span', 'fh-dev-dot ' + st.cls));
      var text = el('span', 'fh-dev-text');
      text.appendChild(el('span', 'fh-dev-name', dev.host));
      text.appendChild(el('span', 'fh-dev-sub', dev.roleLabel + '  ' + dev.addr));
      row.appendChild(text);
      row.appendChild(el('span', 'fh-dev-site', dev.siteTag));
      frag.appendChild(row);
    }
    rows.appendChild(frag);
  }

  // ---- collector pane -----------------------------------------------------
  function logs(w, res, ctx) {
    var scroll = ctx.scrollEl, spacer = ctx.spacerEl, rows = ctx.rowsEl;

    if (!res || res.error) {
      spacer.style.height = '0px';
      rows.style.transform = '';
      rows.textContent = '';
      return;
    }

    if (res.kind === 'table') {
      // Aggregates are one row per group and are always small, so the table
      // renders whole. Windowing it would cost more than it saves.
      spacer.style.height = '0px';
      rows.style.transform = '';
      rows.textContent = '';
      rows.appendChild(table(res));
      return;
    }

    var n = res.rows.length;
    var rowH = ctx.rowHeight;
    spacer.style.height = (n * rowH) + 'px';

    if (!n) {
      rows.style.transform = '';
      rows.textContent = '';
      rows.appendChild(emptyNote(w, res, ctx));
      return;
    }

    var top = scroll.scrollTop;
    var vis = Math.ceil(scroll.clientHeight / rowH) + 4;
    var first = Math.max(0, Math.floor(top / rowH) - 2);
    var last = Math.min(n, first + vis);

    rows.style.transform = 'translateY(' + (first * rowH) + 'px)';
    rows.textContent = '';
    var frag = document.createDocumentFragment();

    for (var r = first; r < last; r++) {
      var ri = res.rows[r];
      var cls = 'fh-log-row sev-' + w.sev[ri];
      if (ctx.selectedRow === ri) cls += ' sel';
      var node;
      if (ctx.view === 'grid') {
        node = el('div', cls + ' fh-grid-row');
        var cells = model.fmtRow(w, ri, ctxFor(w, ri));
        for (var c = 0; c < cells.length; c++) {
          node.appendChild(el('span', 'fh-cell fh-cell-' + model.GRID_COLS[c], cells[c]));
        }
      } else {
        node = el('div', cls, model.fmtLine(w, ri, ctxFor(w, ri), ctx.forceFmt));
      }
      node.setAttribute('data-row', ri);
      frag.appendChild(node);
    }
    rows.appendChild(frag);
  }

  function table(res) {
    var wrap = el('div', 'fh-tablewrap');
    var t = el('table', 'fh-table');
    var thead = el('thead'), hr = el('tr');
    for (var c = 0; c < res.cols.length; c++) hr.appendChild(el('th', null, res.cols[c]));
    thead.appendChild(hr);
    t.appendChild(thead);
    var tb = el('tbody');
    for (var i = 0; i < res.rows.length; i++) {
      var tr = el('tr');
      for (var j = 0; j < res.rows[i].length; j++) {
        tr.appendChild(el('td', null, res.rows[i][j]));
      }
      tb.appendChild(tr);
    }
    t.appendChild(tb);
    wrap.appendChild(t);
    if (!res.rows.length) {
      wrap.appendChild(el('div', 'fh-empty', emptyAggregateText(res)));
    }
    return wrap;
  }

  function emptyAggregateText(res) {
    if (res.agg === 'gap') return 'No sequence-number holes. Nothing the collector should have received is missing.';
    if (res.agg === 'silence') return 'Every device in the inventory has been heard from inside that window.';
    return 'Nothing to group.';
  }

  /*
   * A zero-result search is a teaching moment, not a dead end. The diagnostic
   * names the term that killed it, or the pair that cannot both be true, which
   * is the single most common thing a student gets wrong: bare terms AND
   * together, so `host=a host=b` asks for one message from two machines.
   */
  function emptyNote(w, res, ctx) {
    var box = el('div', 'fh-empty');
    box.appendChild(el('strong', null, 'No messages matched.'));
    var d = ctx.diagnosis;
    if (d && d.culprit) {
      box.appendChild(el('p', null,
        d.culprit.text + ' matched nothing in this window, and ' + d.culprit.overall
        + ' across the whole environment. Widen the window or drop that term.'));
    } else if (d && d.pair) {
      box.appendChild(el('p', null,
        d.pair.a + ' and ' + d.pair.b + ' each match on their own but never together. '
        + 'Bare terms AND, so this asks for one message that satisfies both. Try or between them.'));
    } else if (res.windowRows === 0) {
      box.appendChild(el('p', null, 'That time window holds no messages at all.'));
    } else {
      box.appendChild(el('p', null, 'The window holds ' + res.windowRows
        + ' messages, so it is the filter rather than the time range.'));
    }
    return box;
  }

  // ---- detail -------------------------------------------------------------
  /*
   * One message, decoded beside its raw form. The PRI arithmetic is spelled
   * out because decoding it by hand is the Single-tier exercise, and a student
   * who has done it once should be able to check themselves here.
   */
  function detail(w, row, ctx) {
    var frag = document.createDocumentFragment();
    if (row === null || row === undefined || row < 0) {
      frag.appendChild(el('p', 'fh-note',
        'Select a message in the collector to decode it, or a device to filter to it.'));
      return frag;
    }

    var p = w.pri[row];
    var fac = model.facilityOf(p), sev = model.severityOf(p);
    var dev = w.hostAttr ? w.hostAttr[w.host[row]] : null;
    var c = ctxFor(w, row);

    frag.appendChild(el('div', 'fh-detail-h', 'Priority'));
    var kv = el('dl', 'fh-kv');
    function pair(k, v) { kv.appendChild(el('dt', null, k)); kv.appendChild(el('dd', null, v)); }
    pair('PRI', String(p));
    pair('arithmetic', fac.num + ' * 8 + ' + sev.num + ' = ' + p);
    pair('facility', fac.key + ' (' + fac.num + ')');
    pair('severity', sev.key + ' (' + sev.num + ', ' + sev.label + ')');
    frag.appendChild(kv);

    frag.appendChild(el('div', 'fh-detail-h', 'Two clocks'));
    var kv2 = el('dl', 'fh-kv');
    function pair2(k, v) { kv2.appendChild(el('dt', null, k)); kv2.appendChild(el('dd', null, v)); }
    pair2('stated', model.hhmmssms(w.tStated[row], c.offsetMin) + '  ' + (dev ? dev.tzLabel : ''));
    pair2('arrived', model.hhmmssms(w.tArrive[row], w.tzOffsetMin || 0) + '  collector');
    var delta = Math.round(w.tArrive[row] - w.tStated[row]);
    pair2('difference', delta === 0 ? 'none' : (delta > 0 ? '+' : '') + delta + ' ms');
    frag.appendChild(kv2);

    frag.appendChild(el('div', 'fh-detail-h', 'Message'));
    var kv3 = el('dl', 'fh-kv');
    function pair3(k, v) { kv3.appendChild(el('dt', null, k)); kv3.appendChild(el('dd', null, v)); }
    pair3('host', w.dict.host.get(w.host[row]));
    pair3('source', model.ip4(w.src[row]));
    pair3('app', w.dict.app.get(w.app[row]) || '-');
    pair3('format', model.FORMATS[w.fmt[row]].label);
    pair3('sequence', w.seq[row] >= 0 ? String(w.seq[row]) : 'not enabled on this device');
    frag.appendChild(kv3);
    frag.appendChild(el('div', 'fh-raw', model.msgText(w, row)));

    frag.appendChild(el('div', 'fh-detail-h', 'As received'));
    frag.appendChild(el('div', 'fh-raw', model.fmtLine(w, row, c, ctx && ctx.forceFmt)));

    if (dev) {
      frag.appendChild(el('div', 'fh-detail-h', 'Device'));
      var kv4 = el('dl', 'fh-kv');
      function pair4(k, v) { kv4.appendChild(el('dt', null, k)); kv4.appendChild(el('dd', null, v)); }
      pair4('role', dev.roleLabel);
      pair4('vendor', dev.vendor);
      pair4('os', dev.os);
      pair4('site', dev.site + ' (' + dev.tzLabel + ')');
      pair4('transport', dev.transportLabel);
      pair4('forwards to', dev.forwardVia + ' at ' + model.ip4(dev.forwardTo));
      pair4('sequence numbers', dev.seq ? 'enabled' : 'off');
      pair4('status', dev.status);
      frag.appendChild(kv4);
    }
    return frag;
  }

  // ---- the pane footer and the query message ------------------------------
  function logFootText(w, res) {
    if (!res || res.error) return '';
    var bits = [];
    if (res.kind === 'table') {
      bits.push(res.total + ' group' + (res.total === 1 ? '' : 's'));
      if (res.gapNote) bits.push(res.gapNote);
      if (res.silenceNote) bits.push(res.silenceNote);
      if (res.joined) bits.push('joined on ' + res.joined.field);
    } else {
      bits.push(res.total.toLocaleString() + ' message' + (res.total === 1 ? '' : 's'));
      bits.push('of ' + res.windowRows.toLocaleString() + ' in the window');
    }
    bits.push(res.ms + ' ms');
    if (res.truncated) {
      bits.push(res.reason === 'deadline'
        ? 'STOPPED at the time limit, this result is incomplete'
        : 'showing the first ' + Q.LIMIT_ROWS.toLocaleString());
    }
    return bits.join('  |  ');
  }

  function queryMessage(err) {
    var box = document.createDocumentFragment();
    if (!err) return box;
    var line = el('div', null, err.msg + (err.hint ? '. ' + err.hint : ''));
    box.appendChild(line);
    if (err.fix) {
      var b = el('button', 'fh-fixbtn', err.fix);
      b.type = 'button';
      b.setAttribute('data-fix', err.fix);
      b.title = 'Use this instead';
      line.appendChild(b);
    }
    return box;
  }

  // Caret line under the offending token, so an error points at itself.
  function caretLine(src, at, len) {
    var pad = '';
    for (var i = 0; i < at; i++) pad += ' ';
    var mark = '';
    for (i = 0; i < Math.max(1, len || 1); i++) mark += '^';
    return src + '\n' + pad + mark;
  }

  // ---- help ---------------------------------------------------------------
  function helpCard() {
    var frag = document.createDocumentFragment();
    frag.appendChild(el('div', 'fh-pre', Q.HELP.lines.join('\n')));
    frag.appendChild(el('h3', null, 'Try one'));
    var box = el('div', 'fh-examples');
    Q.HELP.examples.forEach(function (ex) {
      var b = el('button', 'fh-example', ex);
      b.type = 'button';
      b.setAttribute('data-example', ex);
      box.appendChild(b);
    });
    frag.appendChild(box);
    return frag;
  }

  NS.render = {
    el: el, ctxFor: ctxFor, deviceState: deviceState,
    devices: devices, logs: logs, table: table, detail: detail,
    logFootText: logFootText, queryMessage: queryMessage, caretLine: caretLine,
    helpCard: helpCard
  };
})(window.Firehose = window.Firehose || {});
