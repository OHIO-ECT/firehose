/*
 * Firehose company briefing (U13): the organisation and its network, as the
 * day-one briefing a new analyst at the collector gets (user direction,
 * 2026-10-07: "Like Nightshift add a Company button that provides info, maps
 * and details about the company being shown").
 *
 *   describe(w) ... the estate as data: company, sites, logging paths, roles
 *   render(w) ..... the whole briefing as DOM, the two maps first
 *
 * DRAWN FROM THE WORLD, never from a fixed picture, the way Nightshift's
 * infra.js is: every code has its own sites, address plan, relays and role
 * mix, so the briefing is generated exactly as the environment is.
 *
 * STRUCTURE, NEVER BEHAVIOUR, Nightshift's rule carried over whole. The
 * briefing says what exists, where it sits, how its logs reach the collector
 * and what kinds of message each device sends. It never states a schedule, a
 * change, an owner, or anything a red herring will be settled by: those belong
 * to the context registers in milestone 3, where finding them is part of the
 * work. Everything here is already in the inventory, which the device list
 * shows for free; the briefing only lays it out so it can be read.
 *
 * Pure: no handlers, no state. menu.js and ui.js put it in the modal. Text
 * goes in through textContent, and the maps are SVG built node by node.
 */
(function (NS) {
  'use strict';

  var model = NS.model, R = NS.render;
  var SVGNS = 'http://www.w3.org/2000/svg';

  // How the roles group on a map, in the order a site is built outward.
  var GROUPS = [
    { key: 'network', label: 'network', roles: ['edge', 'fw', 'core', 'dist', 'access'] },
    { key: 'wireless', label: 'wireless', roles: ['ap'] },
    { key: 'servers', label: 'servers', roles: ['web', 'db', 'mail', 'lb', 'dns', 'dhcp', 'ntp', 'backup', 'esx'] }
  ];

  // What each kind of device logs, from the message mix baseline.js draws
  // for it. Kinds of message, never how often or when.
  var ROLE_INFO = {
    core: 'Spanning tree changes, interfaces and line protocol going up and down, OSPF neighbours, access-list denies, configuration changes.',
    dist: 'Spanning tree, line protocol, OSPF neighbours and access-list denies between the core and the access layer.',
    access: 'The ports desks and phones plug into: links up and down, port security, duplex mismatches, spanning tree.',
    edge: 'Where a site meets its provider: BGP and OSPF neighbours, access-list denies, configuration changes.',
    fw: 'Connections the access lists deny, and administrators signing in over SSH.',
    web: 'Requests served and slow upstreams from nginx, scheduled jobs, SSH sign-ins accepted and failed, sudo.',
    db: 'Scheduled jobs, SSH sign-ins accepted and failed, sudo, disk usage, services starting and stopping.',
    mail: 'Mail delivered and deferred by postfix, scheduled jobs, SSH sign-ins.',
    lb: 'Requests passed to the web servers, and back ends answering 502, from nginx.',
    dns: 'Name queries answered and failed by the resolver, and SSH sign-ins.',
    dhcp: 'Address leases acknowledged, and SSH sign-ins.',
    ntp: 'Time synchronisation state, and SSH sign-ins.',
    relay: 'Its own rsyslog service starting and summarising repeats. It forwards every other device at its site to the collector.',
    backup: 'Backup jobs starting and finishing, scheduled jobs, SSH sign-ins.',
    esx: 'Services starting and stopping, scheduled jobs, disk usage, sessions, from the hypervisor itself.',
    ap: 'Wireless clients associating and roaming between access points.'
  };

  // What a service account's name says it belongs to.
  var SVC_INFO = {
    'svc-backup': 'the backup service', 'svc-monitor': 'monitoring', 'svc-deploy': 'software deployment',
    'svc-scanner': 'the vulnerability scanner', 'svc-sync': 'directory and file synchronisation',
    'svc-report': 'scheduled reporting', 'svc-ansible': 'configuration management (Ansible)',
    'svc-nagios': 'monitoring (Nagios)', 'svc-zabbix': 'monitoring (Zabbix)', 'svc-collectd': 'metrics collection (collectd)'
  };

  function n(x) { return Number(x).toLocaleString('en-US'); }
  function plural(k, one, many) { return n(k) + ' ' + (k === 1 ? one : (many || one + 's')); }
  function hh(h) { return ('0' + h).slice(-2) + ':00'; }

  // "18 network, 11 wireless, 23 servers", leaving out what a site has none of.
  function groupText(g) {
    var out = [];
    if (g.network) out.push(n(g.network) + ' network');
    if (g.wireless) out.push(n(g.wireless) + ' wireless');
    if (g.servers) out.push(plural(g.servers, 'server'));
    return out.join(', ') || 'no devices';
  }

  // Items joined onto lines of at most `max` characters, never splitting an
  // item, so a narrow map column wraps instead of running out of its box.
  function wrapItems(items, max) {
    var lines = [], line = '';
    items.forEach(function (it) {
      if (line && (line + ', ' + it).length > max) { lines.push(line + ','); line = it; }
      else line = line ? line + ', ' + it : it;
    });
    if (line) lines.push(line);
    return lines;
  }

  // ---- the estate as data ---------------------------------------------------

  function describe(w) {
    var devs = w.devices || [], off = w.tzOffsetMin || 0;
    var roleOf = {};
    GROUPS.forEach(function (g) { g.roles.forEach(function (r) { roleOf[r] = g.key; }); });

    var sites = w.sites.map(function (st) {
      var mine = devs.filter(function (d) { return d.siteIdx === st.idx; });
      var groups = { network: 0, wireless: 0, servers: 0 }, byRole = {}, tr = {}, seq = 0;
      var relay = null, viaRelay = 0, direct = 0;
      mine.forEach(function (d) {
        if (roleOf[d.role]) groups[roleOf[d.role]]++;
        byRole[d.role] = (byRole[d.role] || 0) + 1;
        tr[d.transport] = (tr[d.transport] || 0) + 1;
        if (d.seq) seq++;
        if (d.relay && !relay) relay = { host: d.host, addr: d.addr, transport: d.transportLabel };
      });
      mine.forEach(function (d) {
        if (d.relay) return;
        if (relay && d.forwardVia === relay.host) viaRelay++; else direct++;
      });
      return {
        name: st.name, tag: st.tag, tz: st.tzLabel, prefix: model.ip4(st.netBase) + '/19',
        n: mine.length, groups: groups, byRole: byRole, transports: tr, sequenced: seq,
        relay: relay, viaRelay: viaRelay, direct: direct, primary: st.idx === 0
      };
    });

    var roles = model.ROLES.map(function (r) {
      var mine = devs.filter(function (d) { return d.role === r.key; });
      if (!mine.length) return null;
      var vend = {};
      mine.forEach(function (d) { vend[d.vendor] = (vend[d.vendor] || 0) + 1; });
      var fmts = {};
      mine.forEach(function (d) { fmts[d.fmt] = (fmts[d.fmt] || 0) + 1; });
      return {
        key: r.key, label: r.label, n: mine.length,
        vendors: Object.keys(vend).sort(function (a, b) { return vend[b] - vend[a]; })
          .map(function (v) { return v + (Object.keys(vend).length > 1 ? ' ' + vend[v] : ''); }),
        formats: Object.keys(fmts).map(function (f) { return model.FORMATS[f].label; }),
        sequenced: mine.filter(function (d) { return d.seq; }).length,
        facilities: r.facilities.slice(), info: ROLE_INFO[r.key] || ''
      };
    }).filter(Boolean);

    function tally(field, list, keyOf) {
      return list.map(function (x) {
        var k = keyOf(x);
        return { key: k, label: x.label, note: x.note || '', lossy: !!x.lossy,
          n: devs.filter(function (d) { return d[field] === (field === 'fmt' ? x.idx : k); }).length };
      }).filter(function (x) { return x.n > 0; });
    }

    var siteScoped = devs.filter(function (d) { return model.ROLE_BY_KEY[d.role].siteScoped && !d.relay; })[0];
    var plain = devs.filter(function (d) { return !model.ROLE_BY_KEY[d.role].siteScoped; })[0];

    return {
      org: w.org.name, domain: w.org.domain, net: '10.' + w.org.octet + '.0.0/16',
      hours: hh(w.org.dayStart) + ' to ' + hh(w.org.dayEnd),
      window: model.hhmm(w.t0, off) + ' to ' + model.hhmm(w.tEnd, off), tz: w.sites[0].tzLabel,
      tier: w.tier.name, devices: devs.length, people: (w.humanUsers || []).length,
      login: (w.humanUsers && w.humanUsers[0]) ? w.humanUsers[0].login : '',
      services: (w.svcUsers || []).map(function (u) { return { login: u.login, info: SVC_INFO[u.login] || '' }; }),
      collector: model.ip4(w.collectorIp),
      mgmt: '10.' + w.org.octet + '.250.0/24',
      sites: sites, roles: roles,
      transports: tally('transport', model.TRANSPORTS, function (x) { return x.key; }),
      formats: tally('fmt', model.FORMATS, function (x) { return x.key; }),
      sequenced: devs.filter(function (d) { return d.seq; }).length,
      zones: sites.map(function (s) { return s.tz; }).filter(function (z, i, a) { return a.indexOf(z) === i; }),
      siteScoped: siteScoped ? siteScoped.host : '', plain: plain ? plain.host : '',
      primary: sites[0]
    };
  }

  // ---- drawing --------------------------------------------------------------

  function el(tag, cls, text) { return R.el(tag, cls, text); }
  function svg(tag, attrs, text) {
    var e = document.createElementNS(SVGNS, tag);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = String(text);
    return e;
  }

  // A box: a bold title, then lines of mono detail. `h` lets a row share the
  // tallest box's height.
  function box(root, x, y, w, h, title, lines, cls) {
    root.appendChild(svg('rect', { 'class': 'fh-co-box' + (cls ? ' ' + cls : ''), x: x, y: y, width: w, height: h, rx: 6 }));
    root.appendChild(svg('text', { 'class': 'fh-co-title', x: x + 10, y: y + 18 }, title));
    lines.forEach(function (l, i) {
      root.appendChild(svg('text', { 'class': 'fh-co-line', x: x + 10, y: y + 35 + i * 15 }, l));
    });
  }
  function boxH(lines) { return 26 + lines.length * 15 + 6; }

  // A flow line drawn from the sender up to the receiver, arrow at the
  // receiving end, because logs travel toward the collector.
  function flow(root, x1, y1, x2, y2, cls) {
    root.appendChild(svg('line', { 'class': 'fh-co-flow' + (cls ? ' ' + cls : ''), x1: x1, y1: y1, x2: x2, y2: y2,
      'marker-end': 'url(#fh-co-arrow)' }));
  }

  function defs(root) {
    var d = svg('defs', {});
    var mk = svg('marker', { id: 'fh-co-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5,
      markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
    mk.appendChild(svg('path', { 'class': 'fh-co-arrowhead', d: 'M0,0 L10,5 L0,10 z' }));
    d.appendChild(mk);
    root.appendChild(d);
  }

  /*
   * Map one: how logs reach the collector. The collector across the top,
   * each site's syslog relay under it where the site has one, and the sites
   * along the bottom. Arrows run the way the messages do, from the devices
   * upward, so a site with no relay is visibly a site whose devices send
   * straight across the wide area network.
   */
  var MW = 880;
  function logMap(d) {
    var cols = d.sites.length, gap = 12, cw = (MW - 20 - gap * (cols - 1)) / cols;
    var anyRelay = d.sites.some(function (s) { return !!s.relay; });
    // Mono at 11px is about 6.7px a character; the box has 10px each side.
    var maxChars = Math.max(12, Math.floor((cw - 20) / 6.7));
    var lines = d.sites.map(function (s) {
      var tr = [];
      if (s.transports.udp514) tr.push('UDP ' + s.transports.udp514);
      if (s.transports.tcp514) tr.push('TCP ' + s.transports.tcp514);
      if (s.transports.tls6514) tr.push('TLS ' + s.transports.tls6514);
      var out = [s.tag + '  ' + s.prefix, s.tz + (s.primary ? ', primary' : ''), plural(s.n, 'device')];
      var gp = groupText(s.groups).split(', ');
      return out.concat(wrapItems(gp, maxChars), wrapItems(tr, maxChars));
    });
    var sh = Math.max.apply(null, lines.map(boxH));
    var colY = 8, colH = 48, busY = colY + colH + 26;
    var relayY = busY + 30, relayH = boxH(['x', 'x']);
    var siteY = anyRelay ? relayY + relayH + 40 : busY + 46;
    var H = siteY + sh + 10;
    var root = svg('svg', { 'class': 'fh-co-svg', viewBox: '0 0 ' + MW + ' ' + H, role: 'img',
      'aria-label': 'How logs reach the collector at ' + d.org });
    defs(root);

    var colW = Math.min(420, MW - 40), colX = (MW - colW) / 2;
    root.appendChild(svg('rect', { 'class': 'fh-co-box fh-co-collector', x: colX, y: colY, width: colW, height: colH, rx: 24 }));
    root.appendChild(svg('text', { 'class': 'fh-co-title fh-co-ontint', x: MW / 2, y: colY + 20, 'text-anchor': 'middle' },
      'The collector, where you are'));
    root.appendChild(svg('text', { 'class': 'fh-co-line fh-co-ontint', x: MW / 2, y: colY + 37, 'text-anchor': 'middle' },
      d.collector + '  receives syslog from every device'));

    var x0 = 10 + cw / 2, x1 = 10 + (cols - 1) * (cw + gap) + cw / 2;
    root.appendChild(svg('line', { 'class': 'fh-co-bus', x1: Math.min(x0, MW / 2), x2: Math.max(x1, MW / 2), y1: busY, y2: busY }));
    flow(root, MW / 2, busY, MW / 2, colY + colH + 2);

    d.sites.forEach(function (s, i) {
      var x = 10 + i * (cw + gap), cx = x + cw / 2;
      if (s.relay) {
        flow(root, cx, relayY, cx, busY);
        box(root, x, relayY, cw, relayH, s.relay.host, [s.relay.addr, s.relay.transport + ' onward'], 'fh-co-relay');
        flow(root, cx, siteY, cx, relayY + relayH + 2);
        if (s.direct) {
          root.appendChild(svg('text', { 'class': 'fh-co-note', x: cx + 6, y: siteY - 12 }, s.direct + ' direct'));
        }
      } else {
        flow(root, cx, siteY, cx, busY, 'fh-co-direct');
        // The label sits beside the line; in a narrow column it says less,
        // and in the last column it sits on the left so it is never clipped.
        var last = i === cols - 1 && cols > 1;
        root.appendChild(svg('text', { 'class': 'fh-co-note', x: last ? cx - 6 : cx + 6, y: (busY + siteY) / 2 + 4,
          'text-anchor': last ? 'end' : 'start' }, cw >= 220 ? 'straight to the collector' : 'direct'));
      }
      box(root, x, siteY, cw, sh, s.name, lines[i], s.primary ? 'fh-co-primary' : '');
    });
    return root;
  }

  /*
   * Map two: inside the busiest site, from the provider down to the ports
   * people plug into, with the servers and the relay off the core. Generic
   * in shape, counted from this site's own inventory, so a student reading
   * an OSPF neighbour change or a spanning tree event can place it.
   */
  function siteMap(d) {
    var s = d.sites.slice().sort(function (a, b) { return b.n - a.n; })[0];
    var c = function (r) { return s.byRole[r] || 0; };
    var chain = [
      { t: 'Provider', l: ['the internet and the WAN'], cls: 'fh-co-outside' },
      { r: 'edge', t: 'Edge routers' }, { r: 'fw', t: 'Firewalls' }, { r: 'core', t: 'Core switches' },
      { r: 'dist', t: 'Distribution switches' }, { r: 'access', t: 'Access switches' }, { r: 'ap', t: 'Wireless access points' }
    ].filter(function (x) { return !x.r || c(x.r); });
    chain.forEach(function (x) { if (x.r) x.l = [plural(c(x.r), x.r === 'ap' ? 'access point' : 'device')]; });
    // "DNS server" reads as DNS, "Web server" as web: the role without the
    // word server, acronyms left as they are.
    var srv = GROUPS[2].roles.filter(function (r) { return c(r); }).map(function (r) {
      var lab = model.ROLE_BY_KEY[r].label.replace(/ server$/, '');
      return c(r) + ' ' + (/^[A-Z]{2,}$/.test(lab) ? lab : lab.charAt(0).toLowerCase() + lab.slice(1));
    });
    var bw = 300, bh = boxH(['x']), vgap = 22, lx = 40;
    var H = 8 + chain.length * (bh + vgap) + 8;
    var root = svg('svg', { 'class': 'fh-co-svg', viewBox: '0 0 ' + MW + ' ' + H, role: 'img',
      'aria-label': 'Inside ' + s.name + ', from the provider to the access layer' });
    defs(root);
    chain.forEach(function (x, i) {
      var y = 8 + i * (bh + vgap);
      box(root, lx, y, bw, bh, x.t, x.l, x.cls || '');
      if (i) root.appendChild(svg('line', { 'class': 'fh-co-link', x1: lx + bw / 2, y1: y - vgap, x2: lx + bw / 2, y2: y }));
    });
    // Servers and the relay hang off the core, the way a data centre row
    // hangs off the core switches.
    var coreIdx = -1;
    chain.forEach(function (x, i) { if (x.r === 'core') coreIdx = i; });
    var anchorY = 8 + Math.max(0, coreIdx) * (bh + vgap) + bh / 2;
    var rx = lx + bw + 120, rw = MW - rx - 20;
    var srvLines = [];
    for (var i = 0; i < srv.length; i += 3) srvLines.push(srv.slice(i, i + 3).join(', '));
    if (!srvLines.length) srvLines = ['none at this site'];
    var sy = Math.max(8, anchorY - 40), shh = boxH(srvLines);
    root.appendChild(svg('line', { 'class': 'fh-co-link', x1: lx + bw, y1: anchorY, x2: rx, y2: sy + shh / 2 }));
    box(root, rx, sy, rw, shh, 'Servers', srvLines);
    if (s.relay) {
      var ry = sy + shh + 26, rhh = boxH(['x', 'x']);
      root.appendChild(svg('line', { 'class': 'fh-co-link', x1: lx + bw, y1: anchorY, x2: rx, y2: ry + rhh / 2 }));
      box(root, rx, ry, rw, rhh, 'Syslog relay ' + s.relay.host, [s.relay.addr + ', collects this site and forwards it',
        s.relay.transport + ' to the collector at ' + d.collector], 'fh-co-relay');
    }
    return { svg: root, site: s };
  }

  // ---- the briefing ---------------------------------------------------------

  function table(head, rows, keyCol) {
    var t = el('table', 'fh-co-table'), th = el('thead'), tr = el('tr');
    head.forEach(function (h) { tr.appendChild(el('th', null, h)); });
    th.appendChild(tr); t.appendChild(th);
    var tb = el('tbody');
    rows.forEach(function (r) {
      var row = el('tr');
      r.forEach(function (c, i) {
        var td = el('td', i === 0 && keyCol ? 'fh-co-key' : null);
        if (c && c.nodeType) td.appendChild(c); else td.textContent = c;
        row.appendChild(td);
      });
      tb.appendChild(row);
    });
    t.appendChild(tb);
    return t;
  }

  function para(parts) {
    var p = el('p');
    parts.forEach(function (x) {
      if (typeof x === 'string') p.appendChild(document.createTextNode(x));
      else if (x.b) p.appendChild(el('b', null, x.b));
      else if (x.code) p.appendChild(el('code', null, x.code));
    });
    return p;
  }

  function render(w) {
    var d = describe(w), f = el('div', 'fh-co');

    f.appendChild(el('p', 'fh-gs-lead', 'Everything here is the estate, not the incident: it is all in the inventory, '
      + 'which the device list shows too. It says what exists and how its logs travel, never what happened today.'));

    f.appendChild(el('h3', null, 'The company'));
    f.appendChild(para([{ b: d.org }, ' (' + d.domain + ') runs ' + plural(d.devices, 'device')
      + (d.sites.length > 1 ? ' across ' + plural(d.sites.length, 'site') : ' at one site, ' + d.sites[0].name)
      + ', all inside ' + d.net + ', with ' + plural(d.people, 'person', 'people')
      + ' signing in to its servers. Business hours are ' + d.hours + (d.sites.length > 1 ? ' at the primary site' : '')
      + ', and this environment covers ' + d.window + ' ' + d.tz + '. ' + (d.zones.length > 1
        ? 'Its sites span ' + d.zones.length + ' timezones (' + d.zones.join(', ') + '), and RFC 3164 lines carry no offset, '
          + 'so a site\'s timezone is part of reading its times.'
        : (d.sites.length > 1 ? 'Every site is' : 'The site is') + ' on ' + d.tz + ' time.')]));

    f.appendChild(el('h3', null, 'How logs reach the collector'));
    var m1 = el('div', 'fh-co-diagram');
    m1.appendChild(logMap(d));
    f.appendChild(m1);
    var relays = d.sites.filter(function (s) { return !!s.relay; });
    f.appendChild(para(['Every device sends syslog to the collector you are working. ',
      relays.length ? (relays.length === d.sites.length ? (d.sites.length === 1 ? 'The site' : 'Each site')
        : (relays.length === 1 ? 'One of the ' : relays.length + ' of the ') + d.sites.length + ' sites')
        + (relays.length > 1 && relays.length < d.sites.length ? ' send' : ' sends')
        + ' through a syslog relay of ' + (relays.length > 1 ? 'their' : 'its') + ' own, which receives '
        + (relays.length > 1 ? 'that' : 'the') + ' site\'s messages and passes them on over TCP'
        + (relays.length < d.sites.length ? '; a site without one sends straight across the wide area network' : '')
        + '. A relay is the one place a message is handled twice before it arrives, which is worth remembering '
        + 'when a line looks rewritten.'
        : 'No site here has a relay, so every message travels straight to the collector.',
      ' The ', { b: 'transport' }, ' a device uses decides what can be lost on the way:']));
    f.appendChild(table(['Transport', 'Devices', 'What it means'], d.transports.map(function (t) {
      return [t.label, n(t.n), t.note + (t.lossy ? ' A message lost here leaves a hole only sequence numbers can prove.' : '')];
    }), true));

    var sm = siteMap(d);
    f.appendChild(el('h3', null, 'Inside ' + sm.site.name));
    var m2 = el('div', 'fh-co-diagram');
    m2.appendChild(sm.svg);
    f.appendChild(m2);
    f.appendChild(el('p', 'fh-note', (d.sites.length > 1 ? 'The busiest site, ' : 'The site, ')
      + 'from the provider down to the ports people plug into, counted from its own inventory. '
      + 'A layer a site does not have is left out rather than drawn empty.'));

    f.appendChild(el('h3', null, 'Address plan'));
    var plan = [[d.collector, 'The collector', 'Where every message arrives, on the management network ' + d.mgmt
      + ', outside every site. Not a device in the inventory: it is where you are standing.']];
    d.sites.forEach(function (s) {
      plan.push([s.prefix, s.name + ' (' + s.tag + '), ' + s.tz + ' time',
        plural(s.n, 'device') + ': ' + groupText(s.groups)
          + (s.relay ? '. Relay ' + s.relay.host + ' at ' + s.relay.addr + '.' : '.')]);
    });
    f.appendChild(table(['Range', 'Site', 'What is there'], plan, true));
    f.appendChild(para(['Every site is one /19, so a prefix picks out a whole site: ',
      { code: 'addr=' + d.sites[0].prefix }, ' in the device box lists ' + d.sites[0].name + ', and ',
      { code: 'src=' + d.sites[0].prefix }, ' in the query bar finds every message from it.']));

    f.appendChild(el('h3', null, 'The devices'));
    f.appendChild(table(['Role', 'Devices', 'Made by', 'Sends', 'What it logs'], d.roles.map(function (r) {
      var cell = el('span');
      cell.appendChild(el('code', null, r.key));
      cell.appendChild(document.createElement('br'));
      cell.appendChild(document.createTextNode(r.label));
      var sends = r.formats.join(', ') + ', facility ' + r.facilities.join(' or ')
        + (r.sequenced ? '. Sequence numbers on ' + (r.sequenced === r.n ? 'all' : r.sequenced + ' of ' + r.n) : '');
      return [cell, n(r.n), r.vendors.join(', '), sends, r.info];
    })));
    f.appendChild(para((d.sequenced
      ? [plural(d.sequenced, 'device') + (d.sequenced === 1 ? ' sends' : ' send') + ' sequence numbers, and only '
        + (d.sequenced === 1 ? 'that one' : 'those') + ' can prove a message never arrived: ', { code: '| gap' }, ' reads them. ']
      : ['No device here sends sequence numbers, so a lost message cannot be proved lost: ', { code: '| gap' },
        ' has nothing to read. ']).concat(['Facilities are what ', { code: 'facility=' },
      ' filters on, and the role is ', { code: 'role=' }, ' in both the query bar and the device box.'])));

    f.appendChild(el('h3', null, 'Wire formats'));
    f.appendChild(table(['Format', 'Devices', 'What it looks like'], d.formats.map(function (x) {
      return [x.label, n(x.n), x.note];
    }), true));

    f.appendChild(el('h3', null, 'Names and accounts'));
    f.appendChild(para(['Host names say what and where: ', { code: d.siteScoped || 'sw-core-ath-01' },
      ' is a role, a site tag and a number, used for the network gear that belongs to a site, while servers are a role and a '
      + 'number, like ', { code: d.plain || 'web01' }, '. Every host\'s full name ends ', { code: '.' + d.domain }, '. ',
      d.login ? 'People sign in as their first initial, a dot, and their surname, for example ' : '',
      d.login ? { code: d.login } : '', d.login ? '. ' : '',
      'Accounts beginning ', { code: 'svc-' }, ' belong to software, not people:']));
    f.appendChild(table(['Service account', 'Belongs to'], d.services.map(function (u) {
      return [el('code', null, u.login), u.info];
    })));
    return f;
  }

  NS.company = { describe: describe, render: render, ROLE_INFO: ROLE_INFO, GROUPS: GROUPS };
})(window.Firehose = window.Firehose || {});
