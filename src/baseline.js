/*
 * Firehose baseline: an ordinary working day at an ordinary estate.
 *
 *   build(w, cfg, rng) -> void
 *
 * THIS PASS NEVER ASKS WHETHER A FAULT EXISTS. It cannot: faults do not exist
 * yet when it runs. Everything here is what a campus network's logs look like
 * between 08:00 and 16:00 with nothing wrong.
 *
 * The baseline is doing two jobs and the second is easy to forget:
 *
 *  1. It is the haystack. At Firehose tier it is 400,000 to 700,000 lines,
 *     which is enough that scrolling is meaningless and querying is mandatory.
 *     That is the whole exercise.
 *
 *  2. It is the reason a fault is hard to see. A fault is only findable
 *     against traffic that looks like it, so a device that flaps a link twice
 *     an hour in the ordinary course of business is not noise to be tuned out,
 *     it is the thing that makes the third flap worth noticing.
 *
 * The clean-baseline invariant says a world built with the fault and herring
 * passes disabled presents NO fault. It does not say the baseline is quiet:
 * ordinary Tuesday absolutely produces errors, and teaching students why is
 * most of the point.
 *
 * EVERY INTERN IS HOISTED OUT OF THE EMIT LOOP. At half a million events the
 * difference between interning per row and interning per template is the
 * difference between generation being instant and generation being the thing
 * you wait for.
 */
(function (NS) {
  'use strict';

  var model = NS.model, names = NS.names;
  var T = model.TEMPLATES;

  // Which app name a template's line carries. Cisco mnemonics carry none,
  // because the mnemonic is the tag.
  var APP_FOR = {
    sshAccept: 'sshd', sshFail: 'sshd', sshInvalid: 'sshd',
    sessionOpen: 'sshd', sessionClose: 'sshd', sudoRun: 'sudo',
    cronRun: 'CRON', systemdStart: 'systemd', systemdStop: 'systemd',
    nginxOk: 'nginx', nginxSlow: 'nginx', nginx502: 'nginx',
    mailDeliver: 'postfix', mailDefer: 'postfix',
    dnsQuery: 'named', dnsFail: 'named',
    dhcpAck: 'dhcpd', dhcpNoLease: 'dhcpd',
    ntpSync: 'chronyd', ntpNoSource: 'chronyd',
    diskUsage: 'systemd', diskFull: 'systemd',
    oomKill: 'kernel', raidDegrade: 'kernel', certExpired: 'nginx',
    backupStart: 'bacula', backupDone: 'bacula',
    rsyslogStart: 'rsyslogd', lastRepeated: 'rsyslogd', rateLimited: 'rsyslogd',
    loggerNote: 'logger'
  };

  /*
   * The chatter mix per role. Weights are what the estate actually sounds
   * like: a firewall is almost entirely ACL logging, a DNS server is almost
   * entirely queries, and a switch is mostly spanning tree and access lists
   * with the occasional interface event.
   */
  var MIX = {
    core:   [['stpChange', 8], ['protoDown', 2], ['protoUp', 2], ['configI', 3], ['ospfAdj', 4], ['aclDeny', 10], ['loggingHost', 1], ['cdpDuplex', 1], ['portSec', 1], ['stpBlock', 3]],
    dist:   [['stpChange', 7], ['protoDown', 2], ['protoUp', 2], ['configI', 2], ['ospfAdj', 4], ['aclDeny', 8], ['stpBlock', 3], ['cdpDuplex', 1]],
    access: [['stpChange', 5], ['protoDown', 3], ['protoUp', 3], ['configI', 1], ['aclDeny', 4], ['portSec', 2], ['stpBlock', 2], ['cdpDuplex', 1]],
    edge:   [['bgpAdj', 3], ['ospfAdj', 4], ['aclDeny', 20], ['configI', 2], ['protoDown', 1], ['protoUp', 1], ['loggingHost', 1]],
    fw:     [['aclDeny', 40], ['configI', 1], ['sshAccept', 1], ['sshFail', 2]],
    ap:     [['apAssoc', 10], ['apRoam', 6], ['configI', 1]],
    esx:    [['systemdStart', 2], ['systemdStop', 2], ['cronRun', 3], ['sshAccept', 1], ['diskUsage', 1], ['sessionOpen', 1], ['sessionClose', 1]],
    web:    [['nginxOk', 25], ['nginxSlow', 1], ['cronRun', 4], ['sshAccept', 2], ['sshFail', 2], ['sessionOpen', 2], ['sessionClose', 2], ['sudoRun', 1], ['systemdStart', 1]],
    db:     [['cronRun', 6], ['sshAccept', 2], ['sshFail', 1], ['sessionOpen', 2], ['sessionClose', 2], ['sudoRun', 1], ['diskUsage', 1], ['systemdStart', 1], ['systemdStop', 1]],
    mail:   [['mailDeliver', 20], ['mailDefer', 2], ['cronRun', 3], ['sshAccept', 1], ['sessionOpen', 1], ['sessionClose', 1]],
    lb:     [['nginxOk', 15], ['nginx502', 1], ['cronRun', 3], ['sshAccept', 1], ['sessionOpen', 1], ['sessionClose', 1]],
    dns:    [['dnsQuery', 30], ['dnsFail', 2], ['cronRun', 2], ['sshAccept', 1], ['sessionOpen', 1]],
    dhcp:   [['dhcpAck', 20], ['cronRun', 2], ['sshAccept', 1], ['sessionOpen', 1]],
    ntp:    [['ntpSync', 6], ['cronRun', 2], ['sshAccept', 1]],
    relay:  [['rsyslogStart', 1], ['lastRepeated', 2], ['cronRun', 2], ['sshAccept', 1], ['sessionOpen', 1]],
    backup: [['backupStart', 1], ['backupDone', 1], ['cronRun', 5], ['sshAccept', 1], ['sessionOpen', 1], ['sessionClose', 1]]
  };

  function build(w, cfg, rng) {
    var tier = cfg.tier, d = w.dict, devices = w.devices;
    if (!devices || !devices.length) return;

    // ---- hoisted interns -------------------------------------------------
    // One pass over the template table, before any event is emitted. Every
    // emit below passes ids, so the hot loop never touches a hash map.
    var tplId = {}, appId = {}, tplPri = {}, k;
    for (k in T) {
      if (!Object.prototype.hasOwnProperty.call(T, k)) continue;
      tplId[k] = d.msg.intern(T[k].text);
      appId[k] = d.app.intern(APP_FOR[k] || '');
      tplPri[k] = model.pri(T[k].fac, T[k].sev);
    }
    var userIds = w.users.map(function (u) { return u.id; });
    var nDomains = names.POOLS.extDomain.length;

    // ---- budget ----------------------------------------------------------
    /*
     * One total, shared out by role weight, so tuning eventsPerDeviceHour
     * moves the whole estate coherently instead of one role at a time. The
     * tier table's figure is the DESIGN figure; what actually lands is
     * measured by testing/t_scale.js and recorded beside it.
     */
    var hours = tier.windowHours;
    var total = Math.round(devices.length * hours * tier.eventsPerDeviceHour);
    var rateSum = 0, i;
    for (i = 0; i < devices.length; i++) rateSum += devices[i].rate;

    /*
     * No diurnal shaping, deliberately. The window runs 08:00 to 16:00 and the
     * org's business day is drawn as 07-to-09 through 17-to-19, so the whole
     * window sits inside working hours and a business-hours bulge would have
     * nothing to shape. A window that leaves working hours needs one, and the
     * place for it is a time warp applied to the scaled schedule below rather
     * than a per-gap multiplier, which would reintroduce the drift the scaling
     * exists to remove.
     */
    var span = w.tEnd - w.t0;

    for (i = 0; i < devices.length; i++) {
      var dev = devices[i];

      /*
       * A decommissioned device sends nothing at all, and a lab machine sends
       * almost nothing. Both are legitimately quiet, which is what keeps
       * `silence` from being an auto-solve: the verb returns several rows and
       * the student still has to work out which quiet device is the one that
       * matters.
       */
      if (dev.status === 'decommissioned') continue;
      var quietFactor = (dev.status === 'lab') ? 0.06 : 1;

      var count = Math.max(1, Math.round(total * (dev.rate / rateSum) * quietFactor));
      var mix = buildMix(dev.role);
      if (!mix.length) continue;

      // Sequence numbers start somewhere plausible rather than at 1: a switch
      // that has been up for weeks is not on its first message.
      var seqCounter = dev.seq ? rng.int(1000, 400000) : -1;

      // The mean inter-message gap this device is aiming for. The scaling
      // below makes the aim exact; this sets the shape.
      var mean = span / count;

      /*
       * SCHEDULE FIRST, THEN SCALE TO FILL THE WINDOW.
       *
       * The naive version accumulates rng.gap into a running clock and emits
       * until it passes tEnd. It is wrong, and wrong in a way that quietly
       * breaks the most important verb in the tool: the accumulated gaps are a
       * random walk, so a device runs out of its event budget somewhere either
       * side of the window's end, and on average WELL BEFORE it. Measured on a
       * Campus world, every one of 92 devices had gone quiet by 13:20 against
       * a 16:00 window, so `silence 30m` returned the entire estate and a dead
       * device was indistinguishable from a healthy one.
       *
       * Drawing the whole schedule and then scaling it onto the window fixes
       * that exactly: the gap distribution's shape is preserved, the draw
       * count stays fixed at one per event, and every device is heard from
       * right up to the end unless something in a later pass silences it.
       * Silence then means what it says.
       */
      var offsets = new Float64Array(count), acc = 0;
      for (var g = 0; g < count; g++) {
        offsets[g] = acc;
        acc += rng.gap(mean);
      }
      var scale = acc > 0 ? (span / acc) : 0;

      for (var e = 0; e < count; e++) {
        var t = w.t0 + offsets[e] * scale;
        if (t >= w.tEnd) break;

        var pickKey = rng.weighted(mix).k;
        var args = fillArgs(pickKey, dev, rng, userIds, nDomains, w);

        model.emit(w, {
          t: Math.round(t),
          hostId: dev.hostId,
          appId: appId[pickKey],
          msgId: tplId[pickKey],
          pri: tplPri[pickKey],
          arg0: args.a0, arg1: args.a1,
          src: dev.ip,
          seq: dev.seq ? seqCounter : -1,
          fmt: dev.fmt,
          flags: dev.fmt === model.FMT.rfc5424 ? model.FLAG.sd : 0,
          owner: 0
        });
        if (dev.seq) seqCounter++;
      }
    }
  }

  // Cache the weighted mixes, since every device of a role shares one.
  var mixCache = Object.create(null);
  function buildMix(roleKey) {
    if (mixCache[roleKey]) return mixCache[roleKey];
    var src = MIX[roleKey] || MIX.web;
    var out = src.map(function (p) { return { k: p[0], w: p[1] }; });
    mixCache[roleKey] = out;
    return out;
  }

  /*
   * The two integer parameters for a template. Everything a message says about
   * the world is encoded here, and it is all numbers, which is the
   * architectural half of the no-offensive-content rule: there is no field a
   * command line could occupy.
   */
  function fillArgs(key, dev, rng, userIds, nDomains, w) {
    var a0 = 0, a1 = 0;
    switch (key) {
      case 'linkDown': case 'linkUp': case 'protoDown': case 'protoUp':
      case 'cdpDuplex': case 'portSec':
        a0 = model.ifaceArg(rng.int(0, 1), rng.int(1, 48));
        break;
      case 'stpBlock':
        a0 = model.ifaceArg(rng.int(0, 1), rng.int(1, 48));
        a1 = rng.int(1, 4) * 10;
        break;
      case 'stpChange':
        a0 = rng.int(1, 4) * 10;
        break;
      case 'configI':
        a0 = rng.int(0, 4);
        break;
      case 'loggingHost':
        a0 = dev.forwardTo;
        break;
      case 'bgpAdj': case 'bgpDown':
        a0 = (dev.ip & 0xFFFFFF00) + rng.int(1, 6);
        break;
      case 'ospfAdj':
        a0 = (dev.ip & 0xFFFFFF00) + rng.int(1, 40);
        a1 = rng.int(1, 4) * 10;
        break;
      case 'aclDeny':
        a0 = clientIp(dev, rng);
        a1 = rng.pick([22, 23, 80, 443, 445, 3389, 8080, 1433]);
        break;
      case 'dupIp':
        a0 = clientIp(dev, rng);
        break;
      case 'apAssoc':
        a0 = rng.int(1, 400); a1 = rng.pick([1, 6, 11, 36, 44, 149, 157]);
        break;
      case 'apRoam':
        a0 = rng.int(1, 400);
        break;
      case 'sshAccept': case 'sshFail': case 'sessionOpen': case 'sessionClose':
      case 'sudoRun':
        a0 = userIds[rng.int(0, userIds.length - 1)];
        a1 = clientIp(dev, rng);
        break;
      case 'sshInvalid':
        a1 = clientIp(dev, rng);
        break;
      case 'cronRun': case 'systemdStart': case 'systemdStop':
      case 'backupStart':
        a0 = rng.int(1, 40);
        break;
      case 'backupDone':
        a0 = rng.int(1, 40); a1 = rng.int(200, 90000);
        break;
      case 'nginxOk':
        a0 = Math.round(rng.bell(4, 320)); a1 = clientIp(dev, rng);
        break;
      case 'nginxSlow':
        a0 = rng.int(30000, 60000);
        break;
      case 'nginx502':
        a1 = clientIp(dev, rng);
        break;
      case 'mailDeliver': case 'mailDefer':
        a0 = rng.int(0, nDomains - 1);
        break;
      case 'dnsQuery': case 'dnsFail':
        a0 = rng.int(0, nDomains - 1); a1 = clientIp(dev, rng);
        break;
      case 'dhcpAck':
        a0 = clientIp(dev, rng);
        break;
      case 'ntpSync':
        a0 = rng.int(-9, 9); a1 = (dev.ip & 0xFFFF0000) + 266;
        break;
      case 'ntpNoSource':
        a0 = rng.int(20, 900); a1 = (dev.ip & 0xFFFF0000) + 266;
        break;
      case 'diskUsage':
        a0 = rng.int(41, 78);
        break;
      case 'oomKill': case 'raidDegrade':
        a0 = rng.int(1, 9);
        break;
      case 'lastRepeated': case 'rateLimited':
        a0 = rng.int(2, 60);
        break;
      default:
        break;
    }
    return { a0: a0, a1: a1 };
  }

  // A plausible client address on the device's own subnet. Kept as one helper
  // so every template that names a client draws the same way.
  function clientIp(dev, rng) {
    return ((dev.ip & 0xFFFFFF00) + rng.int(20, 250)) >>> 0;
  }

  NS.baseline = {
    build: build,
    MIX: MIX,
    APP_FOR: APP_FOR
  };
})(window.Firehose = window.Firehose || {});
