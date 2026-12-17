/*
 * Firehose share codes.
 *
 *   FH1-<M1><M2><SEED7>   a playable environment, nine-character body
 *   FHO-<M1><M2>          an assignment code: settings pinned, no seed
 *
 *   parseCode(code) ......... {scaleIdx, familyIdx, ..., worldSeed} or null
 *   mintCode(opts, seedN) ... a code string
 *   resolveLoadCode(raw) .... THE ONLY ENTRY POINT
 *
 * The two mode chars pack seven settings into one base36 pair:
 *
 *   idx = ((((scale*3 + family)*3 + faultCount)*3 + transport)*2 + hints)*2 + assign
 *   idx += 540 when Cases is on (P1)
 *
 * which runs 0 to 1079 and fits in two base36 characters (1296 values).
 * Cases was added in the spare range ON TOP of the old index rather than as
 * one more bit at the bottom, so every code minted before it still means
 * exactly what it meant, and a Cases code is simply the same settings 540
 * higher.
 *
 * TWO RULES CARRIED FROM HOSTBOUND AND NIGHTSHIFT, AND NEITHER IS OPTIONAL:
 *
 *   1. seedFromCode strips the mode chars and seeds only from <SEED7>, so
 *      toggling hints or transport realism never perturbs the world.
 *   2. Scale, family and fault count ARE mixed into the seed before
 *      generation, because all three change world shape. Since all three ride
 *      in the mode chars and are applied before generation, a code fully pins
 *      its world and Hostbound's "same code, different level, different world"
 *      caveat never arises.
 *
 * An out-of-range mode index is REJECTED, never clamped. A code minted by a
 * future version that added a scale tier must fail to load rather than quietly
 * play at the wrong tier: a code that misdescribes its own world is worse than
 * no code at all.
 */
(function (NS) {
  'use strict';

  var model = NS.model, rng = NS.rng;

  var CODE_RE = /^FH1-/i;
  var OPT_RE = /^FHO-/i;      // deliberately NOT matched by CODE_RE, so an
                              // assignment code can never reach the generator
  var ALPHA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  var CASES_AT = 540;          // the first index with Cases on (P1)
  var MAX_IDX = 1079;

  // Live settings. Module scope, never persisted: the code carries them, so
  // reopening a code reapplies them (and resume.js keeps only the work on
  // top of an environment, never these).
  var g = {
    scaleIdx: 1,        // Small
    familyIdx: 0,       // infrastructure
    faultCountIdx: 0,   // one fault
    transportIdx: 1,    // realistic
    hints: false,
    assign: false,
    cases: false        // P1: the Cases mode, which never touches the world
  };

  function clampIdx(v, n) { v = v | 0; return v < 0 ? 0 : (v >= n ? n - 1 : v); }

  function modeIdx(o) {
    o = o || g;
    var idx = clampIdx(o.scaleIdx, model.TIERS.length);
    idx = idx * 3 + clampIdx(o.familyIdx, 3);
    idx = idx * 3 + clampIdx(o.faultCountIdx, 3);
    idx = idx * 3 + clampIdx(o.transportIdx, 3);
    idx = idx * 2 + (o.hints ? 1 : 0);
    idx = idx * 2 + (o.assign ? 1 : 0);
    return idx + (o.cases ? CASES_AT : 0);
  }

  function modeChars(o) {
    var idx = modeIdx(o);
    return ALPHA.charAt((idx / 36) | 0) + ALPHA.charAt(idx % 36);
  }

  function parseModeChars(m1, m2) {
    var a = parseInt(m1, 36), b = parseInt(m2, 36);
    if (!isFinite(a) || !isFinite(b)) return null;
    var idx = a * 36 + b;
    if (idx < 0 || idx > MAX_IDX) return null;      // reserved, reject loudly
    var cases = idx >= CASES_AT;
    if (cases) idx -= CASES_AT;

    var assign = idx % 2; idx = (idx - assign) / 2;
    var hints = idx % 2; idx = (idx - hints) / 2;
    var transportIdx = idx % 3; idx = (idx - transportIdx) / 3;
    var faultCountIdx = idx % 3; idx = (idx - faultCountIdx) / 3;
    var familyIdx = idx % 3; idx = (idx - familyIdx) / 3;
    var scaleIdx = idx;

    if (scaleIdx >= model.TIERS.length) return null;   // a tier we do not ship
    return {
      scaleIdx: scaleIdx, familyIdx: familyIdx, faultCountIdx: faultCountIdx,
      transportIdx: transportIdx, hints: hints === 1, assign: assign === 1, cases: cases
    };
  }

  function seedChars(n) {
    var s = (n >>> 0).toString(36).toUpperCase();
    return ('0000000' + s).slice(-7);
  }

  // Strip the prefix and both mode chars; the trailing 7 characters are the
  // seed body. This is the whole of rule 1 above.
  function seedFromCode(code) {
    var body = String(code).replace(CODE_RE, '');
    var s = body.length >= 9 ? body.slice(-7) : body;
    var n = parseInt(s, 36);
    return isFinite(n) ? (n >>> 0) : 0;
  }

  function parseCode(code) {
    var raw = String(code == null ? '' : code).trim().toUpperCase();
    if (!CODE_RE.test(raw)) return null;
    var body = raw.replace(CODE_RE, '');
    if (body.length !== 9) return null;
    var mode = parseModeChars(body.charAt(0), body.charAt(1));
    if (!mode) return null;
    if (!/^[0-9A-Z]{7}$/.test(body.slice(2))) return null;
    var seed = seedFromCode(raw);
    return {
      code: raw,
      scaleIdx: mode.scaleIdx, familyIdx: mode.familyIdx,
      faultCountIdx: mode.faultCountIdx, transportIdx: mode.transportIdx,
      hints: mode.hints, assign: mode.assign, cases: mode.cases,
      seedBody: seed,
      // Rule 2: the three shape values are folded in BEFORE generation.
      worldSeed: rng.mix(seed, mode.scaleIdx, mode.familyIdx, mode.faultCountIdx)
    };
  }

  function mintCode(o, seedN) {
    o = o || g;
    var n = (seedN === undefined) ? ((Math.random() * 0x100000000) >>> 0) : (seedN >>> 0);
    return 'FH1-' + modeChars(o) + seedChars(n);
  }

  function randomCode() { return mintCode(g); }

  /*
   * A deterministic environment of the day: the local date mixed so
   * consecutive days look unrelated. The same date and the same settings give
   * the same environment, which is what makes it a shared talking point in a
   * classroom.
   *
   * NOT Hostbound's dailySeed mix, which this used until P5. Its multipliers
   * are drawn from the value being mixed, so it is not one to one: over 2026
   * to 2028 it gave seventy pairs of days the same seed (3 February and 9 June
   * 2026, for one), and a class would have met the same environment twice. The
   * three rounds here are rng.mix's avalanche, and each is a bijection on 32
   * bits (an xorshift, then a multiply by an odd constant), so two dates can
   * never share an environment. testing/t_world.js checks three years.
   *
   * P5: the menu's Today's Environment row and the Share card call it with no
   * date and get today; `d` is there so the harness can name a date.
   */
  function dailySeed(d) {
    var k = (d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()) >>> 0;
    k = Math.imul(k ^ (k >>> 16), 0x7FEB352D) >>> 0;
    k = Math.imul(k ^ (k >>> 15), 0x846CA68B) >>> 0;
    return (k ^ (k >>> 16)) >>> 0;
  }

  function dailyCode(d) { return mintCode(g, dailySeed(d || new Date())); }

  /*
   * FHO- pins the settings and NOT the seed, so every student who opens the
   * link gets their own environment under identical parameters. It is safe to
   * post in Canvas and no two students can compare answers.
   */
  function encodeOptionsCode(o) { return 'FHO-' + modeChars(o || g); }

  function decodeOptionsCode(code) {
    var body = String(code == null ? '' : code).trim().toUpperCase().replace(OPT_RE, '');
    if (body.length !== 2) return null;
    return parseModeChars(body.charAt(0), body.charAt(1));
  }

  function applyMode(o) {
    if (!o) return;
    g.scaleIdx = o.scaleIdx; g.familyIdx = o.familyIdx;
    g.faultCountIdx = o.faultCountIdx; g.transportIdx = o.transportIdx;
    g.hints = !!o.hints; g.assign = !!o.assign; g.cases = !!o.cases;
  }

  function applyModeFromCode(code) {
    var p = parseCode(code);
    if (p) applyMode(p);
    return p;
  }

  /*
   * THE ONLY ENTRY POINT. Returns a playable FH1- code, or null when the
   * string is not a recognised code of either kind. Resolving an FHO- code
   * sets the settings globals as a side effect and then mints, so a student's
   * own reloads reproduce their OWN environment and only re-entering the FHO-
   * code rolls a new one.
   */
  function resolveLoadCode(raw) {
    var v = String(raw == null ? '' : raw).trim();
    if (!v) return null;
    if (v.charAt(0) === '#') v = v.slice(1);
    if (OPT_RE.test(v)) {
      var o = decodeOptionsCode(v);
      if (!o) return null;
      applyMode(o);
      return randomCode();
    }
    if (!CODE_RE.test(v)) return null;
    v = v.toUpperCase();
    return parseCode(v) ? v : null;
  }

  // Same seed body, fresh mode chars. Used when a toggle that does NOT change
  // the world flips, so the code stays honest without the environment
  // regenerating.
  function rebuildCodeWithMode(code) {
    var p = parseCode(code);
    if (!p) return randomCode();
    return 'FH1-' + modeChars(g) + seedChars(p.seedBody);
  }

  NS.codes = {
    CODE_RE: CODE_RE, OPT_RE: OPT_RE, MAX_IDX: MAX_IDX, CASES_AT: CASES_AT,
    settings: g,
    modeIdx: modeIdx, modeChars: modeChars, parseModeChars: parseModeChars,
    seedFromCode: seedFromCode, seedChars: seedChars,
    parseCode: parseCode, mintCode: mintCode, randomCode: randomCode,
    dailyCode: dailyCode,
    encodeOptionsCode: encodeOptionsCode, decodeOptionsCode: decodeOptionsCode,
    applyMode: applyMode, applyModeFromCode: applyModeFromCode,
    resolveLoadCode: resolveLoadCode, rebuildCodeWithMode: rebuildCodeWithMode
  };
})(window.Firehose = window.Firehose || {});
