/*
 * Firehose identity pass: the org, its sites, its devices, and the registers
 * behind the context pane.
 *
 *   build(w, cfg, rng, nameRng) ... org, sites, subnets, devices, inventory
 *
 * THE INVENTORY IS NOT DECORATION. It is the register `silence` iterates, and
 * `silence` is the only question in the language that a search term cannot
 * answer: a dead device sends nothing, so it is found by noticing what is
 * missing rather than by searching for anything. Every other verb reads the
 * event stream; this one reads the device list.
 *
 * DRAW COUNT DEPENDS ONLY ON THE TIER, never on anything downstream. The tier
 * is fixed before generation and mixed into the seed, so that is legal; a
 * dependency on a later pass's output would not be. Everything a later pass
 * needs to SELECT from lives on the returned device records: role, site,
 * format, transport, forwarding destination, sequence-number support, clock
 * status and lifecycle status.
 *
 * THREE FIELDS ARE LOAD-BEARING EARLY, before the faults that use them exist:
 *
 *   status ..... `decommissioned` and `lab` devices are legitimately quiet, so
 *                `silence` returns more than one row and a student still has
 *                to discriminate. Solvability invariant 7 asserts one exists.
 *   seq ........ only a device running sequence numbers can PROVE loss. Which
 *                devices have it on is world shape, decided here.
 *   tz ......... RFC 3164 carries no offset, so a device an hour west is
 *                indistinguishable from a clock an hour slow. The inventory is
 *                where that gets settled.
 */
(function (NS) {
  'use strict';

  var model = NS.model, names = NS.names;

  /*
   * How the remainder of an estate is made up once the guaranteed roles are
   * placed. Weights are the shape of a real campus: mostly access switches and
   * access points, a thin layer of servers.
   */
  var FILL_MIX = [
    { role: 'access', w: 30 },
    { role: 'ap',     w: 26 },
    { role: 'web',    w: 8 },
    { role: 'esx',    w: 5 },
    { role: 'db',     w: 4 },
    { role: 'dist',   w: 4 },
    { role: 'lb',     w: 2 },
    { role: 'mail',   w: 2 },
    { role: 'dns',    w: 2 },
    { role: 'dhcp',   w: 2 },
    { role: 'backup', w: 1 },
    { role: 'ntp',    w: 1 }
  ];

  // Placed before the fill, in this order, trimmed to fit a small estate.
  var GUARANTEED = ['fw', 'edge', 'dns', 'dhcp', 'web', 'db', 'ntp', 'mail', 'lb', 'backup'];

  var OS_BY_VENDOR = {
    cisco: ['IOS 15.2(7)E4', 'IOS-XE 17.6.4', 'IOS 15.0(2)SE11'],
    juniper: ['Junos 21.4R3', 'Junos 20.4R3'],
    aruba: ['ArubaOS 8.10.0.4', 'AOS-CX 10.09'],
    palo: ['PAN-OS 10.2.6'],
    ubuntu: ['Ubuntu 22.04.3 LTS', 'Ubuntu 24.04 LTS'],
    rhel: ['RHEL 9.3', 'RHEL 8.9'],
    freebsd: ['FreeBSD 14.0-RELEASE'],
    vmware: ['ESXi 8.0 U2']
  };

  function vendorFor(roleKey, rng) {
    var pool = model.VENDORS.filter(function (v) { return v.roles.indexOf(roleKey) >= 0; });
    if (!pool.length) return model.VENDORS[4];
    return pool[rng.int(0, pool.length - 1)];
  }

  /*
   * The role plan: which device is what, and at which site.
   *
   * Built as a list before any addresses or names are drawn, so the estate's
   * shape is decided in one place and the naming loop below is a straight walk.
   */
  function planRoles(tier, nDevices, nSites, rng) {
    if (tier.key === 'single') return [{ role: 'web', site: 0 }];

    var plan = [], i, s;

    // One core per site, and a pair of distribution switches per site once the
    // estate is big enough to have a distribution layer at all.
    for (s = 0; s < nSites; s++) {
      plan.push({ role: 'core', site: s });
      if (tier.idx >= 2) { plan.push({ role: 'dist', site: s }); plan.push({ role: 'dist', site: s }); }
    }

    for (i = 0; i < tier.relays; i++) plan.push({ role: 'relay', site: i % nSites });

    for (i = 0; i < GUARANTEED.length && plan.length < nDevices; i++) {
      plan.push({ role: GUARANTEED[i], site: 0 });
    }

    // Trim rather than overflow: a Small estate of eight devices takes the
    // first eight of the priority order and is a coherent small network.
    if (plan.length > nDevices) plan = plan.slice(0, nDevices);

    while (plan.length < nDevices) {
      plan.push({ role: rng.weighted(FILL_MIX).role, site: rng.int(0, nSites - 1) });
    }
    return plan;
  }

  function build(w, cfg, rng, nameRng) {
    var tier = cfg.tier, i;

    var nDevices = rng.int(tier.devices[0], tier.devices[1]);
    var nSites = tier.sites;

    var orgName = names.pick('org', nameRng, []);
    var org = {
      name: orgName,
      // The DNS name the RFC 5424 hostname field carries. example.org is
      // reserved for documentation, so a student who copies a line out of the
      // tool cannot accidentally name a real host.
      domain: orgName.toLowerCase().replace(/[^a-z0-9]+/g, '') + '.example.org',
      // Second octet of the address plan. An estate at 10.14.x.x and another
      // at 10.203.x.x look meaningfully different in the collector pane.
      octet: rng.int(2, 240),
      dayStart: rng.int(7, 9),
      dayEnd: rng.int(17, 19)
    };
    w.org = org;

    // The day the environment happened. Drawn rather than taken from the
    // clock, so a code renders the same RFC 5424 timestamps in every session
    // and in the headless harness.
    var dayOffset = rng.int(0, 300);

    // Sites. The primary site is index 0 and its timezone is the one the pane
    // and the query bar speak in.
    var usedSites = [], sites = [];
    for (i = 0; i < nSites; i++) {
      var sname = names.pick('site', nameRng, usedSites);
      usedSites.push(sname);
      // Timezones only vary once an estate is big enough to span them. Below
      // Enterprise every site is Eastern, so the skew trap and the timezone
      // trap cannot be confused with each other at the tiers that teach them
      // separately.
      var tz = (tier.idx >= 3 && i > 0)
        ? model.TIMEZONES[rng.int(0, model.TIMEZONES.length - 2)]
        : model.TIMEZONES[0];
      sites.push({
        idx: i, name: sname, tag: names.siteTagFor(sname),
        tz: tz.key, tzLabel: tz.label, offsetMin: tz.offsetMin,
        netBase: model.parseIp4('10.' + org.octet + '.' + (i * 32) + '.0')
      });
    }
    w.sites = sites;
    w.tzOffsetMin = sites[0].offsetMin;

    // dayBase is the UTC instant of LOCAL MIDNIGHT at the primary site, so a
    // wall-clock time in a query is dayBase plus the seconds and nothing has
    // to reason about the runner's own timezone.
    w.dayBase = model.EPOCH_BASE + dayOffset * model.DAY - w.tzOffsetMin * model.MIN;
    w.t0 = w.dayBase + model.WINDOW_START_HOUR * model.HOUR;
    w.tEnd = w.t0 + tier.windowHours * model.HOUR;

    // The collector itself. Every device forwards here unless a fault says
    // otherwise, and it is deliberately not a device in the inventory: the
    // collector is where the student is standing. It sits on the management
    // network at the top of the /16: sites fill 10.<org>.0.0 to .191.255 and
    // every generated neighbour or client address stays inside its device's
    // own /24, so nothing in a world can ever share this address.
    w.collectorIp = model.parseIp4('10.' + org.octet + '.250.10');

    var plan = planRoles(tier, nDevices, nSites, rng);

    // Relays first, so a device that forwards through one can name it.
    var relaysBySite = {};
    var perRole = {}, perSiteRole = {}, devices = [];

    function nextOrdinal(roleKey, siteIdx, siteScoped) {
      if (siteScoped) {
        var k = roleKey + ':' + siteIdx;
        perSiteRole[k] = (perSiteRole[k] || 0) + 1;
        return perSiteRole[k];
      }
      perRole[roleKey] = (perRole[roleKey] || 0) + 1;
      return perRole[roleKey];
    }

    for (i = 0; i < plan.length; i++) {
      var p = plan[i];
      var role = model.ROLE_BY_KEY[p.role];
      var site = sites[p.site];
      var ord = nextOrdinal(role.key, site.idx, role.siteScoped);
      var host = names.deviceName(role.prefix, site.tag, ord, role.siteScoped, role.pad);
      var vendor = vendorFor(role.key, rng);
      var osPool = OS_BY_VENDOR[vendor.key] || ['unknown'];

      // Address: one /24 per 240 devices inside the site's block.
      var block = Math.floor(i / 240);
      var ip = (site.netBase + block * 256 + 10 + (i % 240)) >>> 0;

      /*
       * Which devices carry sequence numbers. This is the single most
       * important piece of world shape in the tool, because it decides where
       * UDP loss can be PROVED rather than merely suspected. Campus tier and
       * above turn it on for every role that supports it, exactly as the
       * build prompt requires; below that it is off, so the lower tiers teach
       * the format without the forensics.
       */
      var seq = role.seq && (tier.minSeqRoles || tier.idx >= 2);

      // Transport. UDP is the default because it is the default in the real
      // world, and it is the only one that loses anything.
      var tKey = 'udp514';
      if (role.key === 'relay') tKey = 'tcp514';
      else if (rng.chance(0.14)) tKey = 'tcp514';
      else if (rng.chance(0.04)) tKey = 'tls6514';

      /*
       * Lifecycle. A small share of every estate is legitimately quiet, and
       * that is what stops `silence` from being an auto-solve: the verb has to
       * return more than one row so the student still has to discriminate.
       * Drawn here rather than by the fault pass, because a decommissioned box
       * is a property of the estate and not of the incident.
       */
      var status = 'in service';
      if (tier.idx >= 1) {
        var roll = rng();
        if (roll < 0.012) status = 'decommissioned';
        else if (roll < 0.026) status = 'lab';
      }

      devices.push({
        host: host,
        fqdn: host + '.' + org.domain,
        hostId: 0,
        ip: ip,
        addr: model.ip4(ip),
        site: site.name,
        siteIdx: site.idx,
        siteTag: site.tag,
        tz: site.tz,
        tzLabel: site.tzLabel,
        offsetMin: site.offsetMin,
        role: role.key,
        roleLabel: role.label,
        kind: role.kind,
        vendor: vendor.label,
        vendorKey: vendor.key,
        os: osPool[rng.int(0, osPool.length - 1)],
        // Single tier forces BSD syslog: it is what a student will meet on
        // campus gear, and the toolbar toggle re-renders the same events as
        // RFC 5424 so both shapes are seen side by side rather than in
        // sequence. Above Single, every device emits its role's native format.
        fmt: (tier.key === 'single') ? model.FMT.rfc3164 : role.fmt,
        nativeFmt: role.fmt,
        seq: seq,
        transport: tKey,
        transportLabel: model.TRANSPORTS.filter(function (x) { return x.key === tKey; })[0].label,
        relay: role.key === 'relay',
        forwardTo: 0,
        forwardVia: '',
        ntp: 'in sync',
        clockSynced: true,
        installedDay: rng.int(30, 2400),
        status: status,
        reachable: true,
        rate: role.rate
      });

      if (role.key === 'relay' && !relaysBySite[site.idx]) {
        relaysBySite[site.idx] = devices[devices.length - 1];
      }
    }

    /*
     * GUARANTEE ONE BENIGN QUIET DEVICE, at every tier above Single.
     *
     * Solvability invariant 7 says silence must never be a giveaway: where a
     * fault is discoverable by noticing a device has stopped talking, the
     * world also has to contain at least one device that is legitimately
     * quiet, so `silence` returns more than one row and the student still has
     * to discriminate.
     *
     * The random draw above cannot be relied on for that. At Small tier the
     * odds are twelve devices at roughly one in forty, so most seeds produce
     * none at all and `silence` would point straight at the answer. So one is
     * placed deliberately, from the fill roles rather than from the
     * guaranteed infrastructure, because a decommissioned core switch would be
     * a different puzzle.
     *
     * The draw is unconditional even when the random pass already produced a
     * quiet device, so this pass consumes a fixed number of draws either way.
     */
    if (tier.idx >= 1) {
      var eligible = [];
      for (i = 0; i < devices.length; i++) {
        var ed = devices[i];
        if (ed.role === 'access' || ed.role === 'ap' || ed.role === 'web'
          || ed.role === 'db' || ed.role === 'esx') eligible.push(ed);
      }
      var pickIdx = rng.int(0, Math.max(0, eligible.length - 1));
      if (eligible.length) eligible[pickIdx].status = 'decommissioned';
    }

    /*
     * Forwarding. A device at a site with a relay forwards to the relay; the
     * relay forwards to the collector. That two-hop shape is what makes the
     * relay-rewrite trap possible at Campus tier and above, and it is why the
     * relay is not decoration.
     */
    for (i = 0; i < devices.length; i++) {
      var d = devices[i];
      var r = relaysBySite[d.siteIdx];
      if (r && r !== d) { d.forwardTo = r.ip; d.forwardVia = r.host; }
      else { d.forwardTo = w.collectorIp; d.forwardVia = 'collector'; }
    }

    /*
     * Intern once, here, so every later pass can emit by id and skip the hash
     * lookup. At 700k events that is the difference between interning being
     * free and interning being the profile.
     */
    for (i = 0; i < devices.length; i++) devices[i].hostId = w.dict.host.intern(devices[i].host);

    w.devices = devices;
    w.inventory = devices;      // the same records; `inventory` is what silence reads

    // hostId -> record, for the role and site query fields and for the pane.
    var attr = Object.create(null);
    for (i = 0; i < devices.length; i++) attr[devices[i].hostId] = devices[i];
    w.hostAttr = attr;

    var byRole = {};
    for (i = 0; i < devices.length; i++) {
      (byRole[devices[i].role] = byRole[devices[i].role] || []).push(devices[i]);
    }
    w.byRole = byRole;

    // People, for the auth chatter and for the on-call roster later.
    var usedLogins = Object.create(null), users = [];
    var nUsers = Math.max(6, Math.min(60, Math.round(devices.length / 3)));
    for (i = 0; i < nUsers; i++) {
      var pn = names.personName(nameRng, usedLogins);
      users.push({ login: pn.login, display: pn.display, svc: false, id: 0 });
    }
    for (i = 0; i < names.POOLS.svc.length; i++) {
      users.push({ login: names.svcName(names.POOLS.svc[i]), display: 'Service Account', svc: true, id: 0 });
    }
    for (i = 0; i < users.length; i++) users[i].id = w.dict.user.intern(users[i].login);
    w.users = users;
    w.humanUsers = users.filter(function (u) { return !u.svc; });
    w.svcUsers = users.filter(function (u) { return u.svc; });

    return w;
  }

  NS.inventory = {
    build: build,
    FILL_MIX: FILL_MIX,
    GUARANTEED: GUARANTEED
  };
})(window.Firehose = window.Firehose || {});
