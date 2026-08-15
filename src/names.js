/*
 * Firehose name pools and the seeded pickers over them.
 *
 *   pick(poolKey, rng, avoid) ... one name from a pool, skipping `avoid`
 *   siteName(rng, avoid) ........ a campus or office site name
 *   deviceName(role, site, n) ... role + site + ordinal, the scaling scheme
 *   personName(rng, used) ....... {login, display}
 *   svcName(base) ............... a service-account login
 *   POOLS ....................... the raw arrays, for callers that iterate
 *
 * DEVICE NAMES ARE COMPOSED, NOT DRAWN. Firehose tier mints up to 5000 unique
 * hostnames, so a fixed pool cannot work: a name is a role prefix, a site tag,
 * and an ordinal. That is also how real estates name things, which is the
 * point. Only sites, orgs, departments and people come from pools.
 *
 * The picker walks from a seeded start rather than retrying on collision, so
 * its draw count does not depend on its own luck. See the pass discipline in
 * CLAUDE.md section 2: a reject loop breaks it in the least visible way
 * possible.
 */
(function (NS) {
  'use strict';

  var POOLS = {
    // Fictional organizations, matched to the sibling tools' register.
    org: [
      'Northwind Trading', 'Contoso', 'Fabrikam', 'Adventure Works',
      'Globex', 'Initech', 'Umbrella Industries', 'Vandelay Industries',
      'Stark Industries', 'Wayne Enterprises', 'Acme Corporation',
      'Cyberdyne Systems', 'Massive Dynamic', 'Aperture Science',
      'Soylent Corp', 'Wonka Industries', 'Tyrell Corporation',
      'Blue Sun Corporation'
    ],

    // Site names. A site is a building or a campus, and it carries a timezone,
    // which is what makes the timezone trap generatable at Enterprise tier.
    site: [
      'Athens', 'Dublin', 'Lancaster', 'Zanesville', 'Chillicothe',
      'Ironton', 'Pickerington', 'Newark', 'Portsmouth', 'Marietta',
      'Springfield', 'Findlay', 'Ashland', 'Wooster', 'Tiffin',
      'Sandusky', 'Defiance', 'Bowling Green'
    ],

    // Short tags for the composed hostnames. Index-aligned with `site`.
    siteTag: [
      'ath', 'dub', 'lan', 'zan', 'chi',
      'irn', 'pik', 'nwk', 'por', 'mar',
      'spr', 'fin', 'ash', 'woo', 'tif',
      'san', 'def', 'bwg'
    ],

    dept: [
      'Engineering', 'Finance', 'Sales and Marketing', 'Operations',
      'Human Resources', 'Legal', 'Information Technology',
      'Research and Development', 'Customer Support', 'Facilities',
      'Procurement', 'Quality Assurance', 'Registrar', 'Library',
      'Student Services', 'Athletics', 'Housing', 'Dining'
    ],

    deptCode: [
      'ENG', 'FIN', 'SLS', 'OPS',
      'HR', 'LEG', 'IT', 'RND',
      'SUP', 'FAC', 'PRO', 'QA', 'REG', 'LIB',
      'STU', 'ATH', 'HOU', 'DIN'
    ],

    first: [
      'Avery', 'Blake', 'Casey', 'Devon', 'Emerson', 'Finley', 'Gray',
      'Harper', 'Indigo', 'Jordan', 'Kendall', 'Logan', 'Morgan', 'Noel',
      'Oakley', 'Parker', 'Quinn', 'Reese', 'Sawyer', 'Tatum', 'Urban',
      'Vale', 'Wren', 'Yael', 'Zion', 'Marlowe', 'Rowan', 'Ellis'
    ],

    last: [
      'Alvarez', 'Bennett', 'Chandra', 'Dawson', 'Eriksen', 'Fowler',
      'Gagnon', 'Hollins', 'Iverson', 'Jansen', 'Kowalski', 'Lindqvist',
      'Mbeki', 'Nakamura', 'Okafor', 'Petrov', 'Quintero', 'Rasmussen',
      'Sorensen', 'Tremblay', 'Ueda', 'Vasquez', 'Whitfield', 'Xiong',
      'Yamada', 'Zeleny', 'Ashford', 'Brennan'
    ],

    // Service accounts. Firehose uses these for the auth chatter that a
    // security fault and the expired-password herring both build on.
    svc: [
      'backup', 'monitor', 'deploy', 'scanner', 'sync', 'report',
      'ansible', 'nagios', 'zabbix', 'collectd'
    ],

    // App-name / tag pools, per OS family. These become the `app` field in
    // RFC 5424 and the TAG in RFC 3164.
    linuxApp: [
      'sshd', 'cron', 'systemd', 'kernel', 'sudo', 'su', 'rsyslogd',
      'systemd-logind', 'dbus-daemon', 'polkitd', 'auditd'
    ],
    serverApp: [
      'nginx', 'httpd', 'postfix', 'dovecot', 'named', 'dhcpd', 'chronyd',
      'ntpd', 'haproxy', 'postgres', 'mysqld', 'redis'
    ],
    bsdApp: [
      'sshd', 'cron', 'pf', 'kernel', 'ntpd', 'syslogd', 'devd'
    ],

    // Cisco mnemonics. FACILITY-SEVERITY-MNEMONIC, and the severity digit in
    // the middle is the device's own idea of how bad it is, which is not
    // always the syslog severity the PRI carries. That mismatch is real and is
    // one of the traps.
    ciscoMnemonic: [
      '%LINK-3-UPDOWN', '%LINEPROTO-5-UPDOWN', '%SYS-5-CONFIG_I',
      '%SYS-6-LOGGINGHOST_STARTSTOP', '%BGP-5-ADJCHANGE',
      '%SPANTREE-6-PORTBLK', '%SPANTREE-2-ROOTGUARD_BLOCK',
      '%ENVMON-3-FAN_FAILED', '%PLATFORM_THERMAL-1-OVERTEMP',
      '%DHCPD-4-PING_CONFLICT', '%SEC-6-IPACCESSLOGP',
      '%OSPF-5-ADJCHG', '%PORT_SECURITY-2-PSECURE_VIOLATION',
      '%CDP-4-DUPLEX_MISMATCH'
    ],

    // Interface names, for the message parameters. Composed with an ordinal.
    ifPrefix: [
      'GigabitEthernet0/', 'GigabitEthernet1/0/', 'TenGigabitEthernet1/1/',
      'FastEthernet0/'
    ],

    // External domains for proxy and DNS chatter.
    extDomain: [
      'example.com', 'example.net', 'example.org', 'cdn.example.net',
      'updates.example.com', 'mail.example.org', 'api.example.com',
      'metrics.example.net', 'pkg.example.org', 'time.example.net'
    ]
  };

  /*
   * Pick from a pool, walking forward from a seeded start and skipping
   * anything in `avoid`. When the whole pool is used, suffix an ordinal
   * rather than giving up or looping forever.
   *
   * The walk is what keeps the draw count fixed at exactly one regardless of
   * how many names are already taken. Retrying until a free name comes up
   * would make consumption depend on its own luck.
   */
  function pick(poolKey, rng, avoid) {
    var pool = POOLS[poolKey];
    if (!pool || !pool.length) return '';
    var taken = Object.create(null), i;
    for (i = 0; i < (avoid || []).length; i++) taken[avoid[i]] = true;

    var start = rng.int(0, pool.length - 1);
    for (i = 0; i < pool.length; i++) {
      var cand = pool[(start + i) % pool.length];
      if (!taken[cand]) return cand;
    }
    // Exhausted. Deterministic overflow, still unique against `avoid`.
    var n = 2;
    while (taken[pool[start] + ' ' + n]) n++;
    return pool[start] + ' ' + n;
  }

  // Index of a site name, so the caller can find its matching short tag.
  function siteTagFor(siteName) {
    var i = POOLS.site.indexOf(siteName);
    return i >= 0 ? POOLS.siteTag[i] : 'gen';
  }

  function deptCodeFor(deptName) {
    var i = POOLS.dept.indexOf(deptName);
    return i >= 0 ? POOLS.deptCode[i] : 'GEN';
  }

  /*
   * The hostname scheme. A name is role prefix, site tag where the role is
   * site-scoped, and a zero-padded ordinal:
   *
   *   sw-core-ath-01     rtr-edge-dub-01    fw-perim-ath-01
   *   web03              db01               dc01
   *   relay-ath-01       ap-ath-0142
   *
   * Server roles are deliberately NOT site-tagged, because that is how real
   * estates name them and because a bare `web03` next to a `sw-core-ath-01`
   * is itself a small lesson in naming conventions.
   */
  function deviceName(rolePrefix, siteTag, ordinal, siteScoped, pad) {
    var n = String(ordinal);
    var width = pad || 2;
    while (n.length < width) n = '0' + n;
    if (siteScoped && siteTag) return rolePrefix + '-' + siteTag + '-' + n;
    return rolePrefix + n;
  }

  /*
   * A person. Login is firstinitial.lastname, which is the form most campus
   * directories use and the form the auth lines will carry. `used` is mutated,
   * so callers keep one map for the whole run.
   */
  function personName(rng, used) {
    var f = rng.pick(POOLS.first);
    var l = rng.pick(POOLS.last);
    var base = (f.charAt(0) + '.' + l).toLowerCase();
    var login = base, n = 2;
    while (used[login]) { login = base + n; n++; }
    used[login] = true;
    return { login: login, display: f + ' ' + l };
  }

  function svcName(base) { return 'svc-' + base; }

  // An interface name with an ordinal, for the message parameters.
  function ifName(prefix, n) { return prefix + n; }

  NS.names = {
    POOLS: POOLS,
    pick: pick,
    siteTagFor: siteTagFor,
    deptCodeFor: deptCodeFor,
    deviceName: deviceName,
    personName: personName,
    svcName: svcName,
    ifName: ifName
  };
})(window.Firehose = window.Firehose || {});
