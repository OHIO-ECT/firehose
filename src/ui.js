/*
 * Firehose interaction: every handler and all mutable state.
 *
 *   init(w) ......... take a freshly built world and draw everything
 *   runQuery(src) ... parse, run, paint, diagnose
 *   state() ......... the session object, for the dev harness
 *
 * THE SPLIT WITH render.js IS DELIBERATE. render.js is pure and returns or
 * fills DOM; this file owns every piece of state and every listener. That
 * split is what keeps a UI file from growing into the single unmaintainable
 * module the largest sibling ended up with.
 *
 * ONE DELEGATED LISTENER PER STATIC CONTAINER, bound once in wire() to an
 * element index.html declares and the renderer never replaces. Nothing here
 * re-binds on repaint, so a repaint cannot leak listeners. Buttons carry
 * data-action; rows and tabs carry purpose-named attributes.
 *
 * SESSION STATE IS NEVER PERSISTED. Reopening a code starts the environment
 * fresh, so nobody accumulates findings across reloads.
 */
(function (NS) {
  'use strict';

  var model = NS.model, Q = NS.query, R = NS.render, BLD = NS.builder;

  var S = null;

  function $(id) { return document.getElementById(id); }

  function sizeFromToken(name, fallback) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name);
    var n = parseInt(String(v).trim(), 10);
    return isFinite(n) && n > 0 ? n : fallback;
  }

  function init(w) {
    var first = !S;
    // A builder left open would offer the previous world's hosts and values.
    BLD.close();
    S = {
      w: w,
      res: null,
      diagnosis: null,
      query: '',
      view: (S && S.view) || 'raw',
      follow: false,
      forceFmt: null,
      selectedRow: -1,
      selectedHost: null,
      deviceFilter: '',
      deviceList: w.devices.slice(),
      history: (S && S.history) || [],
      histBuf: null,
      histIdx: 0,
      rowHeight: sizeFromToken('--fh-row-h', 22),
      devRowHeight: sizeFromToken('--fh-devrow-h', 34),
      now: w.tEnd,
      tab: 'detail',
      pane: (S && S.pane) || 'collector'
    };
    if (first) wire();
    selectPane(S.pane);

    var q = $('fh-query');
    if (q) q.value = '';
    var ds = $('fh-device-search');
    if (ds) ds.value = '';
    $('fh-device-msg').textContent = '';
    $('fh-log-scroll').scrollTop = 0;
    $('fh-device-scroll').scrollTop = 0;

    // The format toggle is a Single-tier affordance only. Above Single every
    // device emits its role's native format and re-rendering one device's line
    // in another shape would be a lie rather than a lesson.
    var fmtBtn = $('fh-log-format');
    if (fmtBtn) fmtBtn.hidden = !w.tier.formatToggle;

    refreshScale();
    runQuery('');
    paintDevices();
    paintDetail();
    paintSide();
    return w;
  }

  function state() { return S; }

  // ---- scale readout ------------------------------------------------------
  function refreshScale() {
    var w = S.w;
    $('fh-scale-tier').textContent = w.tier.name + ' tier';
    $('fh-scale-sub').textContent = w.org.name + ', ' + w.devices.length.toLocaleString()
      + ' devices, ' + w.sites.length + ' site' + (w.sites.length === 1 ? '' : 's');
    $('fh-received').textContent = w.n.toLocaleString() + ' received';
    $('fh-code').value = w.code;
    $('fh-window').textContent = model.hhmm(w.t0, w.tzOffsetMin) + ' to '
      + model.hhmm(w.tEnd, w.tzOffsetMin) + '  ' + w.sites[0].tzLabel
      + (w.sites.length > 1 ? '  (primary site)' : '');
    $('fh-device-meta').textContent = w.devices.length.toLocaleString();
    document.title = 'Firehose ' + w.code + ' | Interactive Zone @ ECT';
  }

  // ---- the query path -----------------------------------------------------
  function runQuery(src) {
    var w = S.w;
    S.query = src;
    S.diagnosis = null;

    var msg = $('fh-query-msg');
    msg.textContent = '';
    msg.className = 'fh-query-msg';

    var ast = Q.parse(src);
    if (ast.error) {
      S.res = null;
      msg.className = 'fh-query-msg err';
      msg.appendChild(R.queryMessage(ast));
      var caret = R.el('div', null, R.caretLine(src, ast.at, ast.len));
      msg.appendChild(caret);
      paintLogs();
      $('fh-log-foot').textContent = '';
      return;
    }

    var res = Q.run(w, ast, { now: S.now });
    if (res.error) {
      S.res = null;
      msg.className = 'fh-query-msg err';
      msg.appendChild(R.queryMessage(res));
      paintLogs();
      $('fh-log-foot').textContent = '';
      return;
    }

    S.res = res;
    // A zero-result search earns an explanation rather than a shrug, and the
    // diagnosis costs a handful of tiny re-runs only when it is needed.
    if (res.kind === 'rows' && res.total === 0) {
      S.diagnosis = Q.diagnose(w, ast, { now: S.now });
    }

    paintLogs();
    $('fh-log-foot').textContent = R.logFootText(w, res);
    if (S.follow) scrollToEnd();
  }

  function submitQuery() {
    var box = $('fh-query');
    var v = box.value;
    if (v.trim() && S.history[S.history.length - 1] !== v) S.history.push(v);
    S.histBuf = null;
    S.selectedRow = -1;
    $('fh-log-scroll').scrollTop = 0;
    runQuery(v);
    paintDetail();
  }

  // ---- painting -----------------------------------------------------------
  function paintLogs() {
    R.logs(S.w, S.res, {
      scrollEl: $('fh-log-scroll'), spacerEl: $('fh-log-spacer'), rowsEl: $('fh-log-rows'),
      rowHeight: S.rowHeight, view: S.view, forceFmt: S.forceFmt,
      selectedRow: S.selectedRow, diagnosis: S.diagnosis
    });
    var meta = S.res && !S.res.error
      ? (S.res.kind === 'table' ? S.res.agg + ' over ' + S.res.windowRows.toLocaleString()
        : S.res.total.toLocaleString() + ' of ' + S.w.n.toLocaleString())
      : '';
    $('fh-log-meta').textContent = meta;
  }

  /*
   * Filter the device list. Run when the filter text changes, not on every
   * paint: the list pane repaints on each scroll event, and re-filtering
   * thousands of devices per scroll tick was work for nothing. The grammar is in
   * builder.js, beside the builder that writes it.
   */
  function setDeviceFilter(text) {
    S.deviceFilter = text;
    var r = BLD.matchDevices(S.w, text);
    S.deviceList = r.list;
    var msg = $('fh-device-msg');
    msg.textContent = r.error ? r.error.msg + '. ' + r.error.hint : '';
    $('fh-device-scroll').scrollTop = 0;
    paintDevices();
  }

  function paintDevices() {
    R.devices(S.w, S.deviceList, {
      scrollEl: $('fh-device-scroll'), spacerEl: $('fh-device-spacer'), rowsEl: $('fh-device-rows'),
      rowHeight: S.devRowHeight, selectedHost: S.selectedHost, now: S.now
    });
    $('fh-device-meta').textContent = S.deviceList.length === S.w.devices.length
      ? S.w.devices.length.toLocaleString()
      : S.deviceList.length.toLocaleString() + ' of ' + S.w.devices.length.toLocaleString();
  }

  function paintDetail() {
    var body = $('fh-detail-body');
    body.textContent = '';
    body.appendChild(R.detail(S.w, S.selectedRow, { forceFmt: S.forceFmt }));
  }

  /*
   * The console and context panes land in milestones 4 and 3. They say so
   * plainly rather than being absent, because a student who cannot find the
   * console should be told it is not built yet rather than left hunting.
   */
  function paintSide() {
    var con = $('fh-console-body');
    con.textContent = '';
    con.appendChild(R.el('p', 'fh-soon',
      'The per-device console is milestone 4. It will open a shell on any device so the local '
      + 'log can be read beside the collector copy, which is where the second half of the lesson '
      + 'lives: the collector keeps what the host lost, and the host keeps what the collector lost.'));

    var ctx = $('fh-context-body');
    ctx.textContent = '';
    ctx.appendChild(R.el('p', 'fh-soon',
      'The change calendar, maintenance windows, on-call roster and prior tickets land in '
      + 'milestone 3, alongside the faults they exist to settle. A red herring is only fair when '
      + 'the record that disproves it is somewhere a student can find it.'));
  }

  function scrollToEnd() {
    var s = $('fh-log-scroll');
    s.scrollTop = s.scrollHeight;
  }

  // Is the pane already parked at the bottom? Follow must only stick when the
  // reader is already there. Yanking a scrolled-up reader back on every
  // arriving line is exactly what makes a real tail -f unusable.
  function atBottom(elm) {
    return elm.scrollHeight - elm.scrollTop - elm.clientHeight < 4;
  }

  // ---- tab completion -----------------------------------------------------
  /*
   * Bash-style: one candidate fills, several extend to the longest common
   * prefix, and a third press lists them. Completes field names and stage
   * words at the start of a term, and values after a comparison operator,
   * which is where hostnames live.
   */
  function candidatesFor(head, frag) {
    var w = S.w, out = [];
    var m = head.match(/([A-Za-z_.-]+)\s*(=|~|!=|!~|<=|>=|<|>)\s*$/);
    if (m) {
      var f = Q.resolveField(m[1]);
      if (!f) return [];
      if (f.key === 'host') {
        for (var i = 0; i < w.devices.length; i++) out.push(w.devices[i].host);
      } else if (f.key === 'severity') {
        out = model.SEVERITIES.map(function (s) { return s.key; });
      } else if (f.key === 'facility') {
        out = model.FACILITIES.map(function (x) { return x.key; });
      } else if (f.key === 'app') {
        out = w.dict.app.list.slice(1);
      } else if (f.key === 'fmt') {
        out = model.FORMATS.map(function (x) { return x.key; });
      } else if (f.key === 'role') {
        out = model.ROLES.map(function (x) { return x.key; });
      } else if (f.key === 'site') {
        out = w.sites.map(function (x) { return x.name; });
      }
    } else if (/\|\s*[A-Za-z]*$/.test(head + frag)) {
      out = Object.keys(Q.STAGE_WORDS);
    } else {
      out = Object.keys(Q.FIELDS).map(function (k) { return k + '='; })
        .concat(['last ', 'since ', 'between ', 'by arrival', 'by stated', 'not ', 'or ']);
    }
    return out.filter(function (c) { return c.toLowerCase().indexOf(frag.toLowerCase()) === 0; });
  }

  function tabComplete() {
    var box = $('fh-query');
    var v = box.value;
    if (box.selectionStart !== v.length) return;
    var m = v.match(/^(.*?)([^\s|(),]*)$/);
    var head = m[1], frag = m[2];
    var cands = candidatesFor(head, frag);
    if (!cands.length) return;

    var lcp = cands[0];
    for (var i = 0; i < cands.length; i++) {
      while (cands[i].toLowerCase().indexOf(lcp.toLowerCase()) !== 0) lcp = lcp.slice(0, -1);
    }
    if (cands.length === 1) {
      box.value = head + cands[0] + (/[=~]$/.test(cands[0]) ? '' : ' ');
    } else if (lcp.length > frag.length) {
      box.value = head + lcp;
    } else {
      var msg = $('fh-query-msg');
      msg.className = 'fh-query-msg';
      msg.textContent = cands.slice(0, 24).join('  ')
        + (cands.length > 24 ? '  (' + (cands.length - 24) + ' more)' : '');
    }
    box.setSelectionRange(box.value.length, box.value.length);
  }

  /*
   * History. `history` is append-only and browsing never edits it; `histBuf`
   * is a working copy whose slots are individually editable, with the
   * in-progress draft as its bottom slot. Without the second buffer, editing a
   * recalled query and then pressing up jumps somewhere unexpected, which
   * Hostbound hit and documented.
   */
  function recall(dir) {
    var box = $('fh-query');
    if (!S.histBuf) {
      if (!S.history.length) return;
      S.histBuf = S.history.slice();
      S.histBuf.push(box.value);
      S.histIdx = S.histBuf.length - 1;
    }
    S.histBuf[S.histIdx] = box.value;
    var next = S.histIdx + dir;
    if (next < 0 || next >= S.histBuf.length) return;
    S.histIdx = next;
    box.value = S.histBuf[S.histIdx];
    box.setSelectionRange(box.value.length, box.value.length);
  }

  // ---- actions ------------------------------------------------------------
  function handleAction(action) {
    if (action === 'toggle-view') {
      S.view = S.view === 'raw' ? 'grid' : 'raw';
      $('fh-log-view').textContent = S.view === 'raw' ? 'raw' : 'grid';
      $('fh-log-view').classList.toggle('on', S.view === 'grid');
      paintLogs();
      return;
    }
    if (action === 'toggle-format') {
      // Single tier only. The stored event never changes; only the formatter
      // it is rendered through does, which is the entire point of the
      // affordance: one line, both shapes, side by side.
      S.forceFmt = (S.forceFmt === null) ? model.FMT.rfc5424 : null;
      $('fh-log-format').textContent = S.forceFmt === null ? 'as 5424' : 'as 3164';
      $('fh-log-format').classList.toggle('on', S.forceFmt !== null);
      paintLogs();
      paintDetail();
      return;
    }
    if (action === 'toggle-follow') {
      S.follow = !S.follow;
      $('fh-log-follow').classList.toggle('on', S.follow);
      if (S.follow) scrollToEnd();
      return;
    }
    if (action === 'build-query') { toggleBuilder('query'); return; }
    if (action === 'build-devices') { toggleBuilder('devices'); return; }
    if (action === 'open-help') { NS.menu.modal('Query reference', R.helpCard()); return; }
    if (action === 'close-modal') { NS.menu.closeModal(); return; }
    if (action === 'new-environment') { NS.app.startEnvironment(NS.codes.randomCode()); return; }
  }

  /*
   * The filter builder, one per box. builder.js never calls back into this
   * file by name; the apply callback handed to it here is the only way a
   * choice made in the panel reaches the box, which keeps the dependency
   * pointing one way.
   */
  function toggleBuilder(kind) {
    var q = kind === 'query';
    BLD.toggle({
      kind: kind,
      w: S.w,
      opener: $(q ? 'fh-query-build' : 'fh-device-build'),
      anchor: $(q ? 'fh-querybar' : 'fh-device-filterbox'),
      input: $(q ? 'fh-query' : 'fh-device-search'),
      apply: q
        ? function (text, run) { $('fh-query').value = text; if (run) submitQuery(); }
        : function (text) { $('fh-device-search').value = text; setDeviceFilter(text); }
    });
  }

  // ---- wiring -------------------------------------------------------------
  function wire() {
    BLD.init();

    document.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-action]');
      if (b) { handleAction(b.getAttribute('data-action')); return; }
    });

    $('fh-querybar').addEventListener('submit', function (ev) {
      ev.preventDefault();
      submitQuery();
    });

    $('fh-query').addEventListener('keydown', function (ev) {
      if (ev.key === 'Tab') { ev.preventDefault(); tabComplete(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); recall(-1); }
      else if (ev.key === 'ArrowDown') { ev.preventDefault(); recall(1); }
      else if (ev.key === 'Enter') { S.histBuf = null; }
    });

    // The fix button and the example chips both write a query and run it, so
    // an error is one click from being corrected and the help card is one
    // click from being tried.
    $('fh-query-msg').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-fix]');
      if (!b) return;
      $('fh-query').value = b.getAttribute('data-fix');
      submitQuery();
    });
    $('fh-modal-body').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-example]');
      if (!b) return;
      $('fh-query').value = b.getAttribute('data-example');
      NS.menu.closeModal();
      submitQuery();
    });

    var logScroll = $('fh-log-scroll');
    logScroll.addEventListener('scroll', function () {
      // Follow disengages the moment the reader scrolls away from the bottom,
      // and re-engages when they come back, which is how a real pager behaves.
      if (S.follow && !atBottom(logScroll)) {
        S.follow = false;
        $('fh-log-follow').classList.remove('on');
      }
      paintLogs();
    });
    logScroll.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-row]');
      if (!r) return;
      S.selectedRow = parseInt(r.getAttribute('data-row'), 10);
      paintLogs();
      paintDetail();
      selectTab('detail');
    });

    var devScroll = $('fh-device-scroll');
    devScroll.addEventListener('scroll', paintDevices);
    devScroll.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-device]');
      if (!r) return;
      var host = r.getAttribute('data-device');
      S.selectedHost = (S.selectedHost === host) ? null : host;
      $('fh-query').value = S.selectedHost ? 'host=' + S.selectedHost : '';
      submitQuery();
      paintDevices();
    });
    devScroll.addEventListener('dblclick', function (ev) {
      var r = ev.target.closest('[data-device]');
      if (!r) return;
      selectTab('console');
    });

    $('fh-device-search').addEventListener('input', function (ev) {
      setDeviceFilter(ev.target.value);
    });

    $('fh-tabs').addEventListener('click', function (ev) {
      var t = ev.target.closest('[data-tab]');
      if (t) selectTab(t.getAttribute('data-tab'));
    });

    // The narrow-viewport pane switcher. body[data-pane] is what the
    // breakpoint selects on, and it is set here from the first paint so a
    // narrow window never renders with every pane hidden.
    $('fh-paneswitch').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-pane]');
      if (b) selectPane(b.getAttribute('data-pane'));
    });

    window.addEventListener('resize', function () {
      S.rowHeight = sizeFromToken('--fh-row-h', 22);
      S.devRowHeight = sizeFromToken('--fh-devrow-h', 34);
      paintLogs();
      paintDevices();
    });
  }

  function selectPane(name) {
    BLD.close();
    S.pane = name;
    document.body.setAttribute('data-pane', name);
    var btns = $('fh-paneswitch').querySelectorAll('[data-pane]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('on', btns[i].getAttribute('data-pane') === name);
    }
    paintLogs();
    paintDevices();
  }

  function selectTab(name) {
    S.tab = name;
    var tabs = $('fh-tabs').querySelectorAll('[data-tab]');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-tab') === name;
      tabs[i].classList.toggle('fh-tab-on', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    $('fh-detail-body').hidden = name !== 'detail';
    $('fh-console-body').hidden = name !== 'console';
    $('fh-context-body').hidden = name !== 'context';
  }

  NS.ui = {
    init: init, state: state, runQuery: runQuery, submitQuery: submitQuery,
    paintLogs: paintLogs, paintDevices: paintDevices, paintDetail: paintDetail,
    selectTab: selectTab, handleAction: handleAction
  };
})(window.Firehose = window.Firehose || {});
