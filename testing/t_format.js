// F1 / F2 / F3 / F4: the wire formats, the PRI tables, and the column store.
//
// The formatters are the most testable surface in the project and this suite
// needs no world, no index and no page: it emits rows straight into a bare
// column store and reads the bytes back.
//
// Run: /c/Python314/python jsrun.py t_format.js
var NS = window.Firehose, M = NS.model, N = NS.names;
var out = { fails: [], notes: [], samples: {} };
function ok(n, c, x) { if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }

// --- PRI: the identity that the whole domain rests on ----------------------
// PRI = facility * 8 + severity, for all 24 x 8 = 192 valid combinations, and
// it must survive a trip through a rendered line and back.
var w = M.newWorld(512);
var priFails = 0, roundFails = 0;
for (var f = 0; f < 24; f++) {
  for (var s = 0; s < 8; s++) {
    var fk = M.FACILITIES[f].key, sk = M.SEVERITIES[s].key;
    var p = M.pri(fk, sk);
    if (p !== f * 8 + s) priFails++;
    if (M.facilityOf(p).num !== f || M.severityOf(p).num !== s) priFails++;

    var i = M.emit(w, { t: 0, host: 'h', app: 'a', msg: 'x', pri: p, fmt: M.FMT.rfc3164 });
    var parsed = M.parsePri(M.fmtLine(w, i, {}));
    if (!parsed || parsed.facility.num !== f || parsed.severity.num !== s) roundFails++;
  }
}
eq('PRI = facility * 8 + severity for all 192 combinations', priFails, 0);
eq('every PRI round-trips through a rendered 3164 line', roundFails, 0);
eq('the 192 rows all landed in the store', w.n, 192);

// PRI 165 is the RFC 5424 example in every reference: local4.notice.
eq('PRI 165 decodes to local4', M.facilityOf(165).key, 'local4');
eq('PRI 165 decodes to notice', M.severityOf(165).key, 'notice');
eq('PRI 34 decodes to auth', M.facilityOf(34).key, 'auth');
eq('PRI 34 decodes to crit', M.severityOf(34).key, 'crit');

// --- severity urgency is the inversion the query language compares on ------
eq('emerg is severity 0', M.SEVERITIES[0].key, 'emerg');
eq('debug is severity 7', M.SEVERITIES[7].key, 'debug');
eq('emerg has the highest urgency', M.SEVERITIES[0].urgency, 7);
eq('debug has the lowest urgency', M.SEVERITIES[7].urgency, 0);
var worseThanErr = M.SEVERITIES.filter(function (x) { return x.urgency >= M.sevByKey('err').urgency; })
  .map(function (x) { return x.key; });
eq('err and worse is exactly emerg, alert, crit, err',
  worseThanErr.join(','), 'emerg,alert,crit,err');
eq('the alias warn resolves to warning', M.sevByKey('warn').key, 'warning');
eq('the alias error resolves to err', M.sevByKey('error').key, 'err');
ok('an unknown severity resolves to null', M.sevByKey('spicy') === null);

// --- RFC 3164: what is MISSING is the lesson -------------------------------
var w2 = M.newWorld(64);
var tOct11 = Date.UTC(2026, 9, 11, 22, 14, 15, 123);
var tOct1 = Date.UTC(2026, 9, 1, 4, 5, 6, 0);

var rowA = M.emit(w2, {
  t: tOct11, host: 'sw-core-01', app: '', pri: M.pri('auth', 'crit'),
  msg: M.TEMPLATES.linkDown.text, arg0: M.ifaceArg(0, 1), fmt: M.FMT.rfc3164
});
var lineA = M.fmtLine(w2, rowA, {});
out.samples.rfc3164 = lineA;
eq('RFC 3164 renders the build prompt example byte for byte',
  lineA,
  '<34>Oct 11 22:14:15 sw-core-01 %LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to down');

var rowB = M.emit(w2, {
  t: tOct1, host: 'sw-core-01', app: 'sshd', pri: M.pri('authpriv', 'info'),
  msg: M.TEMPLATES.rsyslogStart.text, fmt: M.FMT.rfc3164
});
var lineB = M.fmtLine(w2, rowB, {});
out.samples.rfc3164_pad = lineB;
ok('RFC 3164 space-pads a single-digit day of month',
  lineB.indexOf('>Oct  1 ') > 0, lineB);
ok('RFC 3164 carries no year', !/\b20\d\d\b/.test(lineB), lineB);
ok('RFC 3164 carries no timezone offset', !/[+-]\d\d:\d\d/.test(lineB), lineB);
ok('RFC 3164 carries no sub-second precision', !/\d\d:\d\d:\d\d\.\d/.test(lineB), lineB);
ok('RFC 3164 puts the tag before the message', lineB.indexOf(' sshd: ') > 0, lineB);
ok('RFC 3164 omits the tag when the message is a Cisco mnemonic',
  lineA.indexOf('sw-core-01 %LINK') > 0, lineA);

// The same instant one timezone west is indistinguishable from a clock an
// hour slow, because 3164 carries no offset. That is the timezone trap, and
// it has to be true of the bytes rather than merely described in the docs.
var eastern = M.fmtLine(w2, rowA, { offsetMin: -240 });
var central = M.fmtLine(w2, rowA, { offsetMin: -300 });
ok('the same 3164 event at two offsets differs only in the hour',
  eastern !== central
  && eastern.replace('18:14:15', 'HH') === central.replace('17:14:15', 'HH'),
  eastern + ' :: ' + central);

// --- RFC 5424: everything is present and self-describing --------------------
var rowC = M.emit(w2, {
  t: Date.UTC(2026, 7, 15, 18, 2, 11, 3), host: 'web03', app: 'nginx',
  pri: M.pri('local4', 'notice'), msg: M.TEMPLATES.nginxSlow.text, arg0: 30000,
  src: M.parseIp4('10.14.3.21'), fmt: M.FMT.rfc5424, flags: M.FLAG.sd
});
var lineC = M.fmtLine(w2, rowC, { offsetMin: -240, fqdn: 'web03.ohio.edu' });
out.samples.rfc5424 = lineC;
ok('RFC 5424 opens with PRI then the version digit 1',
  lineC.indexOf('<165>1 ') === 0, lineC);
ok('RFC 5424 carries an RFC 3339 timestamp with an explicit offset',
  lineC.indexOf(' 2026-08-15T14:02:11.003-04:00 ') > 0, lineC);
ok('RFC 5424 uses the FQDN when one is supplied',
  lineC.indexOf(' web03.ohio.edu nginx ') > 0, lineC);
ok('RFC 5424 carries structured data when the flag is set',
  lineC.indexOf('[origin ip="10.14.3.21"]') > 0, lineC);
ok('RFC 5424 uses - as the nil value for msgid',
  / \d+ - \[origin/.test(lineC), lineC);

var rowD = M.emit(w2, {
  t: Date.UTC(2026, 7, 15, 18, 2, 11, 3), host: 'web03', app: 'nginx',
  pri: M.pri('local4', 'notice'), msg: M.TEMPLATES.certExpired.text, fmt: M.FMT.rfc5424
});
var lineD = M.fmtLine(w2, rowD, { offsetMin: 0 });
ok('RFC 5424 uses - as the nil value for absent structured data',
  / - - TLS handshake/.test(lineD), lineD);
ok('RFC 5424 renders a zero offset as Z', lineD.indexOf('.003Z ') > 0, lineD);

// --- Cisco IOS -------------------------------------------------------------
var rowE = M.emit(w2, {
  t: Date.UTC(2026, 7, 15, 18, 2, 11, 123), host: 'sw-core-ath-01', app: '',
  pri: M.pri('local7', 'notice'), msg: M.TEMPLATES.protoDown.text,
  arg0: M.ifaceArg(0, 1), seq: 247, fmt: M.FMT.cisco
});
var lineE = M.fmtLine(w2, rowE, { offsetMin: -240, synced: false });
out.samples.cisco = lineE;
eq('Cisco renders the build prompt example byte for byte',
  lineE,
  '000247: *Aug 15 14:02:11.123: %LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/1, changed state to down');
ok('the Cisco sequence number is six digits, zero padded',
  /^000247: /.test(lineE), lineE);
var lineESynced = M.fmtLine(w2, rowE, { offsetMin: -240, synced: true });
ok('a synced Cisco clock drops the leading asterisk',
  lineESynced.indexOf(': Aug 15 ') > 0 && lineESynced.indexOf('*') < 0, lineESynced);

var rowF = M.emit(w2, {
  t: Date.UTC(2026, 7, 15, 18, 2, 11, 123), host: 'sw-acc-ath-004', app: '',
  pri: M.pri('local7', 'info'), msg: M.TEMPLATES.stpBlock.text,
  arg0: M.ifaceArg(1, 12), arg1: 40, fmt: M.FMT.cisco
});
var lineF = M.fmtLine(w2, rowF, { offsetMin: 0, synced: true });
ok('a device without sequence numbers emits no sequence prefix',
  lineF.indexOf('Aug 15') === 0, lineF);
ok('both message parameters substitute',
  lineF.indexOf('Port GigabitEthernet1/0/12 blocked on VLAN40') > 0, lineF);

// --- message parameter rendering, one case per ARG kind --------------------
var uid = w2.dict.user.intern('a.bennett');
var rowG = M.emit(w2, {
  t: tOct11, host: 'web01', app: 'sshd', pri: M.pri('authpriv', 'info'),
  msg: M.TEMPLATES.sshAccept.text, arg0: uid, arg1: M.parseIp4('10.14.3.21'),
  fmt: M.FMT.rfc3164
});
eq('a user parameter renders from the user dictionary, and an ip renders dotted',
  M.msgText(w2, rowG), 'Accepted publickey for a.bennett from 10.14.3.21 port 22 ssh2');

var rowH = M.emit(w2, {
  t: tOct11, host: 'mx01', app: 'postfix', pri: M.pri('mail', 'info'),
  msg: M.TEMPLATES.mailDeliver.text, arg0: 0, fmt: M.FMT.rfc3164
});
eq('a domain parameter renders from the external domain pool',
  M.msgText(w2, rowH), 'to=<user@' + N.POOLS.extDomain[0] + '>, relay=local, status=sent');

eq('an interface parameter unpacks its prefix index and ordinal',
  M.msgText(w2, rowF).indexOf('GigabitEthernet1/0/12') > 0, true);

var rowI = M.emit(w2, {
  t: tOct11, host: 'h', app: 'a', msg: 'a one-off line with no template spec',
  pri: M.pri('user', 'info'), fmt: M.FMT.rfc3164
});
eq('a message with no template spec renders literally',
  M.msgText(w2, rowI), 'a one-off line with no template spec');

// --- F4: the Single-tier format toggle -------------------------------------
// One stored event, two wire shapes. This is the whole affordance.
var asNative = M.fmtLine(w2, rowA, {});
var as5424 = M.fmtLine(w2, rowA, { offsetMin: -240, fqdn: 'sw-core-01' }, M.FMT.rfc5424);
out.samples.toggled = as5424;
ok('the toggle re-renders the same row as 5424', as5424.indexOf('<34>1 2026-10-11T') === 0, as5424);
ok('the toggled line carries the same message body',
  as5424.indexOf('changed state to down') > 0 && asNative.indexOf('changed state to down') > 0);
ok('the toggle does not mutate the stored native format', w2.fmt[rowA] === M.FMT.rfc3164);

// --- the column store ------------------------------------------------------
var w3 = M.newWorld(4096);
eq('a new world starts empty', w3.n, 0);
ok('the store never allocates under the floor', w3.cap >= 4096);
var big = M.newWorld(2);
for (var k = 0; k < 5000; k++) M.emit(big, { t: k, host: 'h' + (k % 7), app: 'a', msg: 'm', fmt: 0 });
eq('the store grows by doubling and keeps every row', big.n, 5000);
ok('growth preserved the earliest row', big.tStated[0] === 0 && big.host[0] === big.dict.host.idOf('h0'));
ok('growth preserved the latest row', big.tStated[4999] === 4999);
eq('the host dictionary interned exactly seven names plus the sentinel',
  big.dict.host.size(), 8);

// Id 0 is the empty sentinel in every dictionary, so "no value" needs no
// branch anywhere downstream.
eq('dictionary id 0 is the empty sentinel', big.dict.app.get(0), '');
eq('interning an empty string yields the sentinel', big.dict.app.intern(''), 0);
eq('interning null yields the sentinel', big.dict.app.intern(null), 0);
eq('idOf on an absent key is -1', big.dict.app.idOf('nope'), -1);

// tArrive defaults to tStated, so a world whose transport pass has not run
// still sorts and renders correctly.
eq('tArrive defaults to tStated', big.tArrive[123], big.tStated[123]);
var rowJ = M.emit(big, { t: 100, tArrive: 4200, host: 'h', app: 'a', msg: 'm', fmt: 0 });
ok('tArrive is kept separate when supplied',
  big.tStated[rowJ] === 100 && big.tArrive[rowJ] === 4200);

// --- addresses -------------------------------------------------------------
eq('an address round-trips', M.ip4(M.parseIp4('10.14.3.21')), '10.14.3.21');
eq('the broadcast address round-trips', M.ip4(M.parseIp4('255.255.255.255')), '255.255.255.255');
eq('a malformed address is zero', M.parseIp4('10.14.3'), 0);
eq('an out-of-range octet is zero', M.parseIp4('10.14.3.999'), 0);
var c24 = M.parseCidr('10.14.3.0/24');
ok('a /24 is a contiguous range of 256 integers', c24.hi - c24.lo === 255, JSON.stringify(c24));
ok('an address inside the prefix matches', M.cidrMatch(M.parseIp4('10.14.3.21'), c24));
ok('an address outside the prefix does not', !M.cidrMatch(M.parseIp4('10.14.4.21'), c24));
ok('a /32 is a single address', M.parseCidr('10.14.3.21/32').lo === M.parseCidr('10.14.3.21/32').hi);
ok('a /0 spans the whole space', M.parseCidr('0.0.0.0/0').hi === 4294967295);
ok('a malformed CIDR is null', M.parseCidr('10.14.3.0/33') === null);

// --- fingerprint, the pass-discipline tripwire -----------------------------
function twin() {
  var t = M.newWorld(64);
  M.emit(t, { t: 5, host: 'a', app: 'x', msg: 'm', fmt: 0, owner: 0 });
  M.emit(t, { t: 6, host: 'b', app: 'y', msg: 'n', fmt: 0, owner: 3 });
  return t;
}
eq('two identically built worlds fingerprint the same',
  M.fingerprint(twin()), M.fingerprint(twin()));
var t1 = twin(), t2 = twin();
M.emit(t2, { t: 7, host: 'c', app: 'z', msg: 'o', fmt: 0, owner: 3 });
ok('adding an owned row changes the whole-world fingerprint',
  M.fingerprint(t1) !== M.fingerprint(t2));
eq('but leaves the baseline fingerprint untouched',
  M.fingerprint(t1, 0), M.fingerprint(t2, 0));

// --- the tables are complete and self-consistent ---------------------------
eq('there are 24 facilities', M.FACILITIES.length, 24);
eq('there are 8 severities', M.SEVERITIES.length, 8);
eq('facility 16 is local0', M.FACILITIES[16].key, 'local0');
eq('facility 23 is local7', M.FACILITIES[23].key, 'local7');
var facIdxOk = M.FACILITIES.every(function (x, ix) { return x.num === ix; });
ok('facility numbers are their own indices', facIdxOk);
var sevIdxOk = M.SEVERITIES.every(function (x, ix) { return x.num === ix && x.urgency === 7 - ix; });
ok('severity numbers are their own indices and urgency is the inversion', sevIdxOk);
eq('there are five scale tiers', M.TIERS.length, 5);
var tierIdxOk = M.TIERS.every(function (x, ix) { return x.idx === ix; });
ok('tier indices match their positions', tierIdxOk);
var roleFmtOk = M.ROLES.every(function (r) { return r.fmt >= 0 && r.fmt <= 2; });
ok('every role declares a valid native format', roleFmtOk);
var roleFacOk = M.ROLES.every(function (r) {
  return r.facilities.length && r.facilities.every(function (f) { return !!M.facByKey(f); });
});
ok('every role declares facilities that exist', roleFacOk);
ok('only Single tier shows the format toggle',
  M.TIERS.filter(function (t) { return t.formatToggle; }).length === 1
  && M.TIERS[0].formatToggle === true);

// --- no template can carry a command line ----------------------------------
// The constraint is architectural: parameters are integers, so there is no
// field a payload could live in. Assert the shape rather than trusting it.
var argKinds = {};
Object.keys(M.TEMPLATES).forEach(function (k) {
  var t = M.TEMPLATES[k];
  argKinds[t.a0] = true; argKinds[t.a1] = true;
  if (t.a0 && t.text.indexOf('$0') < 0) out.fails.push('template ' + k + ' declares a0 but has no $0');
  if (t.a1 && t.text.indexOf('$1') < 0) out.fails.push('template ' + k + ' declares a1 but has no $1');
  if (!t.a0 && t.text.indexOf('$0') >= 0) out.fails.push('template ' + k + ' uses $0 with no a0 spec');
  if (!t.a1 && t.text.indexOf('$1') >= 0) out.fails.push('template ' + k + ' uses $1 with no a1 spec');
  if (!M.facByKey(t.fac)) out.fails.push('template ' + k + ' names a facility that does not exist: ' + t.fac);
  if (!M.sevByKey(t.sev)) out.fails.push('template ' + k + ' names a severity that does not exist: ' + t.sev);
});
out.notes.push('template count: ' + Object.keys(M.TEMPLATES).length);
out.notes.push('argument kinds in use: ' + Object.keys(argKinds).sort().join(','));

// --- grid rendering --------------------------------------------------------
var cells = M.fmtRow(w2, rowC, { offsetMin: -240 });
eq('the grid has one cell per declared column', cells.length, M.GRID_COLS.length);
eq('the grid decodes the facility', cells[3], 'local4');
eq('the grid decodes the severity', cells[4], 'notice');
eq('the grid shows arrival first and stated second',
  cells[0] + '|' + cells[1], '14:02:11|14:02:11');

out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
