/*
 * Firehose query language: tokenize, parse, plan, execute, explain, diagnose.
 *
 *   tokenize(s) ........ tokens, or an error with a position
 *   parse(s) ........... {stages: [...]} or an error
 *   plan(w, ast) ....... which index drives, what intersects, what is residual
 *   run(w, ast, opts) .. {kind:'rows'|'table', ...}
 *   explain(w, res) .... the plan in student-readable lines
 *   diagnose(w, ast) ... why a query matched nothing
 *   HELP ............... the help card, as data
 *
 * TEACHABLE IN TEN MINUTES IS A HARD CONSTRAINT, not an aspiration. Bare text
 * greps. Six operators. Three time forms. One pipe. Anything that will not fit
 * on the help card does not ship.
 *
 * ERRORS ARE THE FEATURE. A query language lives or dies on what happens when
 * a student gets it wrong. Nothing here throws: every failure returns a
 * position, a message, a hint, and where a correction exists a `fix` string
 * the student can click to apply. Bounce a class off syntax errors and they
 * stop using the query bar, which collapses the whole exercise into guessing.
 *
 * THE DISPLAY CAP IS NOT AN ANALYSIS CAP. LIMIT_ROWS bounds what the pane
 * renders. Every aggregating stage runs over the FULL matched set, because a
 * `gap` that examined the first 5000 of 700,000 rows would report no loss on a
 * world built to have loss and nothing in the interface would say so.
 *
 * SEVERITY COMPARES BY URGENCY, NEVER BY NUMBER. `severity<=err` means err and
 * worse. See model.SEVERITIES: 0 is emerg and 7 is debug, so a comparison on
 * the raw number reads backwards from how every operator speaks.
 */
(function (NS) {
  'use strict';

  var model = NS.model, EI = NS.eventIndex;

  var DEADLINE_MS = 250;        // interactive budget, matched to the perf target
  var AGG_DEADLINE_MS = 2000;   // aggregates may take longer; they may not be wrong
  var LIMIT_ROWS = 250000;      // DISPLAY bound only

  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now)
      ? performance.now() : Date.now();
  }

  // ---- fields -------------------------------------------------------------
  /*
   * One table, read by the planner, the help card, the completer and the error
   * messages, so none of them can disagree about what a field is.
   *
   * `indexed` means eventindex.js carries an inverted index for it and the
   * planner may drive from it. Everything else is checked row by row.
   */
  var FIELDS = {
    host:     { key: 'host',     col: 'host', kind: 'dict', dict: 'host', indexed: true,  desc: 'the hostname on the message' },
    app:      { key: 'app',      col: 'app',  kind: 'dict', dict: 'app',  indexed: true,  desc: 'the app-name or tag' },
    severity: { key: 'severity', col: 'sev',  kind: 'sev',                indexed: true,  desc: 'emerg alert crit err warning notice info debug' },
    facility: { key: 'facility', col: 'fac',  kind: 'fac',                indexed: true,  desc: 'kern user mail daemon auth local0 to local7 and the rest' },
    src:      { key: 'src',      col: 'src',  kind: 'ip',                 indexed: true,  desc: 'source address, accepts a plain address or a CIDR' },
    seq:      { key: 'seq',      col: 'seq',  kind: 'num',                indexed: false, desc: 'device sequence number, -1 where the device does not emit them' },
    fmt:      { key: 'fmt',      col: 'fmt',  kind: 'fmt',                indexed: false, desc: 'rfc3164, rfc5424 or cisco' },
    msg:      { key: 'msg',      col: null,   kind: 'text',               indexed: false, desc: 'the message body' },
    role:     { key: 'role',     col: null,   kind: 'attr', attr: 'role', indexed: false, desc: 'the device role from the inventory' },
    site:     { key: 'site',     col: null,   kind: 'attr', attr: 'site', indexed: false, desc: 'the site from the inventory' },
    line:     { key: 'line',     col: null,   kind: 'text',               indexed: false, desc: 'host, app, severity, facility and message together' }
  };

  var ALIASES = {
    hostname: 'host', device: 'host', h: 'host',
    program: 'app', tag: 'app', appname: 'app', 'app-name': 'app',
    sev: 'severity', level: 'severity', priority: 'severity',
    fac: 'facility',
    source: 'src', ip: 'src', from: 'src',
    message: 'msg', text: 'msg', body: 'msg',
    format: 'fmt', sequence: 'seq', seqno: 'seq'
  };

  // Words that begin a pipeline stage. Typing one as a filter is the single
  // most confusing near-miss in the language, so it gets its own diagnostic.
  var STAGE_WORDS = {
    count: 1, sort: 1, unique: 1, head: 1, tail: 1, limit: 1, context: 1,
    rate: 1, gap: 1, silence: 1, first: 1, last: 1, join: 1
  };

  function resolveField(name) {
    var n = String(name || '').toLowerCase();
    if (FIELDS[n]) return FIELDS[n];
    if (ALIASES[n] && FIELDS[ALIASES[n]]) return FIELDS[ALIASES[n]];
    return null;
  }

  /*
   * Damerau-Levenshtein, for "did you mean". The transposition case is not a
   * refinement, it is the whole reason this works on real typing: plain
   * Levenshtein scores `hsot` against `host` as two edits, so a four-letter
   * field name with its middle letters swapped, which is the most common typo
   * there is, falls outside any threshold tight enough to be useful. Counting
   * a swap as one edit puts it back inside.
   */
  function editDist(a, b) {
    var m = a.length, n = b.length, i, j;
    if (!m) return n; if (!n) return m;
    var prev2 = [], prev = [], cur = [];
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur[0] = i;
      for (j = 1; j <= n; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (i > 1 && j > 1
          && a.charAt(i - 1) === b.charAt(j - 2)
          && a.charAt(i - 2) === b.charAt(j - 1)) {
          cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
        }
      }
      prev2 = prev.slice();
      for (j = 0; j <= n; j++) prev[j] = cur[j];
    }
    return prev[n];
  }

  function nearestFields(name) {
    var n = String(name || '').toLowerCase();
    var pool = Object.keys(FIELDS).concat(Object.keys(ALIASES));
    var lim = n.length <= 4 ? 1 : 3;
    var scored = [];
    for (var i = 0; i < pool.length; i++) {
      var d = editDist(n, pool[i]);
      if (d > 0 && d <= lim) scored.push({ w: pool[i], d: d });
    }
    scored.sort(function (a, b) { return (a.d - b.d) || (a.w < b.w ? -1 : 1); });
    var seen = {}, out = [];
    for (i = 0; i < scored.length && out.length < 3; i++) {
      var canon = FIELDS[scored[i].w] ? scored[i].w : ALIASES[scored[i].w];
      if (seen[canon]) continue;
      seen[canon] = 1; out.push(canon);
    }
    return out;
  }

  // ---- tokenizer ----------------------------------------------------------
  function classify(raw) {
    if (/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(raw)) return 'CIDR';
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(raw)) return 'IP';
    if (/^\d+(\.\d+)?[smhd]$/.test(raw)) return 'DUR';
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(raw)) return 'TIME';
    if (/^-?\d+(\.\d+)?$/.test(raw)) return 'NUM';
    return 'IDENT';
  }

  function tokenize(s) {
    var src = String(s == null ? '' : s);
    var toks = [], i = 0, n = src.length;

    while (i < n) {
      var c = src.charAt(i);

      if (/\s/.test(c)) { i++; continue; }

      if (c === '|') { toks.push({ k: 'PIPE', v: '|', at: i, len: 1 }); i++; continue; }
      if (c === '(') { toks.push({ k: 'LPAREN', v: '(', at: i, len: 1 }); i++; continue; }
      if (c === ')') { toks.push({ k: 'RPAREN', v: ')', at: i, len: 1 }); i++; continue; }
      if (c === ',') { toks.push({ k: 'COMMA', v: ',', at: i, len: 1 }); i++; continue; }

      // Regex literal. Case sensitivity is EXPLICIT via the i flag; there is
      // deliberately no hidden default, because a student who cannot see why
      // two searches differ learns nothing from either.
      if (c === '/') {
        var j = i + 1, esc = false, body = '';
        while (j < n) {
          var ch = src.charAt(j);
          if (esc) { body += ch; esc = false; j++; continue; }
          if (ch === '\\') { body += ch; esc = true; j++; continue; }
          if (ch === '/') break;
          body += ch; j++;
        }
        if (j >= n) {
          return { error: true, msg: 'this regex is missing its closing slash',
            at: i, len: 1, hint: 'write /pattern/ , or /pattern/i to ignore case.' };
        }
        var flags = '';
        j++;
        while (j < n && /[i]/.test(src.charAt(j))) { flags += src.charAt(j); j++; }
        toks.push({ k: 'REGEX', v: body, flags: flags, at: i, len: j - i });
        i = j;
        continue;
      }

      // Quoted string.
      if (c === '"' || c === "'") {
        var q = c, k = i + 1, sbody = '', sesc = false;
        while (k < n) {
          var sc = src.charAt(k);
          if (sesc) { sbody += sc; sesc = false; k++; continue; }
          if (sc === '\\') { sesc = true; k++; continue; }
          if (sc === q) break;
          sbody += sc; k++;
        }
        if (k >= n) {
          return { error: true, msg: 'this quoted value is missing its closing quote',
            at: i, len: 1, hint: 'close it with a matching ' + q + ' .' };
        }
        toks.push({ k: 'STR', v: sbody, at: i, len: k - i + 1 });
        i = k + 1;
        continue;
      }

      // Operators, longest first.
      var two = src.substr(i, 2);
      if (two === '<=' || two === '>=' || two === '!=' || two === '!~') {
        toks.push({ k: 'OP', v: two, at: i, len: 2 }); i += 2; continue;
      }
      if (c === '=' || c === '<' || c === '>' || c === '~') {
        toks.push({ k: 'OP', v: c, at: i, len: 1 }); i++; continue;
      }

      // A bare word runs to whitespace or a structural character.
      var start = i;
      while (i < n && !/[\s|(),=<>~!]/.test(src.charAt(i))) i++;
      if (i === start) {
        return { error: true, msg: 'this character does not belong here',
          at: start, len: 1, hint: 'remove it, or quote the value it is part of.' };
      }
      var word = src.slice(start, i);
      toks.push({ k: classify(word), v: word, at: start, len: word.length });
    }

    toks.push({ k: 'EOF', v: '', at: n, len: 0 });
    return toks;
  }

  // ---- parser -------------------------------------------------------------
  /*
   * Recursive descent with a closure-scoped cursor. Precedence ladder is
   * or -> and -> not -> primary. The no-spin guard in the term loop is
   * deliberate: a parser that can stand still on an unexpected token hangs the
   * page, which is a far worse failure than a bad error message.
   */
  function parse(s) {
    var toks = tokenize(s);
    if (toks && toks.error) return toks;
    var pos = 0;

    function peek() { return toks[pos]; }
    function next() { return toks[pos++]; }
    function lower(t) { return String(t && t.v || '').toLowerCase(); }

    function fail(msg, tok, hint, fix) {
      return { error: true, msg: msg, at: tok ? tok.at : 0, len: tok ? tok.len : 1,
        hint: hint || '', fix: fix || null };
    }

    // Shared per-search-stage state, written by the window and clock keywords
    // wherever they appear among the terms.
    var win = null, clock = null;

    function parseValue(f) {
      var t = peek();
      if (t.k === 'EOF' || t.k === 'PIPE') {
        return fail('this comparison has no value', t,
          'write ' + (f ? f.key : 'field') + '=something .');
      }
      next();
      return { t: t.k, v: t.v, flags: t.flags, raw: String(t.v), tok: t };
    }

    function parseInList(f, tok) {
      // field in (a, b, c)
      if (peek().k !== 'LPAREN') {
        return fail('in needs a bracketed list', peek(),
          'write ' + f.key + ' in (one, two, three) .',
          f.key + ' in (' + (peek().k === 'EOF' ? '' : peek().v) + ')');
      }
      next();
      var vals = [];
      for (;;) {
        var t = peek();
        if (t.k === 'RPAREN') { next(); break; }
        if (t.k === 'EOF') return fail('this list is missing its closing bracket', tok, 'add a ) .');
        if (t.k === 'COMMA') { next(); continue; }
        next();
        vals.push({ t: t.k, v: t.v, raw: String(t.v), tok: t });
      }
      if (!vals.length) return fail('this list is empty', tok, 'name at least one value.');
      return { k: 'in', f: f, vals: vals, tok: tok };
    }

    function parsePrimary() {
      var t = peek();

      if (t.k === 'LPAREN') {
        next();
        var inner = parseOr();
        if (inner && inner.error) return inner;
        if (peek().k !== 'RPAREN') return fail('this bracket is never closed', t, 'add a ) .');
        next();
        return inner;
      }

      if (t.k === 'REGEX') {
        next();
        return { k: 'cmp', f: FIELDS.line, op: '~',
          val: { t: 'REGEX', v: t.v, flags: t.flags, raw: '/' + t.v + '/', tok: t }, tok: t };
      }

      if (t.k === 'IDENT') {
        var word = lower(t);

        if (STAGE_WORDS[word] && toks[pos + 1] && toks[pos + 1].k !== 'OP') {
          var ex = 'severity<=err | ' + word + (word === 'count' ? ' by host' : '');
          return fail(word + ' is a stage, not a filter', t,
            'stages come after a filter and a | , for example ' + ex, ex);
        }

        var nx = toks[pos + 1];

        // field in (...)
        if (nx && nx.k === 'IDENT' && lower(nx) === 'in') {
          var fIn = resolveField(t.v);
          if (!fIn) return unknownField(t);
          next(); next();
          return parseInList(fIn, t);
        }

        // field op value
        if (nx && nx.k === 'OP') {
          var f = resolveField(t.v);
          if (!f) return unknownField(t);
          next();
          var opTok = next();
          var val = parseValue(f);
          if (val && val.error) return val;
          if ((opTok.v === '<' || opTok.v === '<=' || opTok.v === '>' || opTok.v === '>=')
            && f.kind !== 'sev' && f.kind !== 'num') {
            return fail(f.key + ' cannot be compared with ' + opTok.v, opTok,
              'ordering works on severity and seq. Use = or ~ for ' + f.key + ' .',
              f.key + '=' + val.raw);
          }
          return { k: 'cmp', f: f, op: opTok.v, val: val, tok: t };
        }
      }

      // Anything else is bare text, which greps.
      if (t.k === 'EOF' || t.k === 'PIPE' || t.k === 'RPAREN') {
        return fail('this filter is incomplete', t, 'add a term, or remove the trailing operator.');
      }
      next();
      return { k: 'cmp', f: FIELDS.line, op: '~',
        val: { t: 'STR', v: String(t.v), raw: String(t.v), tok: t }, tok: t };
    }

    function unknownField(t) {
      var near = nearestFields(t.v);
      return fail('there is no field named ' + t.v, t,
        near.length ? 'did you mean ' + near.join(', ') + '?' : 'type help to see the field list.',
        near.length ? near[0] + '=' : null);
    }

    function parseNot() {
      var t = peek();
      if (t.k === 'IDENT' && (lower(t) === 'not' || lower(t) === '-')) {
        next();
        var inner = parseNot();
        if (inner && inner.error) return inner;
        return { k: 'not', a: inner, tok: t };
      }
      return parsePrimary();
    }

    // `last 30m`, `since 14:00`, `between 13:45 14:15`, `by arrival|stated`.
    // All may appear anywhere among the terms, which is how an operator types.
    function tryWindowOrClock() {
      var t = peek();
      if (t.k !== 'IDENT') return null;
      var word = lower(t);

      if (word === 'last') {
        var d = toks[pos + 1];
        if (!d) return null;
        if (d.k === 'NUM') {
          return fail('a time window needs a unit', d,
            'use s, m, h or d, for example last ' + d.v + 'm.', 'last ' + d.v + 'm');
        }
        if (d.k !== 'DUR') return null;   // `last` as a stage, handled elsewhere
        next(); next();
        win = { kind: 'last', ms: durMs(d.v), tok: t };
        return true;
      }

      if (word === 'since') {
        var s1 = toks[pos + 1];
        if (!s1 || s1.k !== 'TIME') {
          return fail('since needs a clock time', s1 || t,
            'write since 14:00 , with hours and minutes.', 'since 14:00');
        }
        next(); next();
        win = { kind: 'since', from: s1.v, tok: t };
        return true;
      }

      if (word === 'between') {
        var a = toks[pos + 1], b = toks[pos + 2];
        if (!a || a.k !== 'TIME' || !b || b.k !== 'TIME') {
          return fail('between needs two clock times', a || t,
            'write between 13:45 14:15 .', 'between 13:45 14:15');
        }
        next(); next(); next();
        win = { kind: 'between', from: a.v, to: b.v, tok: t };
        return true;
      }

      if (word === 'by') {
        var c = toks[pos + 1];
        var cw = c ? String(c.v).toLowerCase() : '';
        if (cw !== 'arrival' && cw !== 'stated') return null;  // `count by host`
        next(); next();
        clock = cw;
        return true;
      }

      return null;
    }

    function parseAnd() {
      var node = null;
      for (;;) {
        var wc = tryWindowOrClock();
        if (wc && wc.error) return wc;
        if (wc) continue;

        var t = peek();
        if (t.k === 'EOF' || t.k === 'PIPE' || t.k === 'RPAREN') break;
        if (t.k === 'IDENT' && lower(t) === 'or') break;
        if (t.k === 'IDENT' && lower(t) === 'and') { next(); continue; }

        var before = pos;
        var right = parseNot();
        if (right && right.error) return right;
        if (pos === before) { next(); break; }        // no-spin guard
        node = node ? { k: 'and', a: node, b: right } : right;
      }
      return node;
    }

    function parseOr() {
      var left = parseAnd();
      if (left && left.error) return left;
      for (;;) {
        var t = peek();
        if (!(t.k === 'IDENT' && lower(t) === 'or')) break;
        next();
        var before = pos;
        var right = parseAnd();
        if (right && right.error) return right;
        if (pos === before) { next(); break; }        // no-spin guard
        left = { k: 'or', a: left, b: right };
      }
      return left;
    }

    function parseSearchStage() {
      win = null; clock = null;
      var where = parseOr();
      if (where && where.error) return where;
      return { op: 'search', where: where, window: win, clock: clock };
    }

    function needIdent(what) {
      var t = peek();
      if (t.k !== 'IDENT') return fail(what, t, '');
      next();
      return t;
    }

    function parseStage() {
      var t = peek();
      if (t.k !== 'IDENT') {
        return fail('a pipe has to be followed by a stage', t,
          'stages are count by, sort, unique, head, tail, context, rate, gap, silence, first, last and join on.');
      }
      var word = lower(t);
      next();

      if (word === 'count') {
        var by = peek();
        if (by.k === 'IDENT' && lower(by) === 'by') next();
        var fields = parseFieldList();
        if (fields && fields.error) return fields;
        if (!fields.length) {
          return fail('count needs a field to group by', t,
            'write count by host , or count by severity .', 'count by host');
        }
        return { op: 'count', fields: fields, tok: t };
      }

      if (word === 'unique') {
        var by2 = peek();
        if (by2.k === 'IDENT' && lower(by2) === 'by') next();
        var uf = parseFieldList();
        if (uf && uf.error) return uf;
        if (!uf.length) return fail('unique needs a field', t, 'write unique host .', 'unique host');
        return { op: 'unique', fields: uf, tok: t };
      }

      if (word === 'sort') {
        var dir = 'desc', nt = peek();
        if (nt.k === 'IDENT' && (lower(nt) === 'asc' || lower(nt) === 'desc')) { dir = lower(nt); next(); }
        return { op: 'sort', dir: dir, tok: t };
      }

      if (word === 'head' || word === 'tail' || word === 'limit') {
        var nn = peek();
        if (nn.k !== 'NUM') {
          return fail(word + ' needs a count', nn,
            'write ' + word + ' 20 .', word + ' 20');
        }
        next();
        return { op: word === 'limit' ? 'head' : word, n: Math.max(1, parseInt(nn.v, 10)), tok: t };
      }

      if (word === 'context') {
        var cn = peek();
        if (cn.k !== 'NUM') {
          return fail('context needs a number of lines', cn,
            'write context 3 to see three lines either side of each match.', 'context 3');
        }
        next();
        return { op: 'context', n: Math.max(0, parseInt(cn.v, 10)), tok: t };
      }

      if (word === 'rate') {
        var rd = peek();
        if (rd.k === 'NUM') {
          return fail('a rate bucket needs a unit', rd,
            'use s, m, h or d, for example rate ' + rd.v + 'm.', 'rate ' + rd.v + 'm');
        }
        if (rd.k !== 'DUR') {
          return fail('rate needs a bucket size', rd, 'write rate 1m .', 'rate 1m');
        }
        next();
        return { op: 'rate', ms: durMs(rd.v), label: rd.v, tok: t };
      }

      if (word === 'gap') return { op: 'gap', tok: t };

      if (word === 'silence') {
        var sd = peek();
        if (sd.k === 'NUM') {
          return fail('a silence window needs a unit', sd,
            'use s, m, h or d, for example silence ' + sd.v + 'm.', 'silence ' + sd.v + 'm');
        }
        if (sd.k !== 'DUR') {
          return fail('silence needs a window', sd,
            'write silence 10m to find devices quiet for ten minutes.', 'silence 10m');
        }
        next();
        return { op: 'silence', ms: durMs(sd.v), label: sd.v, tok: t };
      }

      if (word === 'first' || word === 'last') {
        var fb = peek(), ff = null;
        if (fb.k === 'IDENT' && lower(fb) === 'by') {
          next();
          var got = needIdent('first and last need a field after by');
          if (got && got.error) return got;
          ff = resolveField(got.v);
          if (!ff) return unknownField(got);
        }
        return { op: word === 'first' ? 'firstBy' : 'lastBy', f: ff, tok: t };
      }

      if (word === 'join') {
        var on = peek();
        if (!(on.k === 'IDENT' && lower(on) === 'on')) {
          return fail('join needs the word on', on,
            'write join on host (app=sshd) .', 'join on host (app=sshd)');
        }
        next();
        var jt = needIdent('join on needs a field');
        if (jt && jt.error) return jt;
        var jf = resolveField(jt.v);
        if (!jf) return unknownField(jt);
        if (peek().k !== 'LPAREN') {
          return fail('join needs a bracketed second search', peek(),
            'write join on ' + jf.key + ' (app=sshd) .', 'join on ' + jf.key + ' (app=sshd)');
        }
        next();
        var savedWin = win, savedClock = clock;
        var sub = parseOr();
        if (sub && sub.error) return sub;
        var subWin = win, subClock = clock;
        win = savedWin; clock = savedClock;
        if (peek().k !== 'RPAREN') {
          return fail('the join search is missing its closing bracket', jt, 'add a ) .');
        }
        next();
        return { op: 'join', f: jf, where: sub, window: subWin, clock: subClock, tok: t };
      }

      var nearStage = nearestStage(word);
      return fail(word + ' is not a stage', t,
        nearStage ? 'did you mean ' + nearStage + '?' : 'type help to see the stage list.',
        nearStage || null);
    }

    function parseFieldList() {
      var out = [];
      for (;;) {
        var t = peek();
        if (t.k === 'COMMA') { next(); continue; }
        if (t.k !== 'IDENT') break;
        if (STAGE_WORDS[lower(t)] && out.length) break;
        var f = resolveField(t.v);
        if (!f) return unknownField(t);
        next();
        out.push(f);
        if (peek().k !== 'COMMA') break;
      }
      return out;
    }

    var stages = [];
    var s0 = parseSearchStage();
    if (s0 && s0.error) return s0;
    stages.push(s0);

    while (peek().k === 'PIPE') {
      next();
      var st = parseStage();
      if (st && st.error) return st;
      stages.push(st);
    }

    if (peek().k !== 'EOF') {
      return fail('this part of the query was not understood', peek(),
        'separate stages with a | .');
    }

    return { stages: stages, src: String(s == null ? '' : s) };
  }

  function nearestStage(word) {
    var pool = Object.keys(STAGE_WORDS);
    var lim = word.length <= 4 ? 1 : 2, best = null, bd = Infinity;
    for (var i = 0; i < pool.length; i++) {
      var d = editDist(word, pool[i]);
      if (d < bd || (d === bd && best && pool[i] < best)) { bd = d; best = pool[i]; }
    }
    return (best && bd > 0 && bd <= lim) ? best : null;
  }

  function durMs(s) {
    var m = String(s).match(/^(\d+(?:\.\d+)?)([smhd])$/);
    if (!m) return 0;
    var v = parseFloat(m[1]);
    return v * ({ s: 1000, m: 60000, h: 3600000, d: 86400000 })[m[2]];
  }

  // ---- window resolution --------------------------------------------------
  /*
   * A clock time in a query is wall clock at the PRIMARY site, which is what a
   * student reads off the pane.
   *
   * `w.dayBase` is the UTC instant of local midnight at that site, so local
   * hh:mm is simply dayBase plus the seconds. Resolving against that rather
   * than against the runner's own midnight is what keeps `since 14:00`
   * reproducible on a laptop in a different timezone, which matters because
   * the headless harness and a student's machine must agree.
   */
  function resolveWindow(w, spec, nowT) {
    if (!spec) return { from: null, to: null };
    var end = (nowT === undefined || nowT === null) ? w.tEnd : nowT;
    if (spec.kind === 'last') return { from: end - spec.ms, to: null };
    function at(hhmmStr) {
      var p = String(hhmmStr).split(':');
      var h = parseInt(p[0], 10) || 0, mi = parseInt(p[1], 10) || 0, se = parseInt(p[2] || '0', 10) || 0;
      return w.dayBase + (h * 3600 + mi * 60 + se) * 1000;
    }
    if (spec.kind === 'since') return { from: at(spec.from), to: null };
    if (spec.kind === 'between') {
      var a = at(spec.from), b = at(spec.to);
      return { from: Math.min(a, b), to: Math.max(a, b) };
    }
    return { from: null, to: null };
  }

  // ---- value coercion -----------------------------------------------------
  function coerce(w, f, val) {
    if (f.kind === 'sev') {
      var s = model.sevByKey(val.raw);
      if (!s) {
        if (val.t === 'NUM') {
          var n = parseInt(val.raw, 10);
          if (n >= 0 && n <= 7) return { ok: true, sev: model.SEVERITIES[n] };
        }
        return { ok: false, msg: 'there is no severity called ' + val.raw,
          hint: 'they are emerg, alert, crit, err, warning, notice, info and debug, and lower is more severe.' };
      }
      return { ok: true, sev: s };
    }
    if (f.kind === 'fac') {
      var fc = model.facByKey(val.raw);
      if (!fc) {
        return { ok: false, msg: 'there is no facility called ' + val.raw,
          hint: 'they run kern, user, mail, daemon, auth, syslog and on to local0 through local7.' };
      }
      return { ok: true, fac: fc };
    }
    if (f.kind === 'ip') {
      if (val.t === 'CIDR') {
        var c = model.parseCidr(val.raw);
        if (!c) return { ok: false, msg: val.raw + ' is not a valid prefix', hint: 'write 10.14.3.0/24 .' };
        return { ok: true, cidr: c };
      }
      var ip = model.parseIp4(val.raw);
      if (!ip && val.raw !== '0.0.0.0') {
        return { ok: false, msg: val.raw + ' is not an address', hint: 'write 10.14.3.21 , or a prefix like 10.14.3.0/24 .' };
      }
      return { ok: true, ip: ip };
    }
    if (f.kind === 'fmt') {
      var key = String(val.raw).toLowerCase();
      for (var i = 0; i < model.FORMATS.length; i++) if (model.FORMATS[i].key === key) return { ok: true, fmt: i };
      return { ok: false, msg: 'there is no format called ' + val.raw, hint: 'they are rfc3164, rfc5424 and cisco.' };
    }
    if (f.kind === 'num') {
      var num = parseFloat(val.raw);
      if (!isFinite(num)) return { ok: false, msg: val.raw + ' is not a number', hint: '' };
      return { ok: true, num: num };
    }
    return { ok: true, str: String(val.raw) };
  }

  // ---- row text -----------------------------------------------------------
  /*
   * What bare text and `msg~` actually search.
   *
   * DELIBERATELY THE DECODED FIELDS AND THE MESSAGE BODY, not the raw wire
   * line. Two reasons, both worth stating in the help card rather than hiding:
   * searching the framing would make `Oct` match every row in a world, and
   * rendering 700,000 wire lines to grep them would cost more than the whole
   * query budget. This is also what a real collector's search box does.
   */
  function rowText(w, i) {
    return w.dict.host.get(w.host[i]) + ' '
      + (w.dict.app.get(w.app[i]) || '') + ' '
      + model.SEVERITIES[w.sev[i]].key + ' '
      + model.FACILITIES[w.fac[i]].key + ' '
      + model.msgText(w, i);
  }

  function attrOf(w, i, attr) {
    var m = w.hostAttr;
    if (!m) return '';
    var rec = m[w.host[i]];
    return (rec && rec[attr]) ? String(rec[attr]) : '';
  }

  // ---- compile ------------------------------------------------------------
  /*
   * Build a closure tree once, resolving dictionary ids and compiling regexes
   * outside the row loop. A predicate that re-resolved a hostname per row would
   * turn a two millisecond query into a two second one.
   */
  function compile(w, node) {
    if (!node) return function () { return true; };

    if (node.k === 'and') {
      var a = compile(w, node.a), b = compile(w, node.b);
      if (a.error) return a; if (b.error) return b;
      return function (i) { return a(i) && b(i); };
    }
    if (node.k === 'or') {
      var oa = compile(w, node.a), ob = compile(w, node.b);
      if (oa.error) return oa; if (ob.error) return ob;
      return function (i) { return oa(i) || ob(i); };
    }
    if (node.k === 'not') {
      var na = compile(w, node.a);
      if (na.error) return na;
      return function (i) { return !na(i); };
    }
    if (node.k === 'in') {
      var preds = [], j;
      for (j = 0; j < node.vals.length; j++) {
        var one = compile(w, { k: 'cmp', f: node.f, op: '=', val: node.vals[j], tok: node.vals[j].tok });
        if (one.error) return one;
        preds.push(one);
      }
      return function (i) {
        for (var k = 0; k < preds.length; k++) if (preds[k](i)) return true;
        return false;
      };
    }

    // cmp
    var f = node.f, op = node.op, val = node.val;

    if (f.kind === 'text' || f.kind === 'attr') {
      var get = (f.kind === 'attr')
        ? function (i) { return attrOf(w, i, f.attr); }
        : (f.key === 'msg' ? function (i) { return model.msgText(w, i); } : function (i) { return rowText(w, i); });

      if (val.t === 'REGEX') {
        var re;
        try { re = new RegExp(val.v, val.flags || ''); }
        catch (e) {
          return { error: true, msg: 'this regex did not compile: ' + (e && e.message ? e.message : e),
            at: val.tok.at, len: val.tok.len, hint: 'check the brackets and the escapes.' };
        }
        var neg = (op === '!~');
        return function (i) { re.lastIndex = 0; return re.test(get(i)) !== neg; };
      }
      var needle = String(val.raw).toLowerCase();
      var negS = (op === '!=' || op === '!~');
      return function (i) { return (get(i).toLowerCase().indexOf(needle) >= 0) !== negS; };
    }

    var c = coerce(w, f, val);
    if (!c.ok) {
      return { error: true, msg: c.msg, at: val.tok.at, len: val.tok.len, hint: c.hint };
    }

    if (f.kind === 'sev') {
      // URGENCY, never the raw number. See the file header.
      var u = c.sev.urgency, sevCol = w.sev;
      var urg = model.SEVERITIES.map(function (s) { return s.urgency; });
      switch (op) {
        case '=':  return function (i) { return urg[sevCol[i]] === u; };
        case '!=': case '!~': return function (i) { return urg[sevCol[i]] !== u; };
        case '~':  return function (i) { return urg[sevCol[i]] === u; };
        case '<=': return function (i) { return urg[sevCol[i]] >= u; };   // "err and worse"
        case '<':  return function (i) { return urg[sevCol[i]] > u; };
        case '>=': return function (i) { return urg[sevCol[i]] <= u; };
        case '>':  return function (i) { return urg[sevCol[i]] < u; };
      }
    }

    if (f.kind === 'fac') {
      var fnum = c.fac.num, facCol = w.fac;
      var negF = (op === '!=' || op === '!~');
      return function (i) { return (facCol[i] === fnum) !== negF; };
    }

    if (f.kind === 'ip') {
      var srcCol = w.src;
      if (c.cidr) {
        var lo = c.cidr.lo, hi = c.cidr.hi, negC = (op === '!=' || op === '!~');
        return function (i) { var v = srcCol[i] >>> 0; return (v >= lo && v <= hi) !== negC; };
      }
      var ipv = c.ip >>> 0, negI = (op === '!=' || op === '!~');
      return function (i) { return ((srcCol[i] >>> 0) === ipv) !== negI; };
    }

    if (f.kind === 'fmt') {
      var fv = c.fmt, fmtCol = w.fmt, negFm = (op === '!=' || op === '!~');
      return function (i) { return (fmtCol[i] === fv) !== negFm; };
    }

    if (f.kind === 'num') {
      var nv = c.num, col = w[f.col];
      switch (op) {
        case '=':  case '~': return function (i) { return col[i] === nv; };
        case '!=': case '!~': return function (i) { return col[i] !== nv; };
        case '<':  return function (i) { return col[i] < nv; };
        case '<=': return function (i) { return col[i] <= nv; };
        case '>':  return function (i) { return col[i] > nv; };
        case '>=': return function (i) { return col[i] >= nv; };
      }
    }

    // dict-backed: host, app
    var dict = w.dict[f.dict], colD = w[f.col];
    if (op === '=' ) {
      var id = dict.idOf(val.raw);
      if (id < 0) return function () { return false; };
      return function (i) { return colD[i] === id; };
    }
    if (op === '!=') {
      var idN = dict.idOf(val.raw);
      if (idN < 0) return function () { return true; };
      return function (i) { return colD[i] !== idN; };
    }
    // ~ and !~ over a dictionary: match the strings once, then compare ids.
    // This is what turns a text search into an integer compare.
    var wanted = Object.create(null), any = false, k2;
    if (val.t === 'REGEX') {
      var reD;
      try { reD = new RegExp(val.v, val.flags || ''); }
      catch (e2) {
        return { error: true, msg: 'this regex did not compile: ' + (e2 && e2.message ? e2.message : e2),
          at: val.tok.at, len: val.tok.len, hint: 'check the brackets and the escapes.' };
      }
      for (k2 = 0; k2 < dict.list.length; k2++) {
        reD.lastIndex = 0;
        if (reD.test(dict.list[k2])) { wanted[k2] = 1; any = true; }
      }
    } else {
      var nd = String(val.raw).toLowerCase();
      for (k2 = 0; k2 < dict.list.length; k2++) {
        if (dict.list[k2].toLowerCase().indexOf(nd) >= 0) { wanted[k2] = 1; any = true; }
      }
    }
    var negD = (op === '!~');
    if (!any) return function () { return negD; };
    return function (i) { return (!!wanted[colD[i]]) !== negD; };
  }

  // ---- planner ------------------------------------------------------------
  function flattenAnd(node, out) {
    if (!node) return out;
    if (node.k === 'and') { flattenAnd(node.a, out); flattenAnd(node.b, out); return out; }
    out.push(node);
    return out;
  }

  /*
   * Cost-based, on a free statistic: a postings count is one subtraction, so
   * every candidate driver can be priced before one is chosen.
   *
   * `or` and `not` subtrees are never decomposed and go straight to residual.
   * That is a deliberate simplification and explain() is honest about it.
   */
  function plan(w, ast) {
    var search = ast.stages[0];
    var conj = flattenAnd(search.where, []);
    var drivable = [], residual = [], i;

    for (i = 0; i < conj.length; i++) {
      var c = conj[i];
      var slots = slotsFor(w, c);
      if (slots) drivable.push({ c: c, slots: slots, n: slotCountFor(w, slots), label: condText(c) });
      else residual.push(c);
    }

    drivable.sort(function (a, b) { return a.n - b.n; });

    var driver = drivable.length ? drivable[0] : null;
    var extra = null;
    if (drivable.length > 1) {
      // A second index is worth intersecting only when it is not far larger
      // than the driver; beyond that the row-by-row check is cheaper.
      if (drivable[1].n <= Math.max(64, drivable[0].n * 4)) extra = drivable[1];
      else residual.push(drivable[1].c);
      for (i = 2; i < drivable.length; i++) residual.push(drivable[i].c);
    }

    return { driver: driver, extra: extra, residual: residual, considered: drivable };
  }

  function slotsFor(w, c) {
    if (!c || c.k === 'or' || c.k === 'not' || c.k === 'and') return null;
    if (c.k === 'in') {
      var all = [], j;
      for (j = 0; j < c.vals.length; j++) {
        var s = slotsFor(w, { k: 'cmp', f: c.f, op: '=', val: c.vals[j], tok: c.vals[j].tok });
        if (!s) return null;
        all = all.concat(s.list);
      }
      return { field: c.f.key, list: all };
    }
    if (c.k !== 'cmp') return null;
    var f = c.f;
    if (!f.indexed) return null;
    var one = w.index && w.index.by[f.key];
    if (!one) return null;

    if (f.kind === 'ip') {
      if (c.op !== '=') return null;
      if (c.val.t === 'CIDR') {
        var cd = model.parseCidr(c.val.raw);
        if (!cd) return null;
        var range = EI.keySlotsInCidr(w, cd.lo, cd.hi);
        if (!range) return null;
        var lst = [];
        for (var k = range.from; k < range.to; k++) lst.push(k);
        return { field: 'src', list: lst };
      }
      var slot = EI.slotOf(one, model.parseIp4(c.val.raw));
      return { field: 'src', list: slot < 0 ? [] : [slot] };
    }

    if (f.kind === 'sev') {
      var cc = coerce(w, f, c.val);
      if (!cc.ok) return null;
      var u = cc.sev.urgency, want = [];
      for (var si = 0; si < model.SEVERITIES.length; si++) {
        var su = model.SEVERITIES[si].urgency, take = false;
        switch (c.op) {
          case '=': case '~': take = (su === u); break;
          case '<=': take = (su >= u); break;
          case '<':  take = (su > u); break;
          case '>=': take = (su <= u); break;
          case '>':  take = (su < u); break;
          default: return null;
        }
        if (take) want.push(si);
      }
      return { field: 'severity', list: want };
    }

    if (f.kind === 'fac') {
      if (c.op !== '=') return null;
      var fc = model.facByKey(c.val.raw);
      if (!fc) return null;
      return { field: 'facility', list: [fc.num] };
    }

    // dict-backed equality only; a substring could span hundreds of keys and
    // is better left residual than turned into a union of everything.
    if (f.kind === 'dict' && c.op === '=') {
      var id = w.dict[f.dict].idOf(c.val.raw);
      return { field: f.key, list: id < 0 ? [] : [id] };
    }
    if (f.kind === 'dict' && (c.op === '~')) {
      var dict = w.dict[f.dict], hit = [];
      var nd = String(c.val.raw).toLowerCase();
      if (c.val.t === 'REGEX') return null;
      for (var d = 0; d < dict.list.length; d++) {
        if (dict.list[d].toLowerCase().indexOf(nd) >= 0) hit.push(d);
      }
      if (hit.length > 400) return null;    // too wide, let it be residual
      return { field: f.key, list: hit };
    }
    return null;
  }

  /*
   * The planner's whole cost model, and it is one subtraction per key slot.
   * Because a postings count is free, every candidate driver can be priced
   * before one is chosen, which is what makes the planner genuinely
   * cost-based rather than a rule of thumb about which field is usually
   * selective.
   */
  function slotCountFor(w, slots) {
    var one = w.index.by[slots.field], total = 0;
    for (var i = 0; i < slots.list.length; i++) {
      var k = slots.list[i];
      total += one.start[k + 1] - one.start[k];
    }
    return total;
  }

  // ---- execution ----------------------------------------------------------
  function driverRows(w, slots, rlo, rhi) {
    var one = w.index.by[slots.field];
    if (slots.list.length === 0) return new Int32Array(0);
    if (slots.list.length === 1) {
      var k = slots.list[0];
      var b = EI.boundPostings(one, one.start[k], one.start[k + 1], rlo, rhi);
      return one.docs.subarray(b[0], b[1]);
    }
    // Several slots: gather then sort. Each slice is time-sorted, so the merge
    // could be linear, but a sort is simpler and these lists are small by
    // construction (the planner rejects anything over 400 keys).
    var parts = [], total = 0, i;
    for (i = 0; i < slots.list.length; i++) {
      var kk = slots.list[i];
      var bb = EI.boundPostings(one, one.start[kk], one.start[kk + 1], rlo, rhi);
      if (bb[1] > bb[0]) { parts.push([bb[0], bb[1]]); total += bb[1] - bb[0]; }
    }
    var outArr = new Int32Array(total), p = 0;
    for (i = 0; i < parts.length; i++) {
      outArr.set(one.docs.subarray(parts[i][0], parts[i][1]), p);
      p += parts[i][1] - parts[i][0];
    }
    outArr.sort();
    return outArr;
  }

  function run(w, ast, opts) {
    opts = opts || {};
    if (!w || !w.index) {
      return { error: true, msg: 'there is no environment loaded yet', at: 0, len: 1, hint: '' };
    }
    if (ast && ast.error) return ast;

    var t0 = nowMs();
    var search = ast.stages[0];
    var hasStages = ast.stages.length > 1;
    var deadline = opts.deadline || (hasStages ? AGG_DEADLINE_MS : DEADLINE_MS);
    // The cap is a DISPLAY bound and applies only to the bare search path.
    // Any pipeline stage aggregates, and an aggregate over a truncated set is
    // simply wrong, so the cap is lifted the moment a | appears.
    var limit = hasStages ? Infinity : (opts.limit === undefined ? LIMIT_ROWS : opts.limit);

    var clock = search.clock || 'stated';
    var win = resolveWindow(w, search.window, opts.now);

    var rlo = 0, rhi = w.n, windowRows = w.n;
    var arrivalSpan = null;
    if (clock === 'arrival' && (win.from !== null || win.to !== null)) {
      arrivalSpan = EI.arriveRange(w, win.from, win.to);
      windowRows = arrivalSpan[1] - arrivalSpan[0];
    } else {
      var tr = EI.timeRange(w, win.from, win.to);
      rlo = tr[0]; rhi = tr[1];
      windowRows = rhi - rlo;
    }

    var pred = compile(w, search.where);
    if (pred && pred.error) return pred;

    var p = plan(w, ast);
    if (p.driver) p.driver.n = slotCountFor(w, p.driver.slots);
    if (p.extra) p.extra.n = slotCountFor(w, p.extra.slots);

    var rows = [], scanned = 0, truncated = false, reason = '';

    // An arrival window is a set of rows rather than a range, so it cannot
    // drive from a postings slice. It scans the arrival order instead, which
    // is honest about its cost and is reported by explain.
    if (arrivalSpan) {
      for (var ai = arrivalSpan[0]; ai < arrivalSpan[1]; ai++) {
        if ((scanned & 4095) === 0 && nowMs() - t0 > deadline) { truncated = true; reason = 'deadline'; break; }
        scanned++;
        var ri = w.arriveOrder[ai];
        if (pred(ri)) {
          rows.push(ri);
          if (rows.length >= limit) { truncated = true; reason = 'limit'; break; }
        }
      }
      rows.sort(function (a, b) { return a - b; });
    } else if (p.driver) {
      var cand = driverRows(w, p.driver.slots, rlo, rhi);
      var extraSet = null;
      if (p.extra) {
        extraSet = new Set();
        var ex = driverRows(w, p.extra.slots, rlo, rhi);
        for (var e = 0; e < ex.length; e++) extraSet.add(ex[e]);
      }
      for (var d = 0; d < cand.length; d++) {
        if ((scanned & 4095) === 0 && nowMs() - t0 > deadline) { truncated = true; reason = 'deadline'; break; }
        scanned++;
        var r = cand[d];
        if (extraSet && !extraSet.has(r)) continue;
        if (pred(r)) {
          rows.push(r);
          if (rows.length >= limit) { truncated = true; reason = 'limit'; break; }
        }
      }
    } else {
      for (var i = rlo; i < rhi; i++) {
        if ((scanned & 4095) === 0 && nowMs() - t0 > deadline) { truncated = true; reason = 'deadline'; break; }
        scanned++;
        if (pred(i)) {
          rows.push(i);
          if (rows.length >= limit) { truncated = true; reason = 'limit'; break; }
        }
      }
    }

    var res = {
      kind: 'rows', rows: Int32Array.from(rows), total: rows.length,
      truncated: truncated, reason: reason, scanned: scanned,
      windowRows: windowRows, plan: p, ast: ast, clock: clock,
      win: win, ms: Math.round(nowMs() - t0)
    };

    for (var s = 1; s < ast.stages.length; s++) {
      res = applyStage(w, res, ast.stages[s], opts);
      if (res && res.error) return res;
    }
    res.ms = Math.round(nowMs() - t0);
    return res;
  }

  // ---- pipeline stages ----------------------------------------------------
  function fieldValue(w, i, f) {
    switch (f.kind) {
      case 'dict': return w.dict[f.dict].get(w[f.col][i]);
      case 'sev':  return model.SEVERITIES[w.sev[i]].key;
      case 'fac':  return model.FACILITIES[w.fac[i]].key;
      case 'ip':   return model.ip4(w.src[i]);
      case 'fmt':  return model.FORMATS[w.fmt[i]].key;
      case 'num':  return String(w[f.col][i]);
      case 'attr': return attrOf(w, i, f.attr) || '-';
      case 'text': return model.msgText(w, i);
    }
    return '';
  }

  function tOf(w, i, clock) { return clock === 'arrival' ? w.tArrive[i] : w.tStated[i]; }

  function applyStage(w, res, st, opts) {
    if (st.op === 'count' || st.op === 'unique') {
      if (res.kind !== 'rows') {
        return { error: true, msg: st.op + ' needs rows, not a table', at: st.tok.at, len: st.tok.len,
          hint: 'put ' + st.op + ' before the stage that made a table.' };
      }
      var map = new Map(), i, r, key, parts, j;
      for (i = 0; i < res.rows.length; i++) {
        r = res.rows[i];
        parts = [];
        for (j = 0; j < st.fields.length; j++) parts.push(fieldValue(w, r, st.fields[j]));
        key = parts.join(' ~|~ ');
        var cur = map.get(key);
        if (cur) cur.n++;
        else map.set(key, { parts: parts, n: 1 });
      }
      var cols = st.fields.map(function (f) { return f.key; });
      var outRows = [];
      map.forEach(function (v) {
        outRows.push(st.op === 'count' ? v.parts.concat([v.n]) : v.parts.slice());
      });
      if (st.op === 'count') { cols = cols.concat(['count']); outRows.sort(function (a, b) { return b[b.length - 1] - a[a.length - 1]; }); }
      else outRows.sort(function (a, b) { return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0); });
      return tableRes(res, cols, outRows, st.op);
    }

    if (st.op === 'sort') {
      if (res.kind === 'table') {
        var last = res.cols.length - 1;
        var numeric = res.rows.every(function (r) { return typeof r[last] === 'number'; });
        var sorted = res.rows.slice().sort(function (a, b) {
          if (numeric) return a[last] - b[last];
          return a[last] < b[last] ? -1 : (a[last] > b[last] ? 1 : 0);
        });
        if (st.dir === 'desc') sorted.reverse();
        return tableRes(res, res.cols, sorted, res.agg);
      }
      var rowsArr = Array.prototype.slice.call(res.rows);
      var ck = res.clock;
      rowsArr.sort(function (a, b) { return (tOf(w, a, ck) - tOf(w, b, ck)) || (a - b); });
      if (st.dir === 'desc') rowsArr.reverse();
      return rowsRes(res, Int32Array.from(rowsArr));
    }

    if (st.op === 'head' || st.op === 'tail') {
      var n = st.n;
      if (res.kind === 'table') {
        var t = st.op === 'head' ? res.rows.slice(0, n) : res.rows.slice(Math.max(0, res.rows.length - n));
        return tableRes(res, res.cols, t, res.agg);
      }
      var rr = st.op === 'head'
        ? res.rows.subarray(0, Math.min(n, res.rows.length))
        : res.rows.subarray(Math.max(0, res.rows.length - n));
      return rowsRes(res, Int32Array.from(rr));
    }

    if (st.op === 'context') {
      if (res.kind !== 'rows') {
        return { error: true, msg: 'context needs rows, not a table', at: st.tok.at, len: st.tok.len,
          hint: 'run context before an aggregating stage.' };
      }
      var keep = new Uint8Array(w.n), k;
      for (k = 0; k < res.rows.length; k++) {
        var c0 = Math.max(0, res.rows[k] - st.n), c1 = Math.min(w.n - 1, res.rows[k] + st.n);
        for (var cc = c0; cc <= c1; cc++) keep[cc] = 1;
      }
      var ctx = [];
      for (k = 0; k < w.n; k++) if (keep[k]) ctx.push(k);
      var cres = rowsRes(res, Int32Array.from(ctx));
      cres.matched = res.rows;
      return cres;
    }

    if (st.op === 'rate') {
      if (res.kind !== 'rows') {
        return { error: true, msg: 'rate needs rows, not a table', at: st.tok.at, len: st.tok.len, hint: '' };
      }
      var buckets = new Map(), ck2 = res.clock, off = w.tzOffsetMin || 0;
      for (var q = 0; q < res.rows.length; q++) {
        var tt = tOf(w, res.rows[q], ck2);
        var b = Math.floor(tt / st.ms) * st.ms;
        buckets.set(b, (buckets.get(b) || 0) + 1);
      }
      var keys = Array.from(buckets.keys()).sort(function (a, b) { return a - b; });
      var rateRows = keys.map(function (b) { return [model.hhmmss(b, off), buckets.get(b)]; });
      var rr2 = tableRes(res, ['bucket ' + st.label, 'count'], rateRows, 'rate');
      rr2.sortedByTime = true;
      return rr2;
    }

    if (st.op === 'firstBy' || st.op === 'lastBy') {
      if (res.kind !== 'rows') {
        return { error: true, msg: st.op.replace('By', '') + ' needs rows, not a table', at: st.tok.at, len: st.tok.len, hint: '' };
      }
      var wantLast = (st.op === 'lastBy');
      if (!st.f) {
        if (!res.rows.length) return rowsRes(res, new Int32Array(0));
        var pick = wantLast ? res.rows[res.rows.length - 1] : res.rows[0];
        return rowsRes(res, Int32Array.from([pick]));
      }
      var seen = new Map(), ck3 = res.clock;
      for (var z = 0; z < res.rows.length; z++) {
        var rz = res.rows[z], kz = fieldValue(w, rz, st.f);
        var have = seen.get(kz);
        if (have === undefined) { seen.set(kz, rz); continue; }
        var better = wantLast ? (tOf(w, rz, ck3) >= tOf(w, have, ck3)) : (tOf(w, rz, ck3) < tOf(w, have, ck3));
        if (better) seen.set(kz, rz);
      }
      var off2 = w.tzOffsetMin || 0;
      var fbRows = [];
      seen.forEach(function (row, key) {
        fbRows.push([key, model.hhmmss(tOf(w, row, ck3), off2), model.msgText(w, row)]);
      });
      fbRows.sort(function (a, b) { return a[1] < b[1] ? -1 : (a[1] > b[1] ? 1 : 0); });
      return tableRes(res, [st.f.key, (res.clock === 'arrival' ? 'arrival' : 'stated'), 'message'], fbRows, st.op);
    }

    if (st.op === 'join') {
      if (res.kind !== 'rows') {
        return { error: true, msg: 'join needs rows, not a table', at: st.tok.at, len: st.tok.len, hint: '' };
      }
      var subAst = { stages: [{ op: 'search', where: st.where, window: st.window, clock: st.clock }] };
      var sub = run(w, subAst, opts);
      if (sub && sub.error) return sub;
      var keySet = new Set();
      for (var sI = 0; sI < sub.rows.length; sI++) keySet.add(fieldValue(w, sub.rows[sI], st.f));
      var kept = [];
      for (var jI = 0; jI < res.rows.length; jI++) {
        if (keySet.has(fieldValue(w, res.rows[jI], st.f))) kept.push(res.rows[jI]);
      }
      var jres = rowsRes(res, Int32Array.from(kept));
      jres.joined = { field: st.f.key, rightTotal: sub.total, keys: keySet.size };
      return jres;
    }

    if (st.op === 'gap') return stageGap(w, res, st);
    if (st.op === 'silence') return stageSilence(w, res, st, opts);

    return { error: true, msg: 'that stage is not implemented', at: st.tok.at, len: st.tok.len, hint: '' };
  }

  /*
   * gap: sequence-number discontinuities per host.
   *
   * WALKS EVERY SEQUENCED MESSAGE FROM EACH MATCHED HOST INSIDE THE TIME
   * WINDOW, not only the rows that survived the other filters. A gap is
   * defined by what is missing, so filtering the ladder before walking it
   * would manufacture holes the transport never made. The help card says this
   * in one sentence, because a student who does not know it will report loss
   * that is not there.
   *
   * Only devices running sequence numbers appear at all, which is the point: a
   * gap is PROVABLE on a Cisco with `service sequence-numbers` and merely
   * suspected anywhere else.
   */
  function stageGap(w, res, st) {
    if (res.kind !== 'rows') {
      return { error: true, msg: 'gap needs rows, not a table', at: st.tok.at, len: st.tok.len, hint: '' };
    }
    var hosts = new Set(), i;
    for (i = 0; i < res.rows.length; i++) hosts.add(w.host[res.rows[i]]);

    var lo = res.win && res.win.from !== null ? res.win.from : -Infinity;
    var hi = res.win && res.win.to !== null ? res.win.to : Infinity;

    var rows = [], noSeq = 0;
    hosts.forEach(function (h) {
      var b = w.seqByHost[h];
      if (!b) { noSeq++; return; }
      var prev = -1, prevRow = -1, missing = 0, firstSeen = -1, lastSeen = -1;
      var holes = [];
      for (var k = 0; k < b.n; k++) {
        var row = b.rows[k];
        var t = w.tStated[row];
        if (t < lo || t > hi) continue;
        var s = b.seqs[k];
        if (firstSeen < 0) firstSeen = s;
        lastSeen = s;
        if (prev >= 0 && s > prev + 1) {
          holes.push({ after: prev, before: s, n: s - prev - 1, row: prevRow });
          missing += s - prev - 1;
        }
        prev = s; prevRow = row;
      }
      if (holes.length) {
        rows.push([
          w.dict.host.get(h),
          holes.length,
          missing,
          firstSeen + ' to ' + lastSeen,
          holes.slice(0, 4).map(function (x) { return x.after + '+' + x.n; }).join(' ')
        ]);
      }
    });
    rows.sort(function (a, b) { return b[2] - a[2]; });
    var t2 = tableRes(res, ['host', 'holes', 'missing', 'seq range', 'first holes'], rows, 'gap');

    // An empty result means two different things and the student needs to know
    // which: nothing was lost, or nothing could have been proved lost.
    var sequenced = hosts.size - noSeq;
    var parts = [];
    if (sequenced > 0 && !rows.length) {
      parts.push('no discontinuities in ' + sequenced + ' sequenced host'
        + (sequenced === 1 ? '' : 's'));
    }
    if (noSeq) {
      parts.push(noSeq + ' of the ' + hosts.size + ' matched host'
        + (hosts.size === 1 ? '' : 's') + ' do not emit sequence numbers, so loss cannot be proved for them');
    }
    t2.gapNote = parts.join('. ');
    return t2;
  }

  /*
   * silence: devices in the INVENTORY with no message in the window.
   *
   * Iterates the inventory rather than the events, which is the entire lesson.
   * A dead device sends nothing, so it cannot be found by searching for
   * anything; it is found by noticing what is missing. Every other verb in the
   * language asks a question about rows that exist.
   *
   * Reads the ARRIVAL clock, because the question is when the collector last
   * heard from a device. A host with a skewed clock must not look alive on the
   * strength of a timestamp it wrote itself.
   */
  function stageSilence(w, res, st, opts) {
    var inv = w.inventory || [];
    if (!inv.length) {
      return { error: true, msg: 'this environment has no inventory to check',
        at: st.tok.at, len: st.tok.len,
        hint: 'silence compares the device list against the received stream.' };
    }
    var end = (opts && opts.now !== undefined && opts.now !== null) ? opts.now : w.tEnd;
    if (res.win && res.win.to !== null) end = res.win.to;
    var cutoff = end - st.ms;
    var off = w.tzOffsetMin || 0;

    // When the search narrowed the stream, silence still asks about every
    // device: a filter cannot make a device quiet, and pretending otherwise
    // would turn a missing box into a filtering artefact.
    var rows = [];
    for (var i = 0; i < inv.length; i++) {
      var d = inv[i];
      var hid = w.dict.host.idOf(d.host);
      var last = (hid >= 0 && w.lastSeen) ? w.lastSeen[hid] : 0;
      if (last >= cutoff) continue;
      rows.push([
        d.host,
        d.role || '-',
        d.site || '-',
        last > 0 ? model.hhmmss(last, off) : 'never',
        last > 0 ? Math.round((end - last) / 60000) + 'm' : '-',
        d.status || 'in service'
      ]);
    }
    rows.sort(function (a, b) {
      if (a[3] === 'never' && b[3] !== 'never') return -1;
      if (b[3] === 'never' && a[3] !== 'never') return 1;
      return a[3] < b[3] ? -1 : (a[3] > b[3] ? 1 : 0);
    });
    var t3 = tableRes(res, ['host', 'role', 'site', 'last heard', 'quiet for', 'status'], rows, 'silence');
    t3.silenceNote = 'checked ' + inv.length + ' devices against a ' + st.label + ' window';
    return t3;
  }

  function rowsRes(prev, rows) {
    return {
      kind: 'rows', rows: rows, total: rows.length,
      truncated: prev.truncated, reason: prev.reason, scanned: prev.scanned,
      windowRows: prev.windowRows, plan: prev.plan, ast: prev.ast,
      clock: prev.clock, win: prev.win, ms: prev.ms
    };
  }

  function tableRes(prev, cols, rows, agg) {
    return {
      kind: 'table', cols: cols, rows: rows, total: rows.length, agg: agg,
      truncated: prev.truncated, reason: prev.reason, scanned: prev.scanned,
      windowRows: prev.windowRows, plan: prev.plan, ast: prev.ast,
      clock: prev.clock, win: prev.win, ms: prev.ms
    };
  }

  // ---- explain ------------------------------------------------------------
  function condText(c) {
    if (!c) return 'everything';
    if (c.k === 'and') return condText(c.a) + ' and ' + condText(c.b);
    if (c.k === 'or') return '(' + condText(c.a) + ' or ' + condText(c.b) + ')';
    if (c.k === 'not') return 'not ' + condText(c.a);
    if (c.k === 'in') return c.f.key + ' in (' + c.vals.map(function (v) { return v.raw; }).join(', ') + ')';
    if (c.k === 'cmp') {
      if (c.f.key === 'line' && c.op === '~') return 'text ' + c.val.raw;
      return c.f.key + c.op + c.val.raw;
    }
    return '?';
  }

  function explain(w, res) {
    if (!res || res.error) return [];
    var lines = [], p = res.plan;
    var off = w.tzOffsetMin || 0;

    var winTxt = 'the whole window';
    if (res.win && (res.win.from !== null || res.win.to !== null)) {
      winTxt = (res.win.from !== null ? model.hhmmss(res.win.from, off) : 'start')
        + ' to ' + (res.win.to !== null ? model.hhmmss(res.win.to, off) : 'end');
    }
    lines.push('clock: ' + res.clock + ' time'
      + (res.clock === 'stated' ? ' (what the device said)' : ' (when the collector wrote it down)'));
    lines.push('window: ' + winTxt + ', ' + res.windowRows + ' events');

    if (p && p.driver) {
      lines.push('drove from ' + p.driver.label + ' (' + p.driver.n + ' postings on the ' + p.driver.slots.field + ' index)');
      if (p.extra) lines.push('intersected with ' + p.extra.label + ' (' + p.extra.n + ' postings)');
    } else if (res.clock === 'arrival' && res.win && res.win.from !== null) {
      lines.push('walked the arrival ordering, because an arrival window is not a row range');
    } else {
      lines.push('no index could drive this, so every event in the window was checked');
    }

    if (p && p.considered && p.considered.length > 1) {
      lines.push('also considered: ' + p.considered.slice(1).map(function (d) {
        return d.label + ' (' + d.n + ')';
      }).join(', '));
    }
    if (p && p.residual.length) {
      lines.push('checked row by row: ' + p.residual.map(condText).join(', '));
    }
    lines.push('scanned ' + res.scanned + ' events in ' + res.ms + ' ms, matched ' + res.total);
    if (res.truncated) {
      lines.push(res.reason === 'deadline'
        ? 'STOPPED at the time limit, so this result is incomplete'
        : 'stopped at the display limit of ' + LIMIT_ROWS + ' rows, which bounds what is drawn and not what an aggregate would have counted');
    }
    return lines;
  }

  /*
   * Why did this match nothing? Re-run each conjunct alone, both inside the
   * window and across the whole environment, and name the one that is empty.
   * A student who is told "0 events" learns nothing; one who is told which
   * term killed it learns the term.
   */
  function diagnose(w, ast, opts) {
    var search = ast.stages[0];
    var conj = flattenAnd(search.where, []);
    if (!conj.length) return null;
    var o = { now: opts && opts.now, deadline: 60 }, i, j;

    function count(where, window) {
      var r = run(w, { stages: [{ op: 'search', where: where, window: window, clock: search.clock }] }, o);
      return (r && !r.error && r.total) || 0;
    }

    var out = [];
    for (i = 0; i < conj.length; i++) {
      out.push({
        text: condText(conj[i]),
        inWindow: count(conj[i], search.window),
        overall: count(conj[i], null)
      });
    }

    var culprit = out.filter(function (x) { return x.inWindow === 0; })[0] || null;

    /*
     * When every term matches on its own but the query as a whole does not,
     * the problem is the conjunction rather than any one term, and that is the
     * single most common thing a student gets wrong: bare terms AND together,
     * so `host=a host=b` asks for one message that came from two machines.
     *
     * Naming the offending PAIR is what makes that legible. The search is
     * quadratic, so it is capped at the first few terms; a query with more
     * conjuncts than that has a bigger problem than a bad pair.
     */
    var pair = null;
    if (!culprit && conj.length > 1) {
      var cap = Math.min(conj.length, 5);
      for (i = 0; i < cap && !pair; i++) {
        for (j = i + 1; j < cap; j++) {
          if (count({ k: 'and', a: conj[i], b: conj[j] }, search.window) === 0) {
            pair = { a: out[i].text, b: out[j].text };
            break;
          }
        }
      }
    }

    return { parts: out, culprit: culprit, pair: pair };
  }

  // ---- the help card, as data --------------------------------------------
  var HELP = {
    title: 'Query reference',
    lines: [
      'Type anything with no operator and it greps: the host, the app, the',
      'severity, the facility and the message body. That is the floor, and it',
      'is what to reach for first.',
      '',
      'FIELDS      host  app  severity  facility  src  seq  fmt  msg  role  site',
      'OPERATORS   =  !=  ~  !~  <  <=  >  >=      ~ is "contains"',
      'REGEX       /pattern/   or  /pattern/i  to ignore case',
      'LISTS       host in (web01, web02)',
      'LOGIC       bare terms AND together.  or  not  ( )  are explicit',
      'ADDRESSES   src=10.14.3.21   src=10.14.3.0/24',
      '',
      'SEVERITY IS INVERTED. emerg is 0 and debug is 7, so lower is more',
      'severe. The comparison is written the way you say it out loud:',
      'severity<=err means err and worse.',
      '',
      'TIME        last 30m     since 14:00     between 13:45 14:15',
      'TWO CLOCKS  by stated    what the device said happened (the default)',
      '            by arrival   when the collector wrote it down',
      'Run the same query both ways. Where the order changes, a clock is wrong.',
      '',
      'STAGES, after a |',
      '  count by <field>   how many of each. The workhorse.',
      '  unique <field>     the distinct values',
      '  sort asc | desc    on the last column',
      '  head N   tail N    bound the output',
      '  context N          N lines either side of each match, in stream order',
      '  rate 1m            messages per bucket, for a storm or a stall',
      '  first by <field>   earliest match per group, for "when did this start"',
      '  last by <field>    latest match per group',
      '  join on <f> (q)    keep rows whose <f> also appears in the second search',
      '  gap                sequence numbers the collector never received',
      '  silence 10m        devices that have sent nothing',
      '',
      'gap walks every sequenced message from each matched host inside the',
      'window, not only the filtered ones, because a gap is defined by what is',
      'missing. Only devices running sequence numbers can appear.',
      '',
      'silence reads the inventory, not the stream. It is the only question',
      'here that a search term cannot answer, because a dead device sends',
      'nothing to search for.'
    ],
    examples: [
      'timeout',
      'severity<=err last 30m',
      '/BGP-5-ADJCHANGE/',
      'host~sw-core | count by host',
      'severity<=err | count by host | sort desc',
      'facility=daemon | rate 1m',
      'app=sshd | first by host',
      'src=10.14.3.0/24 | count by severity',
      '| gap',
      '| silence 10m',
      'severity<=err by arrival'
    ]
  };

  NS.query = {
    tokenize: tokenize, parse: parse, plan: plan, run: run,
    explain: explain, diagnose: diagnose,
    resolveField: resolveField, nearestFields: nearestFields,
    condText: condText, durMs: durMs, resolveWindow: resolveWindow,
    fieldValue: fieldValue, rowText: rowText,
    FIELDS: FIELDS, ALIASES: ALIASES, STAGE_WORDS: STAGE_WORDS, HELP: HELP,
    DEADLINE_MS: DEADLINE_MS, AGG_DEADLINE_MS: AGG_DEADLINE_MS, LIMIT_ROWS: LIMIT_ROWS
  };
})(window.Firehose = window.Firehose || {});
