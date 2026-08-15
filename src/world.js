/*
 * Firehose world assembly: the pipeline that runs every pass in order.
 *
 *   build(code, opts) ... code in, playable world out
 *   remapRows(w) ........ walk recorded row indices through the sort
 *
 * THE PASS DISCIPLINE. This is the most important comment in the generator.
 *
 * A pass may consume only its own RNG stream, and its consumption must never
 * depend on a later pass's output. Concretely:
 *
 *   - inventory.js draws from the tier alone. The tier is fixed before
 *     generation and mixed into the seed, so that is legal.
 *   - baseline.js never asks whether a fault exists. It cannot; faults do not
 *     exist yet when it runs.
 *   - faults.js SELECTS, it does not MUTATE. Where a fault needs the baseline
 *     to look a certain way, it scans the inventory in a deterministic order
 *     for a device that ALREADY has that shape. It never edits a baseline row.
 *   - herrings.js may not reference faults. A herring that collides with one
 *     is re-rolled from its own stream.
 *   - transport.js runs LAST and produces a PROJECTION. It never adds a line
 *     to the truth and never removes one from it.
 *
 * And two rules about how a pass draws, both of which break the discipline in
 * the least visible way possible when they are got wrong:
 *
 *   - NO REJECT LOOP. Draw from a pool one smaller and step over the already
 *     chosen entry, so consumption is a fixed number of draws rather than a
 *     function of the pass's own luck.
 *   - FILLER BEFORE CLAIMS. Any register that mixes generated filler with
 *     records a fault asked for draws all of its filler first, so filler draw
 *     count never depends on how many claims arrived.
 *
 * Break any of these and adding one fault type in a later milestone reshuffles
 * every world at every seed. That surfaces months later as a student whose
 * assigned code no longer matches the answer key, and it is almost impossible
 * to diagnose after the fact. model.fingerprint is the tripwire.
 */
(function (NS) {
  'use strict';

  var model = NS.model, rngLib = NS.rng, codes = NS.codes;

  /*
   * Walk every recorded row index through the index pass's permutation.
   *
   * The generation passes tag rows as they emit them, so their indices are in
   * emission order. eventIndex.build then physically sorts the columns into
   * time order, which invalidates every one of those indices. Everything
   * downstream that compares a generation-time row against a student-facing
   * row (evidence grading, the replay's evidence routes, the dev assertions)
   * is wrong until this runs, and wrong SILENTLY: the indices stay in range
   * and simply point at somebody else's event.
   *
   * Nightshift measured the cost of not doing this. On one of its worlds, 0 of
   * 107 recorded indices still addressed their own event, and one of its four
   * scoreboard values was structurally unsatisfiable for an entire milestone
   * as a result.
   *
   * ANYTHING NEW THAT RECORDS A ROW INDEX DURING GENERATION IS ADDED HERE IN
   * THE SAME COMMIT. Runs immediately after the index and before anything
   * reads, so nothing ever observes the stale form.
   */
  function remapRows(w) {
    var map = w.rowMap;
    if (!map) return;

    function m(list) {
      if (!list) return list;
      for (var i = 0; i < list.length; i++) list[i] = map[list[i]];
      return list;
    }

    (w.faults || []).forEach(function (f) {
      m(f.rows);
      if (f.evidenceRows) {
        Object.keys(f.evidenceRows).forEach(function (k) { m(f.evidenceRows[k]); });
      }
      (f.stages || []).forEach(function (s) { m(s.rows); });
    });
    (w.herrings || []).forEach(function (h) { m(h.rows); });

    // The transport projection is recorded pre-sort as well, because it runs
    // before the index. Every list it owns is walked here for the same reason.
    if (w.collector) {
      var c = w.collector;
      if (c.rows) {
        var next = new Int32Array(c.rows.length);
        for (var i = 0; i < c.rows.length; i++) next[i] = map[c.rows[i]];
        next.sort();
        c.rows = next;
      }
      (c.dropped || []).forEach(function (x) { x.row = map[x.row]; });
      (c.rewritten || []).forEach(function (x) { x.row = map[x.row]; });
      (c.suppressed || []).forEach(function (x) { x.row = map[x.row]; });
      c.dropSet = null;   // rebuilt lazily against the new indices
    }
  }

  /*
   * Code in, playable world out. The order here IS the pass discipline, and
   * the numbered comments match the rules at the top of this file.
   *
   * `opts.noFaults` and `opts.noHerrings` exist for the clean-baseline
   * invariant: a world with both passes disabled must present no fault. That
   * check is the one most likely to break silently when a fault is edited,
   * which is why the switch is in the shipped code and not only in the
   * harness.
   */
  function build(code, opts) {
    opts = opts || {};
    var p = codes.parseCode(code);
    if (!p) return null;

    var tier = model.TIERS[p.scaleIdx];
    var family = model.FAMILIES[p.familyIdx];
    var faultCount = model.FAULT_COUNTS[p.faultCountIdx];
    var transport = model.TRANSPORT_LEVELS[p.transportIdx];

    var cfg = {
      tier: tier, family: family, faultCount: faultCount, transport: transport,
      hints: p.hints, assign: p.assign
    };

    var seed = p.worldSeed;

    // Pre-size the store from the tier so the doubling loop is rarely hit.
    var est = Math.round(tier.devices[1] * tier.windowHours * tier.eventsPerDeviceHour * 1.15);
    var w = model.newWorld(Math.max(4096, est));

    w.code = p.code;
    w.tier = tier;
    w.cfg = cfg;
    w.parsed = p;

    // 1. identity. Draw count depends only on the tier.
    NS.inventory.build(w, cfg,
      rngLib.derive(seed, rngLib.STREAM.identity),
      rngLib.derive(seed, rngLib.STREAM.name));

    // 2. baseline. Never asks whether a fault exists.
    NS.baseline.build(w, cfg, rngLib.derive(seed, rngLib.STREAM.baseline));

    // 3. faults. Selects actors, never mutates baseline rows. M3.
    if (!opts.noFaults && NS.faults && NS.faults.build) {
      NS.faults.build(w, cfg, rngLib.derive(seed, rngLib.STREAM.fault));
    }

    // 4. herrings. May not reference faults. M3.
    if (!opts.noHerrings && NS.herrings && NS.herrings.build) {
      NS.herrings.build(w, cfg, rngLib.derive(seed, rngLib.STREAM.herring));
    }

    // 5. transport, LAST. A projection, never an edit to the truth.
    NS.transport.project(w, cfg, rngLib.derive(seed, rngLib.STREAM.transport));

    // 6. sort into time order and invert.
    NS.eventIndex.build(w);

    // 6a. the sort moved every row, so every index the passes recorded has to
    // be walked through the permutation before anything reads it.
    remapRows(w);

    return w;
  }

  NS.world = {
    build: build,
    remapRows: remapRows
  };
})(window.Firehose = window.Firehose || {});
