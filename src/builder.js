/*
 * Firehose filter builder (U7): the dropdown helper beside each filter box,
 * and the small grammar the device box speaks.
 *
 *   toggle(cfg) / open(cfg) ... show the builder under a filter box
 *   close() / isOpen() ........ put it away
 *   termFor(key, op, v) ....... one comparison, quoted where the tokenizer needs it
 *   insertTerm(src, t, join) .. add a term to a query, AHEAD of any pipe
 *   setClause(src, c, kind) ... add a time window or clock, replacing any already there
 *   queryValues(w, key) ....... the values a query field can take in this world
 *   matchDevices(w, src) ...... the device box: {list, error}
 *   deviceValues(w, key) ...... the values a device field can take
 *   DEVICE_FIELDS ............. the device grammar, as data
 *
 * THE BUILDER WRITES TEXT. IT NEVER FILTERS ANYTHING ITSELF. Every choice
 * becomes the characters the student would otherwise have typed, the box stays
 * the only source of truth, and the panel shows the whole box as it will read
 * before anything is added. A builder that applied filters of its own would
 * teach clicking instead of querying, which is the opposite of the lesson; one
 * that writes the syntax teaches it by example every time it is used.
 *
 * THE DEVICE GRAMMAR LIVES HERE because the builder writes it and the matcher
 * reads it, and the two must agree. One table, DEVICE_FIELDS, is read by both
 * and by the error line, which is query.js's FIELDS rule applied to the
 * smaller box.
 *
 * NOTHING HERE REACHES UP. This file loads before ui.js and never calls into
 * it: open() takes an `apply(text, run)` callback, and that callback is the
 * only way a choice made here gets back into the application.
 */
(function (NS) {
  'use strict';

  var model = NS.model, Q = NS.query, EI = NS.eventIndex, R = NS.render;

  // ---- quoting ------------------------------------------------------------
  /*
   * A value goes in bare when the tokenizer would read it back as one word,
   * and in double quotes otherwise. Bare is preferred because it is what a
   * student types, and a builder that quoted everything would teach that
   * quotes are required. A CIDR has to stay bare: quoted, it is a string and
   * no longer a prefix.
   */
  var BARE_RE = /^[^\s|(),=<>~!"'\/][^\s|(),=<>~!"']*$/;
  var REGEX_RE = /^\/.+\/i?$/;

  // Words the parser treats as structure when they stand alone. As bare text
  // they would be read as `or`, a time window, or a stage, never as a search.
  var KEYWORDS = { or: 1, and: 1, not: 1, last: 1, since: 1, between: 1, by: 1, '-': 1 };

  function quoted(v) {
    return '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  }

  function quoteValue(v) {
    v = String(v);
    if (REGEX_RE.test(v)) return v;
    return BARE_RE.test(v) ? v : quoted(v);
  }

  function quoteText(v) {
    v = String(v);
    if (REGEX_RE.test(v)) return v;
    var low = v.toLowerCase();
    if (KEYWORDS[low] || Q.STAGE_WORDS[low]) return quoted(v);
    return BARE_RE.test(v) ? v : quoted(v);
  }

  // ---- the collector's terms ----------------------------------------------
  /*
   * `line` is the bare search, so it is written as bare text and its negation
   * as `not`, which is how the help card teaches both. Everything else is
   * field, operator, value with no spaces, the way the examples are written.
   */
  function termFor(key, op, value) {
    if (key === 'line') return (op === '!~' ? 'not ' : '') + quoteText(value);
    return key + op + quoteValue(value);
  }

  /*
   * Split a query at its first top-level pipe, using the real tokenizer so a
   * pipe inside a quoted value or a regex is never mistaken for one. A query
   * that does not tokenize is treated as all filter; the builder appends and
   * the error the student already has stays theirs to read.
   */
  function splitAtPipe(src) {
    var toks = Q.tokenize(src);
    if (!toks || toks.error) return { head: src, tail: '', toks: null };
    for (var i = 0; i < toks.length; i++) {
      if (toks[i].k === 'PIPE') {
        return { head: src.slice(0, toks[i].at), tail: src.slice(toks[i].at), toks: toks.slice(0, i) };
      }
    }
    return { head: src, tail: '', toks: toks.slice(0, toks.length - 1) };
  }

  function rejoin(head, tail) {
    head = head.replace(/\s+$/, '');
    tail = tail.replace(/^\s+/, '');
    if (!tail) return head;
    return head ? head + ' ' + tail : tail;
  }

  /*
   * A filter term belongs in the search stage, so it is inserted ahead of the
   * first pipe rather than appended: `severity<=err | count by host` plus a
   * host becomes `severity<=err host=web01 | count by host`. Appended, it
   * would land after `count by host` and be read as a second field to group
   * on, or as an error.
   *
   * `and` is a space, because bare terms AND together and the box should say
   * so in the way a student will type it.
   */
  function insertTerm(src, term, join) {
    var p = splitAtPipe(String(src || ''));
    var head = p.head.replace(/\s+$/, '');
    var glue = !head ? '' : (join === 'or' ? ' or ' : ' ');
    return rejoin(head + glue + term, p.tail);
  }

  /*
   * A query carries one window and one clock. The parser keeps whichever it
   * read LAST, so a second `last 30m` added after a `since 14:00` would
   * silently win and the box would read as two windows. The builder removes
   * the old one first, so the box always says exactly what runs.
   */
  function setClause(src, clause, kind) {
    var p = splitAtPipe(String(src || ''));
    var head = p.head, cuts = [], t = p.toks || [], i;

    for (i = 0; i < t.length; i++) {
      var word = t[i].k === 'IDENT' ? String(t[i].v).toLowerCase() : '';
      var a = t[i + 1], b = t[i + 2], end = -1;
      if (kind === 'window') {
        if (word === 'last' && a && a.k === 'DUR') end = a.at + a.len;
        else if (word === 'since' && a && a.k === 'TIME') end = a.at + a.len;
        else if (word === 'between' && a && a.k === 'TIME' && b && b.k === 'TIME') end = b.at + b.len;
      } else if (word === 'by' && a && /^(arrival|stated)$/i.test(String(a.v))) {
        end = a.at + a.len;
      }
      if (end >= 0) cuts.push([t[i].at, end]);
    }
    // Cut from the end so earlier offsets stay true, and swallow the spaces
    // after each cut rather than collapsing spaces globally, which would
    // also squeeze the inside of a quoted value.
    for (i = cuts.length - 1; i >= 0; i--) {
      var e = cuts[i][1];
      while (e < head.length && /\s/.test(head.charAt(e))) e++;
      head = head.slice(0, cuts[i][0]) + head.slice(e);
    }
    head = head.replace(/\s+$/, '');
    return rejoin(head ? head + ' ' + clause : clause, p.tail);
  }

  // ---- what a query field can take ---------------------------------------
  function n(x) { return Number(x).toLocaleString(); }

  /*
   * Option text is drawn in the mono font, and a browser collapses a run of
   * ordinary spaces inside it, so the columns of a dropdown are padded with
   * no-break spaces instead. That is what lets `err`, its number and its
   * count line up down the list rather than running together.
   */
  var NBSP = ' ';
  function pad(s, width) { s = String(s); while (s.length < width) s += NBSP; return s; }
  function widest(list, fn) {
    var m = 0;
    for (var i = 0; i < list.length; i++) m = Math.max(m, String(fn(list[i])).length);
    return m;
  }

  /*
   * Values for the dropdown, read from THIS world so a student is only ever
   * offered something that exists. Counts come from the inverted index, so
   * they cost one subtraction each and they are the whole environment, not
   * the current window: the same number `count by` would give with no filter.
   *
   * `list` is a closed vocabulary and becomes a select. `suggest` is an open
   * one, a hostname or an address, and becomes a text box with suggestions,
   * because at Firehose tier there are thousands and the student will type.
   */
  function queryValues(w, key) {
    var out = [], i;
    if (key === 'severity') {
      model.SEVERITIES.forEach(function (s) {
        out.push({ value: s.key, label: pad(s.key, 9) + pad(s.num, 2) + pad(s.label, 15)
          + '(' + n(EI.countOf(w, 'severity', s.num)) + ')' });
      });
      return { list: out, def: 'err' };
    }
    if (key === 'facility') {
      var facs = model.FACILITIES.filter(function (f) { return EI.countOf(w, 'facility', f.num) > 0; });
      var fw = widest(facs, function (f) { return f.label; }) + 2;
      facs.forEach(function (f) {
        out.push({ value: f.key, label: pad(f.key, 10) + pad(f.label, fw)
          + '(' + n(EI.countOf(w, 'facility', f.num)) + ')' });
      });
      return { list: out };
    }
    // An app can be interned and still have no rows left after the window is
    // trimmed, so only the ones actually present are offered. Severity above
    // is the exception on purpose: the whole ladder is the lesson, zeros and
    // all.
    if (key === 'app') {
      for (i = 1; i < w.dict.app.list.length; i++) {
        var c = EI.countOf(w, 'app', i);
        if (c) out.push({ value: w.dict.app.list[i], count: c });
      }
      out.sort(function (a, b) {
        var x = a.value.toLowerCase(), y = b.value.toLowerCase();
        return x < y ? -1 : (x > y ? 1 : 0);
      });
      var aw = widest(out, function (o) { return o.value; }) + 2;
      out.forEach(function (o) { o.label = pad(o.value, aw) + '(' + n(o.count) + ')'; });
      return { list: out };
    }
    // Inventory attributes. These counts are devices, not messages, and the
    // label says so because every other count in this list is messages.
    if (key === 'fmt' || key === 'role' || key === 'site') {
      return { list: deviceValues(w, key, ' devices').list };
    }
    if (key === 'host') {
      w.devices.forEach(function (d) { out.push({ value: d.host, label: d.roleLabel + ', ' + d.site }); });
      return { suggest: out, placeholder: 'a hostname' };
    }
    if (key === 'src') return { suggest: deviceValues(w, 'addr').suggest, placeholder: 'an address or a prefix' };
    if (key === 'seq') return { number: true, placeholder: 'a sequence number' };
    if (key === 'msg') return { text: true, placeholder: 'words from the message' };
    return { text: true, placeholder: 'a word, or /a pattern/' };
  }

  // ---- the device grammar -------------------------------------------------
  /*
   * Bare words match the hostname, role, site or address, which is what the
   * box did before it had fields, so nothing a student already types changes
   * meaning. `field=value` narrows on one attribute, and every term must
   * hold. There is no `or` and no brackets: this box picks rows out of a
   * list, and the query bar is where the language lives.
   *
   * `alt` is a second spelling `=` also accepts, so `role=web` and
   * `role="Web server"`, or `site=ath` and `site=Athens`, mean the same thing.
   */
  var DEVICE_FIELDS = {
    host:      { key: 'host',      get: function (d) { return d.host; }, desc: 'the hostname' },
    role:      { key: 'role',      get: function (d) { return d.role; }, alt: function (d) { return d.roleLabel; }, desc: 'what the device is' },
    site:      { key: 'site',      get: function (d) { return d.site; }, alt: function (d) { return d.siteTag; }, desc: 'the site, by name or by tag' },
    addr:      { key: 'addr',      get: function (d) { return d.addr; }, ip: true, desc: 'the address, or a prefix such as 10.14.0.0/19' },
    vendor:    { key: 'vendor',    get: function (d) { return d.vendor; }, desc: 'who made it, or what it runs' },
    status:    { key: 'status',    get: function (d) { return d.status; }, desc: 'in service, lab or decommissioned' },
    fmt:       { key: 'fmt',       get: function (d) { return model.FORMATS[d.fmt].key; }, desc: 'the wire format it sends' },
    transport: { key: 'transport', get: function (d) { return d.transport; }, alt: function (d) { return d.transportLabel; }, desc: 'how it ships its logs to the collector' }
  };
  var DEVICE_ALIASES = { hostname: 'host', device: 'host', ip: 'addr', src: 'addr', address: 'addr', format: 'fmt' };
  var DEVICE_OPS = ['=', '!=', '~', '!~'];
  var DEVICE_TERM_RE = /^([A-Za-z_]+)(!=|!~|=|~)/;

  function deviceField(name) {
    var k = String(name || '').toLowerCase();
    return DEVICE_FIELDS[k] || DEVICE_FIELDS[DEVICE_ALIASES[k]] || null;
  }

  // Strip quote pairs. An unclosed quote takes the rest of the word, so a
  // value is still usable while the student is halfway through typing it.
  function unquote(s) {
    var out = '', i = 0;
    while (i < s.length) {
      var c = s.charAt(i);
      if (c === '"' || c === "'") {
        var j = s.indexOf(c, i + 1);
        if (j < 0) { out += s.slice(i + 1); break; }
        out += s.slice(i + 1, j);
        i = j + 1;
        continue;
      }
      out += c;
      i++;
    }
    return out;
  }

  // Words split on whitespace, except inside quotes, so "Bowling Green" stays
  // one value.
  function deviceWords(src) {
    var out = [], s = String(src || ''), i = 0;
    while (i < s.length) {
      while (i < s.length && /\s/.test(s.charAt(i))) i++;
      if (i >= s.length) break;
      var start = i;
      while (i < s.length && !/\s/.test(s.charAt(i))) {
        var c = s.charAt(i);
        if (c === '"' || c === "'") {
          var j = s.indexOf(c, i + 1);
          i = j < 0 ? s.length : j + 1;
        } else {
          i++;
        }
      }
      out.push(s.slice(start, i));
    }
    return out;
  }

  function parseDeviceFilter(src) {
    var words = deviceWords(src), terms = [], error = null;
    for (var i = 0; i < words.length; i++) {
      var m = words[i].match(DEVICE_TERM_RE);
      if (!m) { terms.push({ bare: unquote(words[i]).toLowerCase() }); continue; }
      var f = deviceField(m[1]);
      var value = unquote(words[i].slice(m[0].length));
      if (!f) {
        error = error || { msg: 'there is no device field called ' + m[1],
          hint: 'the fields are ' + Object.keys(DEVICE_FIELDS).join(', ') + '.' };
        continue;
      }
      if (!value) {
        error = error || { msg: f.key + m[2] + ' needs a value', hint: 'for example ' + exampleFor(f.key) + '.' };
        continue;
      }
      terms.push({ f: f, op: m[2], value: value, low: value.toLowerCase(),
        cidr: (f.ip && value.indexOf('/') > 0) ? model.parseCidr(value) : null });
    }
    return { terms: terms, error: error };
  }

  /*
   * The device box has no escapes, so a value goes in bare when it can, in
   * double quotes when it has a space, and in single quotes in the unlikely
   * case it holds a double quote. A bare word that looks like a term is
   * quoted too, or `a=b` would be read as a field called a.
   */
  function deviceQuote(v, bare) {
    v = String(v);
    if (/^[^\s"']+$/.test(v) && !(bare && DEVICE_TERM_RE.test(v))) return v;
    return v.indexOf('"') < 0 ? '"' + v + '"' : "'" + v + "'";
  }

  function exampleFor(key) {
    return ({ host: 'host~web', role: 'role=web', site: 'site=ath', addr: 'addr=10.14.0.0/19',
      vendor: 'vendor=cisco', status: 'status=lab', fmt: 'fmt=cisco', transport: 'transport=udp514' })[key];
  }

  function deviceTerm(d, t) {
    if (t.bare !== undefined) {
      var b = t.bare;
      return d.host.toLowerCase().indexOf(b) >= 0
        || d.role.indexOf(b) >= 0
        || d.site.toLowerCase().indexOf(b) >= 0
        || d.addr.indexOf(b) >= 0;
    }
    var f = t.f, v = String(f.get(d)), alt = f.alt ? String(f.alt(d)) : '', hit;
    if (t.op === '=' || t.op === '!=') {
      if (t.cidr) {
        var ip = model.parseIp4(d.addr) >>> 0;
        hit = ip >= t.cidr.lo && ip <= t.cidr.hi;
      } else {
        hit = v.toLowerCase() === t.low || (!!alt && alt.toLowerCase() === t.low);
      }
    } else {
      hit = v.toLowerCase().indexOf(t.low) >= 0 || (!!alt && alt.toLowerCase().indexOf(t.low) >= 0);
    }
    return t.op.charAt(0) === '!' ? !hit : hit;
  }

  /*
   * The device list for a filter string. A term with an error is skipped
   * rather than allowed to empty the list, because the box filters as the
   * student types and `role=` is an ordinary moment on the way to `role=web`.
   * The error is returned beside the list for the line under the box.
   */
  function matchDevices(w, src) {
    var p = parseDeviceFilter(src);
    if (!p.terms.length) return { list: w.devices, error: p.error };
    var list = w.devices.filter(function (d) {
      for (var i = 0; i < p.terms.length; i++) if (!deviceTerm(d, p.terms[i])) return false;
      return true;
    });
    return { list: list, error: p.error };
  }

  /*
   * Values for the device dropdown, with how many devices carry each. The
   * address list leads with each site's prefix, because every site is a /19
   * (inventory.js gives site i the third octets i*32 up to i*32+31) and
   * `addr=10.14.32.0/19` is the shortest true answer to "which devices are at
   * this site", which is a subnet lesson worth having in reach.
   */
  function deviceValues(w, key, unit) {
    var tally = {}, order = [], f = deviceField(key);
    if (key === 'host') {
      return { suggest: w.devices.map(function (d) { return { value: d.host, label: d.roleLabel + ', ' + d.site }; }),
        placeholder: 'a hostname, or part of one' };
    }
    if (key === 'addr') {
      var sug = w.sites.map(function (s) {
        return { value: model.ip4(s.netBase) + '/19', label: s.name + ' site prefix' };
      });
      w.devices.forEach(function (d) { sug.push({ value: d.addr, label: d.host }); });
      return { suggest: sug, placeholder: 'an address or a prefix' };
    }
    if (!f) return { text: true };
    w.devices.forEach(function (d) {
      var v = String(f.get(d));
      if (!tally[v]) { tally[v] = { n: 0, alt: f.alt ? String(f.alt(d)) : '' }; order.push(v); }
      tally[v].n++;
    });
    order.sort();
    var vw = widest(order, function (v) { return v; }) + 2;
    var tw = widest(order, function (v) { return tally[v].alt !== v ? tally[v].alt : ''; });
    return { list: order.map(function (v) {
      var t = tally[v], alt = t.alt !== v ? t.alt : '';
      return { value: v, label: pad(v, vw) + (tw ? pad(alt, tw + 2) : '') + '(' + n(t.n) + (unit || '') + ')' };
    }) };
  }

  // ---- the panel ----------------------------------------------------------
  /*
   * One panel, declared once in index.html and shared by both boxes, because
   * only one can be open at a time and two copies would drift. It is a
   * body-level fixed element like the drawer, for the drawer's reason: inside
   * a pane it would be clipped by the pane's own overflow.
   */
  var B = null;          // the open builder's config, or null
  var wired = false;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { return R.el(tag, cls, text); }

  // The time and clock rows are not fields, but they are things a student
  // adds to a query, so they sit in the same dropdown under their own group.
  var CLAUSES = {
    last:    { kind: 'window', name: 'last',       desc: 'a span back from the end' },
    since:   { kind: 'window', name: 'since',      desc: 'from a clock time' },
    between: { kind: 'window', name: 'between',    desc: 'two clock times' },
    arrival: { kind: 'clock',  name: 'by arrival', desc: 'when the collector wrote it down' },
    stated:  { kind: 'clock',  name: 'by stated',  desc: 'when the device said (the default)' }
  };
  var KEY_W = 11;   // the name column in the field dropdown, wide enough for "by arrival"
  var OP_W = 3;

  // The order a student meets them in: plain text first, the indexed fields
  // next, the rest after.
  var QUERY_ORDER = ['line', 'host', 'app', 'severity', 'facility', 'src', 'msg', 'role', 'site', 'fmt', 'seq'];

  var QUERY_OPS = {
    dict: ['=', '!=', '~', '!~'],
    sev:  ['<=', '<', '=', '!=', '>=', '>'],
    fac:  ['=', '!='],
    ip:   ['=', '!='],
    num:  ['=', '!=', '<', '<=', '>', '>='],
    fmt:  ['=', '!='],
    text: ['~', '!~'],
    attr: ['=', '!=', '~', '!~']
  };

  // What each operator says out loud. Severity gets its own words, because
  // `<=` on severity means "this and worse" and that is the whole lesson.
  var OP_WORDS = { '=': 'is', '!=': 'is not', '~': 'contains', '!~': 'does not contain',
    '<': 'less than', '<=': 'at most', '>': 'more than', '>=': 'at least' };
  var SEV_WORDS = { '<=': 'this and worse', '<': 'worse than this', '=': 'exactly this',
    '!=': 'anything but this', '>=': 'this and milder', '>': 'milder than this' };

  var NOTES = {
    severity: 'Lower numbers are more severe, so <= err means err and everything worse.',
    src: 'An address, or a prefix: each site is one /19.',
    seq: 'Only devices running sequence numbers carry one. The rest read -1.',
    line: 'This is the plain search: the word on its own, across host, app, severity, facility and message.',
    last: 'Counts back from the end of the environment.',
    since: 'Clock times are the primary site\'s local time, as shown in the toolbar. A window replaces any window already in the box.',
    between: 'Clock times are the primary site\'s local time, as shown in the toolbar. A window replaces any window already in the box.',
    arrival: 'Run the same query both ways. Where the order changes, a clock is wrong.',
    stated: 'The default, so this mostly removes a by arrival already in the box.',
    addr: 'Each site is one /19, so a site prefix picks out every device there.'
  };

  function opsFor(key) {
    if (B.kind === 'devices') return DEVICE_OPS;
    if (key === 'line') return ['~', '!~'];
    return QUERY_OPS[Q.FIELDS[key].kind] || ['='];
  }

  function opLabel(key, op) {
    if (B.kind === 'query' && key === 'severity') return pad(op, OP_W) + SEV_WORDS[op];
    if (B.kind === 'query' && key === 'line') return op === '~' ? 'contains' : 'does not contain';
    return pad(op, OP_W) + OP_WORDS[op];
  }

  function defaultOp(key) {
    if (B.kind === 'devices') return key === 'host' ? '~' : '=';
    if (key === 'severity') return '<=';
    if (key === 'line' || key === 'msg') return '~';
    return '=';
  }

  function valuesFor(key) {
    return B.kind === 'devices' ? deviceValues(B.w, key) : queryValues(B.w, key);
  }

  function option(value, label) {
    var o = el('option', null, label);
    o.value = value;
    return o;
  }

  function row(label, forId, ctl) {
    var r = el('div', 'fh-build-row');
    var l = el('label', 'fh-build-label', label);
    if (forId) l.htmlFor = forId;
    r.appendChild(l);
    r.appendChild(ctl);
    return r;
  }

  function ctl(name) { return $('fh-builder').querySelector('[data-build-ctl="' + name + '"]'); }

  function build() {
    var p = $('fh-builder');
    p.textContent = '';

    var head = el('div', 'fh-build-head');
    head.appendChild(el('span', 'fh-build-title', 'Build a filter'));
    head.appendChild(el('span', 'fh-build-sub',
      B.kind === 'devices' ? 'for the device list' : 'for the collector'));
    p.appendChild(head);

    var field = el('select', 'fh-build-ctl');
    field.id = 'fh-build-field';
    field.setAttribute('data-build-ctl', 'field');
    if (B.kind === 'devices') {
      field.appendChild(option('bare', pad('any text', KEY_W) + 'host, role, site or address'));
      Object.keys(DEVICE_FIELDS).forEach(function (k) {
        field.appendChild(option(k, pad(k, KEY_W) + DEVICE_FIELDS[k].desc));
      });
    } else {
      var g1 = el('optgroup');
      g1.label = 'Fields';
      QUERY_ORDER.forEach(function (k) {
        g1.appendChild(option(k, k === 'line' ? pad('any text', KEY_W) + 'the plain search'
          : pad(k, KEY_W) + Q.FIELDS[k].desc));
      });
      field.appendChild(g1);
      var g2 = el('optgroup');
      g2.label = 'Time and clock';
      Object.keys(CLAUSES).forEach(function (k) {
        g2.appendChild(option(k, pad(CLAUSES[k].name, KEY_W) + CLAUSES[k].desc));
      });
      field.appendChild(g2);
    }
    field.value = B.kind === 'devices' ? 'role' : 'severity';
    p.appendChild(row('Field', 'fh-build-field', field));

    var opRow = row('Operator', 'fh-build-op', el('select', 'fh-build-ctl'));
    opRow.id = 'fh-build-oprow';
    opRow.lastChild.id = 'fh-build-op';
    opRow.lastChild.setAttribute('data-build-ctl', 'op');
    p.appendChild(opRow);

    var valRow = row('Value', null, el('div', 'fh-build-valbox'));
    valRow.id = 'fh-build-valrow';
    valRow.lastChild.id = 'fh-build-valbox';
    p.appendChild(valRow);

    if (B.kind === 'query') {
      var join = el('select', 'fh-build-ctl');
      join.id = 'fh-build-join';
      join.setAttribute('data-build-ctl', 'join');
      join.appendChild(option('and', pad('and', 4) + 'a space: every term must match'));
      join.appendChild(option('or', pad('or', 4) + 'either side may match'));
      var joinRow = row('Join', 'fh-build-join', join);
      joinRow.id = 'fh-build-joinrow';
      p.appendChild(joinRow);
    }

    var out = el('div', 'fh-build-out');
    out.appendChild(el('div', 'fh-build-k', 'Adds'));
    var term = el('div', 'fh-build-term');
    term.id = 'fh-build-term';
    out.appendChild(term);
    out.appendChild(el('div', 'fh-build-k', B.kind === 'devices' ? 'Box' : 'Query'));
    var res = el('div', 'fh-build-result');
    res.id = 'fh-build-result';
    out.appendChild(res);
    p.appendChild(out);

    var note = el('p', 'fh-build-note');
    note.id = 'fh-build-note';
    p.appendChild(note);

    var acts = el('div', 'fh-build-actions');
    acts.appendChild(button('close', 'Close', 'fh-linkbtn'));
    acts.appendChild(button('add', 'Add', 'fh-btn',
      B.kind === 'devices' ? 'Add this term to the device filter' : 'Add this term to the query without running it'));
    if (B.kind === 'query') acts.appendChild(button('run', 'Add and Run', 'fh-btn', 'Add this term and run the query'));
    p.appendChild(acts);

    fieldChanged();
  }

  function button(act, label, cls, title) {
    var b = el('button', cls, label);
    b.type = 'button';
    b.setAttribute('data-build', act);
    if (title) b.title = title;
    return b;
  }

  // A new field means a new operator list and a new kind of value box.
  function fieldChanged() {
    var key = ctl('field').value;
    var clause = B.kind === 'query' ? CLAUSES[key] : null;

    var op = ctl('op');
    op.textContent = '';
    $('fh-build-oprow').hidden = !!clause;
    if (!clause) {
      var key2 = key === 'bare' ? 'host' : key;
      (key === 'bare' ? ['~'] : opsFor(key)).forEach(function (o) {
        op.appendChild(option(o, key === 'bare' ? 'contains' : opLabel(key2, o)));
      });
      op.value = key === 'bare' ? '~' : defaultOp(key);
      op.disabled = key === 'bare';
    }

    var box = $('fh-build-valbox');
    box.textContent = '';
    $('fh-build-valrow').hidden = !!(clause && clause.kind === 'clock');

    if (clause && key === 'last') {
      var num = input('value', '30', 'fh-build-num');
      num.type = 'number';
      num.min = '1';
      box.appendChild(num);
      var unit = el('select', 'fh-build-ctl fh-build-unit');
      unit.setAttribute('data-build-ctl', 'unit');
      [['m', 'minutes'], ['h', 'hours'], ['s', 'seconds'], ['d', 'days']].forEach(function (u) {
        unit.appendChild(option(u[0], u[1]));
      });
      box.appendChild(unit);
    } else if (clause && key === 'since') {
      box.appendChild(input('value', model.hhmm(B.w.t0, B.w.tzOffsetMin), 'fh-build-time', 'hh:mm'));
    } else if (clause && key === 'between') {
      box.appendChild(input('value', model.hhmm(B.w.t0, B.w.tzOffsetMin), 'fh-build-time', 'hh:mm'));
      box.appendChild(el('span', 'fh-build-and', 'and'));
      box.appendChild(input('value2', model.hhmm(B.w.tEnd, B.w.tzOffsetMin), 'fh-build-time', 'hh:mm'));
    } else if (!clause) {
      var v = key === 'bare' ? { text: true, placeholder: 'part of a host, role, site or address' } : valuesFor(key);
      if (v.list) {
        var sel = el('select', 'fh-build-ctl');
        sel.setAttribute('data-build-ctl', 'value');
        sel.id = 'fh-build-value';
        v.list.forEach(function (o) { sel.appendChild(option(o.value, o.label)); });
        if (v.def) sel.value = v.def;
        box.appendChild(sel);
      } else {
        var inp = input('value', '', null, v.placeholder || '');
        inp.id = 'fh-build-value';
        if (v.number) { inp.type = 'number'; inp.min = '-1'; }
        if (v.suggest) {
          // A datalist rather than a select: thousands of hostnames at the
          // top tier, and the student will usually type part of one anyway.
          var dl = el('datalist');
          dl.id = 'fh-build-list';
          v.suggest.forEach(function (o) {
            var opt = el('option');
            opt.value = o.value;
            opt.label = o.label;
            dl.appendChild(opt);
          });
          inp.setAttribute('list', 'fh-build-list');
          box.appendChild(dl);
        }
        box.appendChild(inp);
      }
    }
    $('fh-build-valrow').querySelector('label').htmlFor = $('fh-build-value') ? 'fh-build-value' : '';
    update();
  }

  function input(name, value, cls, placeholder) {
    var i = el('input', 'fh-build-ctl' + (cls ? ' ' + cls : ''));
    i.setAttribute('data-build-ctl', name);
    i.value = value;
    i.spellcheck = false;
    i.autocomplete = 'off';
    if (placeholder) i.placeholder = placeholder;
    return i;
  }

  function readVal(name) { var c = ctl(name); return c ? String(c.value).trim() : ''; }

  var TIME_RE = /^\d{1,2}:\d{2}$/;

  /*
   * Compose the term from the controls, then the whole box as it would read
   * with the term added. Nothing is applied here; this only draws the
   * preview and decides whether Add is allowed.
   */
  function compose() {
    var key = ctl('field').value, cur = B.input.value;
    var clause = B.kind === 'query' ? CLAUSES[key] : null;
    var term = '', why = '';

    if (clause) {
      if (key === 'last') {
        var num = readVal('value');
        if (!/^\d+(\.\d+)?$/.test(num) || !(parseFloat(num) > 0)) why = 'the span needs a number above zero';
        else term = 'last ' + num + readVal('unit');
      } else if (key === 'since') {
        if (!TIME_RE.test(readVal('value'))) why = 'write the time as hh:mm';
        else term = 'since ' + readVal('value');
      } else if (key === 'between') {
        if (!TIME_RE.test(readVal('value')) || !TIME_RE.test(readVal('value2'))) why = 'write both times as hh:mm';
        else term = 'between ' + readVal('value') + ' ' + readVal('value2');
      } else {
        term = 'by ' + key;
      }
      return { term: term, why: why, result: term ? setClause(cur, term, clause.kind) : cur };
    }

    var val = readVal('value');
    if (!val) return { term: '', why: 'choose or type a value', result: cur };

    if (B.kind === 'devices') {
      term = key === 'bare' ? deviceQuote(val, true) : key + ctl('op').value + deviceQuote(val, false);
      if (hasTerm(cur, term)) return { term: term, why: 'that term is already in the box', result: cur };
      var trimmed = cur.replace(/\s+$/, '');
      return { term: term, why: '', result: trimmed ? trimmed + ' ' + term : term };
    }

    term = termFor(key, ctl('op').value, val);
    // The term alone must parse and must compile, so the builder can never be
    // the thing that breaks a query. Parsing is not enough on its own: the
    // parser only tokenizes a regex and an address, and both are checked
    // when the query runs, so those two are checked here as the engine
    // would check them rather than by running the term over every row.
    var alone = Q.parse(term);
    if (alone.error) return { term: term, why: alone.msg + (alone.hint ? '. ' + alone.hint : ''), result: cur, bad: true };
    var problem = valueProblem(key, val);
    if (problem) return { term: term, why: problem, result: cur, bad: true };
    if (hasTerm(splitAtPipe(cur).head, term)) return { term: term, why: 'that term is already in the box', result: cur };
    return { term: term, why: '', result: insertTerm(cur, term, readVal('join')) };
  }

  // Add pressed twice is the likeliest way to write `role=web role=web`.
  function hasTerm(text, term) {
    return (' ' + String(text).replace(/\s+/g, ' ') + ' ').indexOf(' ' + term + ' ') >= 0;
  }

  function valueProblem(key, val) {
    var re = /^\/(.+)\/(i?)$/.exec(val);
    if (re) {
      try { new RegExp(re[1], re[2]); } catch (e) {
        return 'this regex did not compile: ' + (e && e.message ? e.message : e);
      }
      return null;
    }
    if (key === 'src') {
      if (val.indexOf('/') >= 0) return model.parseCidr(val) ? null : val + ' is not a valid prefix. write 10.14.0.0/19';
      if (!model.parseIp4(val) && val !== '0.0.0.0') return val + ' is not an address. write 10.14.3.21, or a prefix';
    }
    return null;
  }

  function update() {
    if (!B) return;
    var key = ctl('field').value;
    var c = compose();
    var hasFilter = B.kind === 'query' && !!splitAtPipe(B.input.value).head.trim();
    var joinRow = $('fh-build-joinrow');
    if (joinRow) joinRow.hidden = !hasFilter || !!CLAUSES[key];

    var term = $('fh-build-term');
    term.textContent = c.term || '';
    term.classList.toggle('is-empty', !c.term);
    if (!c.term) term.textContent = 'nothing yet';
    $('fh-build-result').textContent = c.result || ' ';

    var note = NOTES[key] || '';
    if (B.kind === 'devices') note = key === 'bare' ? 'Bare words match a hostname, role, site or address. Terms in the box all have to match.'
      : (NOTES[key] && key === 'addr' ? NOTES[key] + ' ' : '') + 'Terms in the box all have to match.';
    if (hasFilter && readVal('join') === 'or' && !CLAUSES[key]) {
      note = 'or splits the whole filter in two: everything before it, or this term. Use brackets in the box to group differently.';
    }
    var noteEl = $('fh-build-note');
    noteEl.textContent = c.why ? c.why + '.' : note;
    noteEl.classList.toggle('is-bad', !!c.why && !!c.bad);

    var ok = !!c.term && !c.why;
    var btns = $('fh-builder').querySelectorAll('[data-build="add"], [data-build="run"]');
    for (var i = 0; i < btns.length; i++) btns[i].disabled = !ok;
    // The panel's height changes with the note, and the box's own error line
    // can come and go under it, so it is placed again rather than left where
    // it opened.
    if (!$('fh-builder').hidden) place();
    return c;
  }

  function apply(run) {
    var c = update();
    if (!c || !c.term || c.why) return;
    B.apply(c.result, !!run);
    if (run) { close(); return; }
    update();
  }

  // ---- placement ----------------------------------------------------------
  var GAP = 4, EDGE = 8;

  // The width is a CSS token, so High Visibility can widen the panel along
  // with its type and the stylesheet stays the one place sizes are set.
  function panelWidth() {
    var v = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--fh-builder-w'), 10);
    return isFinite(v) && v > 0 ? v : 460;
  }

  /*
   * Under the box it builds for, left edges aligned, and pulled back on
   * screen when that would overflow. Measured after it is shown, because its
   * height is not known until it is laid out. When there is no room below
   * and more above, it opens upwards rather than covering the box.
   */
  function place() {
    var p = $('fh-builder'), r = B.anchor.getBoundingClientRect();
    var width = Math.min(panelWidth(), window.innerWidth - EDGE * 2);
    p.style.width = width + 'px';
    p.style.maxHeight = '';
    var left = Math.max(EDGE, Math.min(r.left, window.innerWidth - EDGE - width));
    p.style.left = left + 'px';
    var h = p.offsetHeight;
    var below = window.innerHeight - r.bottom - GAP - EDGE;
    var above = r.top - GAP - EDGE;
    if (h > below && above > below) {
      p.style.maxHeight = above + 'px';
      p.style.top = Math.max(EDGE, r.top - GAP - Math.min(h, above)) + 'px';
    } else {
      p.style.maxHeight = below + 'px';
      p.style.top = (r.bottom + GAP) + 'px';
    }
  }

  // ---- open and close -----------------------------------------------------
  function open(cfg) {
    if (B) close();
    init();
    B = cfg;
    var p = $('fh-builder');
    p.setAttribute('aria-label', B.kind === 'devices' ? 'Build a device filter' : 'Build a query filter');
    build();
    p.hidden = false;
    place();
    if (B.opener) {
      B.opener.setAttribute('aria-expanded', 'true');
      B.opener.classList.add('is-open');
    }
    ctl('field').focus();
  }

  function close(refocus) {
    if (!B) return;
    var cfg = B;
    B = null;
    var p = $('fh-builder');
    if (p) { p.hidden = true; p.textContent = ''; }
    if (cfg.opener) {
      cfg.opener.setAttribute('aria-expanded', 'false');
      cfg.opener.classList.remove('is-open');
    }
    if (refocus && cfg.input) cfg.input.focus();
  }

  function toggle(cfg) {
    if (B && B.kind === cfg.kind) { close(); return; }
    open(cfg);
  }

  function isOpen() { return !!B; }

  /*
   * One set of listeners, bound once to the static panel and to the
   * document. The panel's own buttons carry `data-build` rather than
   * `data-action` for the drawer's reason: they have their own delegated
   * listener, and the document-level action dispatcher should never see them.
   */
  function init() {
    if (wired) return;
    var p = $('fh-builder');
    if (!p) return;
    wired = true;

    p.addEventListener('change', function (ev) {
      if (!B) return;
      if (ev.target.getAttribute('data-build-ctl') === 'field') fieldChanged();
      else update();
    });
    p.addEventListener('input', function () { if (B) update(); });
    // The box may have been edited while the panel was open. Re-reading it
    // whenever the student comes back to the panel keeps the preview true.
    p.addEventListener('focusin', function () { if (B) update(); });
    p.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-build]');
      if (!b || !B) return;
      var act = b.getAttribute('data-build');
      if (act === 'close') close(true);
      else if (act === 'add') apply(false);
      else if (act === 'run') apply(true);
    });
    p.addEventListener('keydown', function (ev) {
      if (!B) return;
      if (ev.key === 'Escape') { ev.stopPropagation(); close(true); return; }
      // Enter in a text box does the primary thing: run for the collector,
      // add for the device list, which filters as it changes anyway.
      if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') {
        ev.preventDefault();
        apply(B.kind === 'query');
      }
    });

    // An outside click closes it, sparing the panel, the button that opens it
    // and the box it writes into, so the student can edit the box with the
    // builder still up. The opener is spared by identity too, because the
    // dashboard's Add filter (U16) opens it without being a Builder button.
    document.addEventListener('click', function (ev) {
      if (!B) return;
      var t = ev.target;
      if (t.closest('#fh-builder') || t.closest('.fh-build-btn') || t === B.input) return;
      if (B.opener && B.opener.contains(t)) return;
      close();
    });
    document.addEventListener('keydown', function (ev) {
      if (B && ev.key === 'Escape') close(true);
    });
    window.addEventListener('resize', function () { if (B) close(); });
  }

  NS.builder = {
    init: init, open: open, close: close, toggle: toggle, isOpen: isOpen,
    termFor: termFor, insertTerm: insertTerm, setClause: setClause,
    quoteValue: quoteValue, quoteText: quoteText, deviceQuote: deviceQuote, valueProblem: valueProblem,
    queryValues: queryValues, deviceValues: deviceValues,
    parseDeviceFilter: parseDeviceFilter, matchDevices: matchDevices,
    DEVICE_FIELDS: DEVICE_FIELDS, DEVICE_ALIASES: DEVICE_ALIASES
  };
})(window.Firehose = window.Firehose || {});
