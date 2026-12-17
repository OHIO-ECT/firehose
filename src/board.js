/*
 * The faculty board (P7): students' completion codes pasted in, a row each,
 * sorted by any one mark.
 *
 *   read(text) ............ the rows, the lines to check and the lines skipped
 *   sorted(rows, key, dir)  the rows by one column, ties by student, then line
 *   COLUMNS ............... the sortable columns, and which way each sorts first
 *   csv(rows) ............. the rows as CSV, in the order given
 *   render(m) ............. the board as DOM (pure: no handlers, no state)
 *
 * ONE MARK AT A TIME, NEVER A SCORE. Every column sorts on its own and none is
 * added into another, the rule section 1 of CLAUDE.md sets for the whole tool:
 * five solved over many queries is a different student from three solved on
 * par, and one number would hide which.
 *
 * NOTHING IS STORED. menu.js keeps the paste for the visit, so closing the
 * board, or opening a student's environment and coming back, keeps it, and a
 * refresh forgets it. Names and marks never reach localStorage.
 *
 * A LINE IS A CODE AND A LABEL. Faculty paste from wherever the codes were
 * gathered, a spreadsheet's name and code columns or a run of hand-ins, so the
 * first FHC- code on a line is read and the rest of the line, less the
 * report's "Completion :" lead and the separators around it, names the row.
 * A line with no code is skipped and counted, so a whole report pasted in by
 * mistake still works and says how much it passed over.
 *
 * THE CODE IS CHECKED, NOT TRUSTED. cases.readCompletion refuses a mistyped
 * code and marks that contradict one another, and the board lists each such
 * line with the reason. It cannot refuse a forged one; TODO P7 accepted that,
 * so the board is for practice and the guides say so.
 */
(function (NS) {
  'use strict';

  var K = NS.cases;
  var ANY = new RegExp(K.COMPLETION_RE.source, 'gi');
  var NEAR = /FHC-/i;
  var TOTAL = K.SKILLS.length;

  var COLUMNS = [
    { key: 'label', label: 'Student', first: 1 },
    { key: 'tier', label: 'Tier', first: 1 },
    { key: 'solved', label: 'Solved', first: -1, num: true, title: 'Cases solved, of ' + TOTAL },
    { key: 'onPar', label: 'On par', first: -1, num: true, title: 'Cases solved within par, of ' + TOTAL },
    { key: 'misses', label: 'Misses', first: 1, num: true, title: 'Wrong answers, across all five' },
    { key: 'revealed', label: 'Revealed', first: 1, num: true, title: 'Cases revealed by Show me or three misses' },
    { key: 'queries', label: 'Queries', first: 1, num: true, title: 'Queries that counted toward a case, across all five' },
    { key: 'badges', label: 'Badges', first: -1, title: 'Badges earned, sorted by how many' }
  ];
  var BY_KEY = {};
  COLUMNS.forEach(function (c) { BY_KEY[c.key] = c; });

  var WHY = {
    check: 'the check characters do not match, so the code was mistyped or changed.',
    environment: 'the environment in it is not one this version of Firehose can open with Cases.',
    marks: 'its marks contradict one another, so it was changed by hand.'
  };

  var BADGE_LABEL = {};
  K.BADGES.forEach(function (b) { BADGE_LABEL[b.key] = b.label; });

  function some(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  // What is left of a line once its code is out: the student's name, or ''.
  function labelOf(rest) {
    return rest.replace(/\s+/g, ' ')
      .replace(/^[\s,;:|]*completion\s*:?/i, '')
      .replace(/completion\s*:?[\s,;:|]*$/i, '')
      .replace(/^[\s,;:|]+|[\s,;:|]+$/g, '');
  }

  function read(text) {
    var rows = [], problems = [], skipped = [], seen = {};
    String(text == null ? '' : text).split(/\r?\n/).forEach(function (line, i) {
      var n = i + 1;
      if (!line.trim()) return;
      var codes = line.match(ANY);
      if (!codes) {
        if (NEAR.test(line)) {
          problems.push('Line ' + n + ': a completion code is FHC- and 22 letters and digits, and this one is not.');
        } else {
          skipped.push(n);
        }
        return;
      }
      // Every code comes out, or a second one would be read as the name.
      var label = labelOf(line.replace(ANY, ' '));
      var who = 'Line ' + n + (label ? ' (' + label + ')' : '');
      var r = K.readCompletion(codes[0]);
      if (r.error) { problems.push(who + ': ' + WHY[r.error]); return; }
      if (codes.length > 1) problems.push(who + ' holds ' + codes.length + ' codes; only the first was read.');
      if (seen[r.code]) problems.push('Lines ' + seen[r.code] + ' and ' + n + ' hold the same completion code.');
      else seen[r.code] = n;
      rows.push({
        line: n, label: label || 'Line ' + n, code: r.code, env: r.env, tier: r.tier, scaleIdx: r.scaleIdx,
        solved: r.solved, onPar: r.onPar, misses: r.misses, revealed: r.revealed,
        queries: r.queries, capped: r.capped, badges: r.badges
      });
    });
    return { rows: rows, problems: problems, skipped: skipped };
  }

  function valueOf(row, key) {
    if (key === 'label') return row.label.toLowerCase();
    if (key === 'tier') return row.scaleIdx;
    if (key === 'badges') return row.badges.length;
    return row[key];
  }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  function sorted(rows, key, dir) {
    if (!BY_KEY[key]) key = 'label';
    dir = dir < 0 ? -1 : 1;
    return rows.slice().sort(function (a, b) {
      return cmp(valueOf(a, key), valueOf(b, key)) * dir
        || cmp(a.label.toLowerCase(), b.label.toLowerCase()) || a.line - b.line;
    });
  }

  function queriesText(row) { return row.queries + (row.capped ? '+' : ''); }
  function badgesText(row) {
    return row.badges.length ? row.badges.map(function (k) { return BADGE_LABEL[k]; }).join(', ') : 'none';
  }

  /*
   * A cell a spreadsheet would run as a formula is opened with an apostrophe:
   * the label is whatever was on the pasted line, and a hand-in can put
   * anything there.
   */
  function cell(v) {
    var s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function csv(rows) {
    var out = [['Student', 'Environment', 'Tier', 'Solved', 'On par', 'Misses', 'Revealed', 'Queries', 'Badges',
      'Completion code'].join(',')];
    rows.forEach(function (r) {
      out.push([r.label, r.env, r.tier, r.solved, r.onPar, r.misses, r.revealed, queriesText(r), badgesText(r), r.code]
        .map(cell).join(','));
    });
    return out.join('\r\n') + '\r\n';
  }

  // ---- the board ---------------------------------------------------------------
  function el(tag, cls, text) { return NS.render.el(tag, cls, text); }

  /*
   * m.read is read(text); m.key and m.dir are the sort. Every column header
   * is a button carrying data-board-sort, and every environment a button
   * carrying data-board-open; menu.js listens on the modal for both.
   */
  function render(m) {
    var f = document.createDocumentFragment(), rd = m.read;
    if (!rd.rows.length && !rd.problems.length) {
      f.appendChild(el('p', 'fh-note', rd.skipped.length
        ? 'No completion codes yet: ' + some(rd.skipped.length, 'line') + ' read, none holding one.'
        : 'Paste codes above and the board fills in as you go.'));
      return f;
    }
    var key = BY_KEY[m.key] ? m.key : 'label', dir = m.dir < 0 ? -1 : 1;
    var rows = sorted(rd.rows, key, dir);

    if (rows.length) {
      f.appendChild(el('p', 'fh-board-count', some(rows.length, 'student') + '. Press a column to sort by '
        + 'it and again to reverse it. Each mark stands on its own; none is added into a score.'));
      var wrap = el('div', 'fh-board-wrap');
      var t = el('table', 'fh-board-table');
      var head = el('tr');
      COLUMNS.forEach(function (c, i) {
        var th = el('th', c.num ? 'is-num' : null);
        th.setAttribute('scope', 'col');
        if (c.key === key) th.setAttribute('aria-sort', dir > 0 ? 'ascending' : 'descending');
        var b = el('button', 'fh-board-sort', c.label + (c.key === key ? (dir > 0 ? ' ▲' : ' ▼') : ''));
        b.type = 'button';
        b.setAttribute('data-board-sort', c.key);
        if (c.title) b.title = c.title;
        th.appendChild(b);
        head.appendChild(th);
        if (i === 1) {
          var env = el('th', null, 'Environment');
          env.setAttribute('scope', 'col');
          head.appendChild(env);
        }
      });
      var thead = el('thead');
      thead.appendChild(head);
      t.appendChild(thead);
      var tb = el('tbody');
      rows.forEach(function (r) {
        var tr = el('tr');
        tr.setAttribute('data-board-row', String(r.line));
        tr.appendChild(el('td', 'fh-board-name', r.label));
        tr.appendChild(el('td', null, r.tier));
        var envTd = el('td', 'fh-board-env');
        var open = el('button', 'fh-linkbtn fh-board-open', r.env);
        open.type = 'button';
        open.setAttribute('data-board-open', r.env);
        open.title = 'Open this environment, with Cases on, to check the work';
        envTd.appendChild(open);
        tr.appendChild(envTd);
        tr.appendChild(el('td', 'is-num', String(r.solved)));
        tr.appendChild(el('td', 'is-num', String(r.onPar)));
        tr.appendChild(el('td', 'is-num', String(r.misses)));
        tr.appendChild(el('td', 'is-num', String(r.revealed)));
        tr.appendChild(el('td', 'is-num', queriesText(r)));
        tr.appendChild(el('td', null, badgesText(r)));
        tb.appendChild(tr);
      });
      t.appendChild(tb);
      wrap.appendChild(t);
      f.appendChild(wrap);
      if (rows.some(function (r) { return r.capped; })) {
        f.appendChild(el('p', 'fh-note', 'A + after Queries means a case ran past ' + K.Q_CAP
          + ' queries, where the code stops counting.'));
      }
    }

    if (rd.problems.length) {
      var box = el('div', 'fh-board-problems');
      box.appendChild(el('h4', null, 'Check ' + (rd.problems.length === 1 ? 'this line' : 'these lines')));
      var ul = el('ul');
      rd.problems.forEach(function (p) { ul.appendChild(el('li', null, p)); });
      box.appendChild(ul);
      f.appendChild(box);
    }
    if (rd.skipped.length) {
      var shown = rd.skipped.slice(0, 12).join(', ') + (rd.skipped.length > 12 ? ' and more' : '');
      f.appendChild(el('p', 'fh-note', some(rd.skipped.length, 'line') + ' with no completion code '
        + (rd.skipped.length === 1 ? 'was' : 'were') + ' skipped: ' + shown + '.'));
    }
    if (rows.length) {
      var row = el('div', 'fh-report-row');
      var a = el('a', 'fh-btn', 'Download .csv');
      a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv(rows));
      a.download = 'firehose-board.csv';
      a.title = 'The board as it is sorted now, for a spreadsheet';
      row.appendChild(a);
      f.appendChild(row);
    }
    return f;
  }

  NS.board = {
    COLUMNS: COLUMNS, read: read, sorted: sorted, csv: csv, render: render,
    firstDir: function (key) { return BY_KEY[key] ? BY_KEY[key].first : 1; }
  };
})(window.Firehose = window.Firehose || {});
