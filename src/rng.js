/*
 * Firehose seeded RNG. The house pipeline: FNV-1a 32-bit of a code body into
 * mulberry32, with derived streams spun off by XOR so one generation pass can
 * never desync another.
 *
 *   fnv1a(str) ............. 32-bit hash, the seed source for code bodies
 *   mulberry32(seed) ....... raw float generator
 *   make(seed) ............. a stream: rng(), rng.int, rng.pick, rng.shuffle, ...
 *   derive(seed, k) ........ a stream on seed ^ k, for a named pass
 *   mix(seed, sc, fam, fc) . fold scale, family and fault count into a world seed
 *   STREAM ................. the named XOR constants
 *
 * THE DISCIPLINE, and it is the most important rule in the generator: a pass
 * may consume only its own stream, and its consumption must never depend on a
 * later pass's output. Break that and adding one fault type in a future
 * milestone reshuffles every world at every seed, which surfaces months later
 * as a student whose assigned code no longer matches the answer key.
 *
 * 0x7FEB352D APPEARS TWICE ON PURPOSE. It is the transport stream constant
 * below and it is also an avalanche constant inside mix(). They are unrelated
 * uses of the same well-known value. Do not "fix" either one.
 */
(function (NS) {
  'use strict';

  // FNV-1a 32-bit. Same constants the siblings inline (2166136261 offset
  // basis, 16777619 prime).
  function fnv1a(str) {
    var h = 2166136261, s = String(str), i;
    for (i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function make(seedUint) {
    var r = mulberry32(seedUint >>> 0);
    var rng = function () { return r(); };
    rng.seed = seedUint >>> 0;
    rng.int = function (lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); };  // inclusive
    rng.pick = function (arr) { return arr[rng.int(0, arr.length - 1)]; };
    rng.chance = function (p) { return rng() < p; };
    rng.shuffle = function (arr) {                                                   // seeded Fisher-Yates, in place
      var i, j, t;
      for (i = arr.length - 1; i > 0; i--) {
        j = rng.int(0, i);
        t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      }
      return arr;
    };
    // Gaussian-ish via the mean of three draws. Chatter clusters around
    // business hours rather than spreading flat, and summing uniforms is
    // cheaper and more predictable than Box-Muller for that.
    rng.bell = function (lo, hi) {
      var u = (rng() + rng() + rng()) / 3;
      return lo + u * (hi - lo);
    };
    // Poisson-ish gap for event spacing, scaled so the mean is `mean`. This is
    // what keeps a device's lines off a visible grid, which matters more here
    // than it did in the siblings: a student reading raw syslog notices a
    // metronome immediately.
    rng.gap = function (mean) {
      var u = rng();
      if (u < 1e-9) u = 1e-9;
      return -Math.log(u) * mean;
    };
    // Weighted pick over [{w: number, ...}]. Used by the baseline mix, where
    // the weights are the shape of the estate rather than a tuning knob.
    rng.weighted = function (arr) {
      var total = 0, i;
      for (i = 0; i < arr.length; i++) total += arr[i].w;
      var x = rng() * total;
      for (i = 0; i < arr.length; i++) {
        x -= arr[i].w;
        if (x <= 0) return arr[i];
      }
      return arr[arr.length - 1];
    };
    return rng;
  }

  // Named XOR constants, one per generation pass. Adding a pass means adding a
  // constant here, never reusing one.
  var STREAM = {
    identity:  0x5BD1E995,
    name:      0x27D4EB2F,
    baseline:  0x85EBCA6B,
    fault:     0x9E3779B9,
    herring:   0xC2B2AE35,
    transport: 0x7FEB352D,
    // Not a world pass: Cases (P1) reads a finished world and the world never
    // reads this, so turning Cases on cannot change one.
    cases:     0x165667B1
  };

  function derive(seedUint, k) {
    return make(((seedUint >>> 0) ^ (k >>> 0)) >>> 0);
  }

  /*
   * Fold the three world-shape values into the world seed.
   *
   * Scale, fault family and fault count all genuinely change world shape
   * (device count, which fault library is in play, how many chains exist), and
   * all three travel in the code's mode chars, so mixing them in BEFORE
   * generation is what lets a code fully pin its world. Hostbound mixes
   * difficulty the same way but left the caveat that the same code at a
   * different level is a different world; here all three ride inside the code,
   * so the caveat never arises.
   *
   * Hints and transport realism are deliberately NOT mixed in. Toggling hints
   * changes nothing about the world, and transport realism changes only the
   * projection, which runs last on its own stream. Both leave the truth
   * byte-identical, and testing/t_world.js asserts it.
   *
   * The three imul-xorshift rounds after the XOR are avalanche: without them,
   * adjacent scale indices produce seeds that differ in a handful of high bits
   * and mulberry32's first few draws come out visibly correlated.
   */
  function mix(seedUint, scaleIdx, familyIdx, faultCountIdx) {
    var a = ((seedUint >>> 0)
      ^ Math.imul((scaleIdx | 0) + 1, 0x9E3779B1)
      ^ Math.imul((familyIdx | 0) + 1, 0x85EBCA77)
      ^ Math.imul((faultCountIdx | 0) + 1, 0xC2B2AE3D)) >>> 0;
    a = Math.imul(a ^ (a >>> 16), 0x7FEB352D) >>> 0;
    a = Math.imul(a ^ (a >>> 15), 0x846CA68B) >>> 0;
    return (a ^ (a >>> 16)) >>> 0;
  }

  NS.rng = {
    fnv1a: fnv1a,
    mulberry32: mulberry32,
    make: make,
    derive: derive,
    mix: mix,
    STREAM: STREAM
  };
})(window.Firehose = window.Firehose || {});
