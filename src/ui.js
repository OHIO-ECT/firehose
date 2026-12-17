/*
 * Firehose interaction: every handler and all mutable state.
 *
 *   init(w) ............ take a freshly built world and draw everything
 *   runQuery(src) ...... parse, run, paint, diagnose
 *   showScreen(name) ... 'dash' or 'collector'; every environment opens on dash
 *   openQuery(q, row) .. run a query in the collector, optionally decoding a row
 *   state() ............ the session object, for the dev harness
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
 * SESSION STATE LIVES HERE, AND ONLY resume.js KEEPS IT. snapshot() reports
 * the work on screen and restore() puts a vetted snapshot back (U15); nothing
 * else in this file reads or writes storage.
 */
(function (NS) {
  'use strict';

  var model = NS.model, Q = NS.query, R = NS.render, BLD = NS.builder, DASH = NS.dash, CASES = NS.cases;
  // P1: the next submitted query counts toward the case being worked unless
  // a case's own reveal chip ran it.
  var countNext = true;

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
      pane: (S && S.pane) || 'collector',
      // Every environment opens on the dashboard (user direction, 2026-10-07).
      // The range chips and the table twins are the reader's own choices, so
      // they carry over to the next environment like the raw/grid view does.
      screen: 'dash',
      dashRange: (S && S.dashRange) || 'all',
      dashTables: (S && S.dashTables) || {},
      // U16: the dashboard search belongs to this environment (its hosts and
      // sites are this world's), so it starts empty; so does the colour slot
      // memory, which keeps an entity's colour while it stays on screen.
      dashSearch: '',
      dashDraft: null,
      dashError: null,
      dashSlots: { app: {}, role: {}, host: {} },
      dashModel: null,
      dashKey: ''
    };
    // P1: Cases is a mode carried in the code, so it is on exactly when the
    // code says so, and its panel opens with it.
    S.cases = (w.parsed && w.parsed.cases && CASES) ? newCases(w, true) : null;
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
    showScreen('dash');
    paintCases();
    return w;
  }

  function state() { return S; }

  // ---- scale readout ------------------------------------------------------
  function refreshScale() {
    var w = S.w;
    $('fh-scale-tier').textContent = w.tier.name + ' tier';
    $('fh-scale-sub').textContent = w.org.name + ', ' + w.devices.length.toLocaleString()
      + ' device' + (w.devices.length === 1 ? '' : 's') + ', ' + w.sites.length + ' site' + (w.sites.length === 1 ? '' : 's');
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
    // P2: every query run while a case is being worked counts toward its
    // par, except running the same text twice in a row and a reveal chip.
    if (S.cases && countNext && v.trim() && v !== S.cases.lastCounted) {
      var ci = CASES.current(S.cases.prog);
      if (ci >= 0) {
        var pc = S.cases.prog[ci];
        pc.q++;
        if (pc.qs.length < 100) pc.qs.push(v);     // P4: what the badges read
        S.cases.lastCounted = v;
      }
    }
    countNext = true;
    S.histBuf = null;
    S.selectedRow = -1;
    $('fh-log-scroll').scrollTop = 0;
    runQuery(v);
    paintDetail();
    if (S.cases) paintCases();
  }

  // ---- cases (P1, P2) -----------------------------------------------------
  /*
   * The panel is a body-level fixed sibling under the toolbar, like the
   * drawer and the builder, so no pane's overflow can clip it. Open, it takes
   * --fh-cases-w off the right of the panes and the dashboard on a wide
   * window and lies over them on a narrow one. cases.js draws it; everything
   * that changes it is here.
   */
  function newCases(w, open) {
    var list = CASES.build(w);
    return { list: list, prog: CASES.fresh(list), open: !!open, msg: '', bad: false, lastCounted: null };
  }

  function placeCases() {
    var panel = $('fh-cases'), bar = document.querySelector('.fh-toolbar');
    if (panel && bar) panel.style.top = Math.round(bar.getBoundingClientRect().bottom) + 'px';
  }

  function paintCases() {
    var btn = $('fh-cases-btn'), panel = $('fh-cases');
    if (!btn || !panel) return;
    var on = !!S.cases, open = on && S.cases.open;
    btn.hidden = !on;
    btn.setAttribute('aria-pressed', open ? 'true' : 'false');
    panel.hidden = !open;
    document.body.classList.toggle('fh-cases-open', open);
    if (!open) return;
    // A repaint replaces the answer box, so carry what is typed in it.
    var old = $('fh-case-input'), draft = old ? old.value : '', focused = !!old && document.activeElement === old;
    var ci = CASES.current(S.cases.prog);
    panel.textContent = '';
    panel.appendChild(CASES.render(S.cases.list, S.cases.prog, {
      msg: S.cases.msg, msgBad: S.cases.bad, queries: ci >= 0 ? S.cases.prog[ci].q : 0,
      next: ci < 0 ? CASES.nextCode(S.w) : null,
      badges: ci < 0 ? caseBadges() : null
    }));
    var inp = $('fh-case-input');
    if (inp) {
      inp.value = draft;
      if (focused) inp.focus();
    }
    placeCases();
  }

  // P4: worked out once per finished set, because Pivot re-runs queries and
  // the panel repaints after every query the student goes on to run.
  function caseBadges() {
    var key = JSON.stringify(S.cases.prog);
    if (!S.cases.badgeMemo || S.cases.badgeMemo.key !== key) {
      S.cases.badgeMemo = { key: key, list: CASES.badges(S.w, S.cases.list, S.cases.prog) };
    }
    return S.cases.badgeMemo.list;
  }

  /*
   * P6: the hand-in report, in a text box to copy and a data: link to
   * download, both of which work from file://. cases.js writes the text;
   * menu.js owns the modal. Copy prefers the clipboard API and falls back to
   * selecting the text, which is what a student does by hand anyway.
   */
  function caseReport() {
    var ci = CASES.current(S.cases.prog);
    if (ci >= 0) return;
    var lines = CASES.report(S.w, S.cases.list, S.cases.prog,
      { next: CASES.nextCode(S.w), badges: caseBadges(), when: new Date() });
    if (!lines) return;
    var text = lines.join('\n');
    var f = document.createDocumentFragment();
    f.appendChild(R.el('p', null, 'Your marks, your badges and every query you ran, for handing in. '
      + 'Copy it into your hand-in, or download it as a text file. If your instructor asks for '
      + 'your completion code, it is the Completion line near the top.'));
    var ta = R.el('textarea', 'fh-copybox fh-report-box');
    ta.id = 'fh-report-text';
    ta.readOnly = true;
    ta.wrap = 'off';
    ta.spellcheck = false;
    ta.setAttribute('aria-label', 'Hand-in report');
    ta.value = text;
    f.appendChild(ta);
    var row = R.el('div', 'fh-report-row');
    var copy = R.el('button', 'fh-btn fh-btn-primary', 'Copy');
    copy.type = 'button';
    copy.setAttribute('data-action', 'copy-report');
    row.appendChild(copy);
    var a = R.el('a', 'fh-btn', 'Download .txt');
    a.href = 'data:text/plain;charset=utf-8,' + encodeURIComponent(text);
    a.download = 'firehose-' + S.w.code + '-cases.txt';
    row.appendChild(a);
    var status = R.el('span', 'fh-report-status');
    status.id = 'fh-report-status';
    status.setAttribute('aria-live', 'polite');
    row.appendChild(status);
    f.appendChild(row);
    NS.menu.modal('Hand-in report', f, { wide: true });
  }

  function copyReport() {
    var ta = $('fh-report-text'), status = $('fh-report-status');
    if (!ta) return;
    function say(copied) {
      if (status) status.textContent = copied ? 'Copied.'
        : 'The text is selected: copy it with Ctrl+C, or Command+C on a Mac.';
    }
    // Selecting scrolls the box to its end, so only the fallback selects, and
    // once the copy has worked the box goes back to where it was. A copy that
    // failed leaves the text selected for the student to copy by hand.
    function bySelecting() {
      var ok = false, top = ta.scrollTop;
      ta.focus();
      ta.select();
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      if (ok) { ta.setSelectionRange(0, 0); ta.scrollTop = top; }
      say(ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ta.value).then(function () { say(true); }, bySelecting);
      return;
    }
    bySelecting();
  }

  // The panes and the dashboard change width when the panel opens or closes.
  function relayout() {
    S.rowHeight = sizeFromToken('--fh-row-h', 22);
    S.devRowHeight = sizeFromToken('--fh-devrow-h', 34);
    applyPanes();
    paintLogs();
    paintDevices();
    paintDash();
    placeCases();
  }

  function setCasesOpen(open) {
    if (!S.cases) return;
    S.cases.open = !!open;
    paintCases();
    relayout();
    if (open) { var inp = $('fh-case-input'); if (inp) inp.focus(); }
  }

  // Cases turned on or off from the menu: the code changes, the world does not.
  function setCases(on) {
    if (on && !S.cases) S.cases = newCases(S.w, true);
    else if (!on) S.cases = null;
    paintCases();
    relayout();
  }

  function caseAnswer() {
    var ci = CASES.current(S.cases.prog);
    if (ci < 0) return;
    var c = S.cases.list[ci], p = S.cases.prog[ci], inp = $('fh-case-input');
    var r = CASES.check(c, inp ? inp.value : '');
    if (r.malformed) {
      S.cases.msg = r.hint;
      S.cases.bad = true;
    } else if (r.ok) {
      p.st = 'solved';
      S.cases.msg = 'Case ' + c.n + ' solved.' + (ci + 1 < S.cases.list.length ? ' Case ' + (c.n + 1) + ' is open.' : '');
      S.cases.bad = false;
      S.cases.lastCounted = null;
      if (inp) inp.value = '';
    } else {
      p.miss++;
      S.cases.bad = true;
      S.cases.lastCounted = null;
      if (p.miss >= CASES.MAX_MISSES) {
        p.st = 'revealed';
        S.cases.msg = 'That was the third try, so case ' + c.n + ' shows its answer and the query that finds it.';
        if (inp) inp.value = '';
      } else {
        var left = CASES.MAX_MISSES - p.miss;
        S.cases.msg = 'Not quite. ' + left + ' tr' + (left === 1 ? 'y' : 'ies') + ' left.';
      }
    }
    paintCases();
  }

  function caseReveal() {
    var ci = CASES.current(S.cases.prog);
    if (ci < 0) return;
    S.cases.prog[ci].st = 'revealed';
    S.cases.msg = 'Case ' + (ci + 1) + ' shows its answer and the query that finds it.';
    S.cases.bad = false;
    S.cases.lastCounted = null;
    var inp = $('fh-case-input');
    if (inp) inp.value = '';
    paintCases();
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
    if (action === 'toggle-dash') { showScreen(S.screen === 'dash' ? 'collector' : 'dash'); return; }
    if (action === 'toggle-cases') { setCasesOpen(!(S.cases && S.cases.open)); return; }
    if (action === 'open-company') { NS.menu.showCompany(); return; }
    if (action === 'build-query') { toggleBuilder('query'); return; }
    if (action === 'build-devices') { toggleBuilder('devices'); return; }
    if (action === 'open-help') { NS.menu.modal('Query reference', R.helpCard()); return; }
    if (action === 'copy-report') { copyReport(); return; }
    if (action === 'close-modal') { NS.menu.closeModal(); return; }
    if (action === 'new-environment') { NS.app.startEnvironment(NS.codes.randomCode()); return; }
    if (action === 'resume-yes') { NS.app.resumeChoice(true); return; }
    if (action === 'resume-no') { NS.app.resumeChoice(false); return; }
  }

  /*
   * The filter builder, one per box. builder.js never calls back into this
   * file by name; the apply callback handed to it here is the only way a
   * choice made in the panel reaches the box, which keeps the dependency
   * pointing one way.
   */
  function toggleBuilder(kind) {
    // The dashboard's Add filter is the query builder on the dashboard box,
    // and what it adds is applied at once, as Wazuh's Add filter is.
    if (kind === 'dash') {
      BLD.toggle({
        kind: 'query',
        w: S.w,
        opener: $('fh-dash') && $('fh-dash').querySelector('[data-dash-addfilter]'),
        anchor: $('fh-dash-searchrow'),
        input: $('fh-dash-search'),
        apply: function (text) { applyDash(text); }
      });
      return;
    }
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

  // ---- dashboard and collector --------------------------------------------
  /*
   * Two screens share the space under the toolbar: the dashboard (dash.js)
   * and the collector's three panes. Every environment opens on the
   * dashboard (user direction, 2026-10-07). The toolbar button names where a
   * press goes, as Nightshift's does: Collector from the dashboard, Dashboard
   * from the panes. A cached index.html from before the dashboard has no
   * container, and stays on the panes rather than throwing.
   */
  function showScreen(name) {
    var dash = $('fh-dash'), btn = $('fh-dash-btn');
    if (!dash || !DASH) name = 'collector';
    S.screen = name;
    BLD.close();
    hideTip();
    var on = name === 'dash';
    if (dash) dash.hidden = !on;
    $('fh-main').hidden = on;
    document.body.setAttribute('data-screen', name);
    if (btn) {
      btn.textContent = on ? 'Collector' : 'Dashboard';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.title = on ? 'Go to the Collector: devices, the received stream, and the decoded message'
        : 'Back to the dashboard: the environment at a glance';
    }
    if (on) paintDash();
    else { applyPanes(); paintLogs(); paintDevices(); }
  }

  /*
   * The model is computed once per environment and range and kept, so a
   * repaint for a new width is drawing only. Charts are drawn at the width
   * they are shown at: draw, measure the chart box, and redraw once if the
   * width moved, which is Nightshift's way of keeping axis text at 11px.
   */
  var dashChartW = 0;
  function paintDash() {
    if (!S || S.screen !== 'dash' || !DASH || !$('fh-dash')) return;
    var host = $('fh-dash');
    var sc = DASH.scope(S.dashSearch, S.dashRange);
    var key = S.dashRange + '\u0000' + sc.src;
    if (!S.dashModel || S.dashKey !== key) {
      S.dashModel = DASH.model(S.w, { scope: sc, slots: S.dashSlots });
      S.dashKey = key;
    }
    // A repaint replaces the search box, so carry its focus and caret across.
    var act = document.activeElement, typing = !!act && act.id === 'fh-dash-search';
    var caret = typing ? act.selectionStart : 0;
    var top = host.scrollTop;
    var draw = function () {
      host.textContent = '';
      host.appendChild(DASH.render(S.dashModel, { chartW: dashChartW, tables: S.dashTables,
        draft: S.dashDraft, error: S.dashError }));
    };
    draw();
    var box = host.querySelector('.fh-dash-chartbox');
    var cw = box ? Math.floor(box.clientWidth) : 0;
    if (cw > 0 && Math.abs(cw - dashChartW) > 4) { dashChartW = cw; draw(); }
    host.scrollTop = top;
    if (typing && $('fh-dash-search')) {
      $('fh-dash-search').focus();
      try { $('fh-dash-search').setSelectionRange(caret, caret); } catch (e) {}
    }
  }

  /*
   * U16: the dashboard search. Everything that edits it (the box, a pill's
   * remove button, a press on a bar, a legend entry, a donut segment or a
   * column, the time picker and Add filter) ends here, through DASH.scope,
   * which refuses what the dashboard cannot honour. A refused search stays in
   * the box with the reason under it, and the panels keep the last search
   * that worked.
   */
  function applyDash(text) {
    var sc = DASH.scope(text, S.dashRange);
    BLD.close();
    if (sc.error) {
      S.dashDraft = String(text);
      S.dashError = sc.error;
      paintDash();
      return false;
    }
    S.dashSearch = sc.src;
    S.dashDraft = null;
    S.dashError = null;
    paintDash();
    return true;
  }
  function dashScope() { return DASH.scope(S.dashSearch, S.dashRange); }

  // First position of row r in a time-sorted result, or -1.
  function indexOfRow(rows, r) {
    var lo = 0, hi = rows.length;
    while (lo < hi) { var mid = (lo + hi) >>> 1; if (rows[mid] < r) lo = mid + 1; else hi = mid; }
    return (lo < rows.length && rows[lo] === r) ? lo : -1;
  }

  /*
   * Every drill down goes through here: the query is written into the box
   * and run, exactly as if it had been typed, so what the student sees in
   * the collector is the panel's search and nothing hidden. A row, when
   * given, is selected, scrolled to and decoded in Detail.
   */
  function openQuery(query, row, opts) {
    showScreen('collector');
    selectPane('collector');
    $('fh-query').value = query;
    if (opts && opts.uncounted) countNext = false;
    submitQuery();
    if (row >= 0 && S.res && S.res.kind === 'rows') {
      var idx = indexOfRow(S.res.rows, row);
      if (idx >= 0) {
        S.selectedRow = row;
        var sc = $('fh-log-scroll');
        sc.scrollTop = Math.max(0, idx * S.rowHeight - sc.clientHeight / 2);
        paintLogs();
        paintDetail();
        selectTab('detail');
      }
    }
  }

  // The health card's rows filter the device list, in the device box's own
  // grammar, so the student sees the term that did it.
  function openDeviceFilter(text) {
    showScreen('collector');
    selectPane('devices');
    $('fh-device-search').value = text;
    setDeviceFilter(text);
  }

  // One tooltip for the whole dashboard, fed by data-tip. Text only.
  function showTip(text, x, y) {
    var tip = $('fh-tip');
    if (!tip) return;
    tip.textContent = text;
    tip.hidden = false;
    var r = tip.getBoundingClientRect();
    var left = Math.min(window.innerWidth - r.width - 8, x + 14), top = y + 16;
    if (top + r.height > window.innerHeight - 8) top = y - r.height - 12;
    tip.style.left = Math.max(8, left) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
  }
  function hideTip() { var tip = $('fh-tip'); if (tip) tip.hidden = true; }

  // ---- pane splitters -----------------------------------------------------
  /*
   * Nightshift's splitters, ported (user direction, 2026-10-07: "Panes should
   * be resizeable"). Each one trades width between the two panes either side
   * of it: the first between Devices and the Collector, the second between
   * the Collector and Detail. A drag starts from the widths the panes are
   * actually drawn at, so nothing jumps, and pins Devices and Detail to
   * pixels; the Collector always takes the rest, because it is the work.
   * Double-click either one to go back to the stylesheet's split; arrow keys
   * move a focused splitter.
   *
   * The widths are what the reader asked for. applyPanes draws less than that
   * when the window is too narrow to fit them beside COL_MIN, without
   * forgetting the request, so shrinking the window and growing it back
   * restores the layout. Kept across a refresh only inside the resume
   * snapshot, with the rest of the work (U15).
   */
  var DEV_MIN = 180, SIDE_MIN = 220, COL_MIN = 380, KEY_STEP = 16;
  var devW = null, sideW = null;

  function clampPx(v, lo, hi) { return Math.max(lo, Math.min(v, hi)); }

  function drawnPanes() {
    return { d: $('fh-device-pane').getBoundingClientRect().width,
      s: $('fh-side-pane').getBoundingClientRect().width };
  }

  // Width the three panes share: the grid's content box less both splitters.
  function paneRoom() {
    var main = $('fh-main'), cs = getComputedStyle(main);
    return main.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      - $('fh-resize-dev').offsetWidth - $('fh-resize-side').offsetWidth;
  }

  // Hidden on a narrow screen, where one pane shows at a time, and while the
  // dashboard has the space.
  function splittersShown() { return !!$('fh-resize-dev') && $('fh-resize-dev').offsetParent !== null; }

  function applyPanes() {
    var main = $('fh-main');
    if (!$('fh-resize-dev')) return;
    if (devW == null) {
      main.style.removeProperty('--fh-devices-px');
      main.style.removeProperty('--fh-side-px');
    } else {
      var d = devW, s = sideW;
      if (splittersShown()) {
        var over = d + s + COL_MIN - paneRoom();
        var give = clampPx(over, 0, s - SIDE_MIN);
        s -= give; over -= give;
        if (over > 0) d = Math.max(DEV_MIN, d - over);
      }
      main.style.setProperty('--fh-devices-px', Math.round(d) + 'px');
      main.style.setProperty('--fh-side-px', Math.round(s) + 'px');
    }
    if (!splittersShown()) return;
    var dr = drawnPanes(), room = paneRoom();
    [['fh-resize-dev', dr.d, 'Devices'], ['fh-resize-side', dr.s, 'Detail']].forEach(function (x) {
      var el = $(x[0]);
      el.setAttribute('aria-valuenow', String(room > 0 ? Math.round(100 * x[1] / room) : 0));
      el.setAttribute('aria-valuetext', x[2] + ' pane ' + Math.round(x[1]) + ' pixels wide');
    });
  }

  function setSplit(which, dx, from) {
    if (which === 'dev') {
      devW = clampPx(from.d + dx, DEV_MIN, paneRoom() - from.s - COL_MIN);
      sideW = from.s;
    } else {
      devW = from.d;
      sideW = clampPx(from.s - dx, SIDE_MIN, paneRoom() - from.d - COL_MIN);
    }
    applyPanes();
    paintLogs();
    paintDevices();
  }

  function wirePanes() {
    if (!$('fh-resize-dev') || !$('fh-resize-side')) return;
    [['fh-resize-dev', 'dev'], ['fh-resize-side', 'side']].forEach(function (x) {
      var el = $(x[0]), which = x[1], drag = null;
      el.addEventListener('pointerdown', function (ev) {
        if (ev.button !== 0) return;
        ev.preventDefault();
        BLD.close();
        try { el.setPointerCapture(ev.pointerId); } catch (e) {}
        drag = { x: ev.clientX, from: drawnPanes(), id: ev.pointerId };
        el.classList.add('dragging');
        document.body.classList.add('fh-dragging-col');
      });
      el.addEventListener('pointermove', function (ev) {
        if (drag && ev.pointerId === drag.id) setSplit(which, ev.clientX - drag.x, drag.from);
      });
      function endDrag() {
        if (!drag) return;
        try { el.releasePointerCapture(drag.id); } catch (e) {}
        drag = null;
        el.classList.remove('dragging');
        document.body.classList.remove('fh-dragging-col');
      }
      el.addEventListener('pointerup', endDrag);
      el.addEventListener('pointercancel', endDrag);
      el.addEventListener('dblclick', function () { devW = sideW = null; applyPanes(); paintLogs(); paintDevices(); });
      el.addEventListener('keydown', function (ev) {
        var dx = ev.key === 'ArrowLeft' ? -KEY_STEP : (ev.key === 'ArrowRight' ? KEY_STEP : 0);
        if (!dx) return;
        ev.preventDefault();
        setSplit(which, dx, drawnPanes());
      });
    });
    // Zoom, a docked devtools panel and device emulation can resize the grid
    // without a window resize event, so the grid itself is observed too.
    // applyPanes is idempotent, so running twice is free.
    if (window.ResizeObserver) new ResizeObserver(applyPanes).observe($('fh-main'));
  }

  // ---- wiring -------------------------------------------------------------
  function wire() {
    BLD.init();
    wirePanes();

    // The dashboard: its search, pills, picker and drill downs, and its one
    // tooltip. A press writes a term (data-dash-pill) or opens a search in
    // the Collector (data-dash-query); the innermost wins, so the host link
    // in an alerts row filters rather than opening the row.
    var dash = $('fh-dash');
    if (dash) {
      dash.addEventListener('click', function (ev) {
        var t = ev.target;
        var un = t.closest('[data-dash-unpill]');
        if (un) { applyDash(DASH.withoutPill(dashScope(), parseInt(un.getAttribute('data-dash-unpill'), 10))); return; }
        var pl = t.closest('[data-dash-pill]');
        if (pl) { applyDash(DASH.withTerm(dashScope(), pl.getAttribute('data-dash-pill'))); return; }
        if (t.closest('[data-dash-update]')) { applyDash($('fh-dash-search') ? $('fh-dash-search').value : S.dashSearch); return; }
        if (t.closest('[data-dash-addfilter]')) { toggleBuilder('dash'); return; }
        var tb = t.closest('[data-dash-table]');
        if (tb) {
          var k = tb.getAttribute('data-dash-table');
          S.dashTables[k] = !S.dashTables[k];
          paintDash();
          return;
        }
        var f = t.closest('[data-dash-devfilter]');
        if (f) { openDeviceFilter(f.getAttribute('data-dash-devfilter')); return; }
        var qb = t.closest('[data-dash-query]');
        if (qb) {
          var row = qb.getAttribute('data-dash-row');
          openQuery(qb.getAttribute('data-dash-query'), row === null ? -1 : parseInt(row, 10));
        }
      });
      // A preset replaces any window written in the search, as a second
      // window in the query bar replaces the first.
      dash.addEventListener('change', function (ev) {
        if (ev.target.id !== 'fh-dash-range' || ev.target.value === 'custom') return;
        S.dashRange = ev.target.value;
        applyDash(BLD.setClause(S.dashSearch, '', 'window').trim());
      });
      // Typing edits a draft; Enter or Update applies it. The button says
      // which it would do without a repaint under the cursor.
      dash.addEventListener('input', function (ev) {
        if (ev.target.id !== 'fh-dash-search') return;
        S.dashDraft = ev.target.value;
        var up = dash.querySelector('[data-dash-update]'), dirty = ev.target.value.trim() !== S.dashSearch;
        if (up) { up.textContent = dirty ? 'Update' : 'Refresh'; up.classList.toggle('fh-btn-primary', dirty); }
      });
      // Chart marks and alert rows are not buttons, so Enter and Space are
      // wired here.
      dash.addEventListener('keydown', function (ev) {
        if (ev.target.id === 'fh-dash-search') {
          if (ev.key === 'Enter') { ev.preventDefault(); applyDash(ev.target.value); }
          return;
        }
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        var tag = ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
        if (tag === 'button' || tag === 'select' || tag === 'input') return;
        var hit = ev.target.closest && ev.target.closest('[data-dash-pill]');
        if (hit) { ev.preventDefault(); applyDash(DASH.withTerm(dashScope(), hit.getAttribute('data-dash-pill'))); return; }
        var rw = ev.target.closest && ev.target.closest('tr[data-dash-query]');
        if (rw) {
          ev.preventDefault();
          openQuery(rw.getAttribute('data-dash-query'), parseInt(rw.getAttribute('data-dash-row'), 10));
        }
      });
      dash.addEventListener('pointermove', function (ev) {
        var t = ev.target.closest && ev.target.closest('[data-tip]');
        if (t) showTip(t.getAttribute('data-tip'), ev.clientX, ev.clientY);
        else hideTip();
      });
      dash.addEventListener('pointerleave', hideTip);
      // Focusing a column scrolls it into view, and that scroll must not take
      // away the tooltip the focus just showed: a focused column keeps its
      // tip, moved with it. Anything else hides on scroll.
      function tipForFocus() {
        var a = document.activeElement;
        if (!a || !dash.contains(a) || !a.getAttribute || !a.getAttribute('data-tip')) return false;
        var rc = a.getBoundingClientRect();
        showTip(a.getAttribute('data-tip'), rc.left + rc.width / 2, rc.top);
        return true;
      }
      dash.addEventListener('scroll', function () { if (!tipForFocus()) hideTip(); });
      dash.addEventListener('focusin', tipForFocus);
      dash.addEventListener('focusout', hideTip);
    }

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
    // An example run from Getting Started or the help card lands in the
    // collector even when the dashboard is up, because that is where it runs.
    $('fh-modal-body').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-example]');
      if (!b) return;
      NS.menu.closeModal();
      openQuery(b.getAttribute('data-example'), -1);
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

    window.addEventListener('resize', relayout);

    // P1: the Cases panel. Its answer box submits, and its buttons carry
    // data-case-* rather than data-action, so only this listener sees them.
    var cp = $('fh-cases');
    if (cp) {
      cp.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (S.cases) caseAnswer();
      });
      cp.addEventListener('click', function (ev) {
        if (!S.cases) return;
        if (ev.target.closest('[data-case-close]')) { setCasesOpen(false); return; }
        if (ev.target.closest('[data-case-show]')) { caseReveal(); return; }
        if (ev.target.closest('[data-case-report]')) { caseReport(); return; }
        var run = ev.target.closest('[data-case-run]');
        if (run) { openQuery(run.getAttribute('data-case-run'), -1, { uncounted: true }); return; }
        // P3: the ladder. The environment being left keeps its place.
        var next = ev.target.closest('[data-case-next]');
        if (next) NS.app.startEnvironment(next.getAttribute('data-case-next'));
      });
    }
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

  /*
   * U15: the work on screen, for resume.js to pack and to hand back. Read at
   * save time rather than reported by each handler, so every path that
   * changes the state (a typed query, a dashboard drill down, a fix button,
   * a splitter) is captured without any of them having to remember to.
   */
  function snapshot() {
    if (!S) return null;
    var dash = $('fh-dash'), tables = {};
    Object.keys(S.dashTables).forEach(function (k) { tables[k] = S.dashTables[k]; });
    return {
      query: S.query, draft: $('fh-query').value, history: S.history.slice(),
      deviceFilter: S.deviceFilter, selectedRow: S.selectedRow, selectedHost: S.selectedHost,
      screen: S.screen, view: S.view, forceFmt: S.forceFmt, follow: S.follow,
      tab: S.tab, pane: S.pane, dashRange: S.dashRange, dashTables: tables, dashSearch: S.dashSearch,
      devW: devW, sideW: sideW,
      scrollLog: $('fh-log-scroll').scrollTop, scrollDev: $('fh-device-scroll').scrollTop,
      scrollDash: dash ? dash.scrollTop : 0,
      cases: S.cases ? S.cases.prog.map(function (p) { return { st: p.st, q: p.q, miss: p.miss, qs: p.qs.slice() }; }) : null,
      casesOpen: S.cases ? S.cases.open : false
    };
  }

  /*
   * Put a vetted snapshot back on top of a freshly built environment. Every
   * field goes through the same functions a click would, so what comes back
   * is drawn exactly as it was made; the query is RUN again, never restored
   * from a saved result. Scroll positions wait a frame for the panes to have
   * their height.
   */
  function restore(s) {
    if (!S || !s) return;
    S.history = (s.history || []).slice();
    S.histBuf = null;

    S.view = s.view || 'raw';
    $('fh-log-view').textContent = S.view;
    $('fh-log-view').classList.toggle('on', S.view === 'grid');
    S.forceFmt = (S.w.tier.formatToggle && s.forceFmt != null) ? s.forceFmt : null;
    $('fh-log-format').textContent = S.forceFmt === null ? 'as 5424' : 'as 3164';
    $('fh-log-format').classList.toggle('on', S.forceFmt !== null);
    S.follow = !!s.follow;
    $('fh-log-follow').classList.toggle('on', S.follow);

    S.dashRange = s.dashRange || 'all';
    S.dashTables = {};
    (s.dashTables || []).forEach(function (k) { S.dashTables[k] = true; });
    // A saved search is used only if it still reads; a later version of the
    // dashboard rule must not be able to strand a student on an error.
    var dsc = DASH ? DASH.scope(s.dashSearch || '', S.dashRange) : null;
    S.dashSearch = dsc && !dsc.error ? dsc.src : '';
    S.dashDraft = null;
    S.dashError = null;
    S.dashModel = null;
    if ($('fh-dash')) $('fh-dash').textContent = '';
    devW = (s.devW != null) ? s.devW : null;
    sideW = (s.sideW != null) ? s.sideW : null;

    selectTab(s.tab || 'detail');
    selectPane(s.pane || 'collector');
    $('fh-device-search').value = s.deviceFilter || '';
    setDeviceFilter(s.deviceFilter || '');
    S.selectedHost = s.selectedHost || null;

    $('fh-query').value = s.query || '';
    runQuery(s.query || '');
    S.selectedRow = (s.selectedRow >= 0) ? s.selectedRow : -1;
    if ('draft' in s) $('fh-query').value = s.draft;

    showScreen(s.screen || 'dash');
    paintDevices();
    paintDetail();
    if (S.cases && s.cases) {
      S.cases.prog = s.cases.map(function (p) { return { st: p.st, q: p.q, miss: p.miss, qs: (p.qs || []).slice() }; });
      S.cases.open = !s.casesClosed;
      S.cases.msg = '';
      paintCases();
      relayout();
    }
    var put = function () {
      $('fh-log-scroll').scrollTop = s.scrollLog || 0;
      $('fh-device-scroll').scrollTop = s.scrollDev || 0;
      if ($('fh-dash')) $('fh-dash').scrollTop = s.scrollDash || 0;
      if (S.follow) scrollToEnd();
      paintLogs();
      paintDevices();
    };
    if (window.requestAnimationFrame) requestAnimationFrame(put); else put();
  }

  NS.ui = {
    init: init, state: state, runQuery: runQuery, submitQuery: submitQuery,
    paintLogs: paintLogs, paintDevices: paintDevices, paintDetail: paintDetail,
    paintDash: paintDash, showScreen: showScreen, openQuery: openQuery,
    selectTab: selectTab, handleAction: handleAction, snapshot: snapshot, restore: restore,
    setCases: setCases, setCasesOpen: setCasesOpen
  };
})(window.Firehose = window.Firehose || {});
