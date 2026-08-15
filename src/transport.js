/*
 * Firehose transport: THE PROJECTION FROM TRUTH TO COLLECTOR.
 *
 *   project(w, cfg, rng) -> w.collector
 *
 * THIS IS THE LOAD-BEARING ARCHITECTURAL DECISION OF THE WHOLE TOOL, so the
 * argument is written out here rather than left in the design document.
 *
 * `w.truth` is the per-device authoritative event stream: every line every
 * device actually produced, correct and complete. It is generated once, by
 * baseline, faults and herrings, and it is never edited afterwards.
 *
 * `w.collector` is a PROJECTION of that truth through what really happens
 * between an originator and a collector. The shell reads truth. The collector
 * pane reads the projection. They are never the same array, and the moment
 * they become the same array the tool stops teaching its lesson.
 *
 * WHAT THIS PASS WILL MODEL (M3):
 *
 *   UDP loss ............ a datagram the socket buffer dropped. Provable from
 *                         the sequence-number hole it leaves, and disprovable
 *                         as a device fault because the line is intact in
 *                         /var/log on the box.
 *   relay rewrite ....... a relay that forwards without preserving the
 *                         original hostname, so fifty devices all appear to
 *                         originate at relay-01.
 *   clock skew .......... an originator whose NTP client has been failing, so
 *                         its stated time drifts while its arrival time stays
 *                         correctly ordered. This is why there are two
 *                         timestamp columns.
 *   rate-limit suppression  rsyslog or journald eating a burst and leaving a
 *                         "suppressed N messages" summary in its place.
 *   format downgrade .... a relay that re-emits RFC 5424 as RFC 3164 and
 *                         throws the offset and the structured data away.
 *   reordering .......... UDP does not promise order either, so arrival order
 *                         and stated order disagree even without skew.
 *
 * THE ABSOLUTE INVARIANT, and the solvability sweep asserts it rather than
 * trusting it: THIS PASS MAY NEVER DESTROY THE ONLY COPY OF A LOAD-BEARING
 * LINE. It may drop a line from the collector when the originating host is
 * reachable from the console, and the host-side pass may rotate a line away
 * locally when the collector received it. Never both. When in doubt the
 * transport pass keeps the line: a world that is slightly too easy still
 * teaches, and a world that is unsolvable teaches only that the tool is
 * broken.
 *
 * IT RUNS LAST, after baseline, faults and herrings, on its own derived RNG
 * stream. That ordering is what lets transport realism be turned up or down
 * without reshaping a seeded world, and it is why the transport index is
 * deliberately NOT mixed into the world seed.
 *
 * A NOTE ON WHERE SKEW LIVES, because the closest sibling does it differently.
 * Nightshift applies its clock skew inside model.emit, in one line, so every
 * generator is covered without any of them knowing it exists. Firehose must
 * not do that. Stated and arrival are two separate columns here, and the
 * difference between them IS the projection's output, so pushing skew down
 * into emit would make the truth already wrong and leave nothing for the
 * console to disagree with.
 *
 * ---------------------------------------------------------------------------
 * MILESTONE 1 STATUS: this pass is a documented passthrough.
 *
 * `project` builds the collector's row list as an explicit array rather than
 * aliasing the truth, so every reader is already going through the indirection
 * it will always go through and M3 changes this function body rather than the
 * architecture around it. That is the entire reason the file exists this early.
 */
(function (NS) {
  'use strict';

  /*
   * Build the collector's view of the world.
   *
   * Returns an object rather than a bare array so M3 can attach the
   * bookkeeping the console needs to explain a discrepancy: which rows were
   * dropped and by which mechanism, which were rewritten and by which relay,
   * and which stated times were skewed and by how much. Every one of those
   * lists is empty in M1 and none of them is optional later, because "show me
   * why this line is missing" is the actual workflow and is otherwise
   * unteachable.
   */
  function project(w, cfg, rng) {
    var n = w.n, i;

    // The identity projection: every row the estate produced reached the
    // collector, in the order it was sent, with the time it claimed.
    var rows = new Int32Array(n);
    for (i = 0; i < n; i++) rows[i] = i;

    /*
     * WHERE A DIFFERENCE LIVES. The truth columns are immutable once the
     * generation passes finish, so anything the projection changes about a
     * line is recorded HERE as an override rather than written back over the
     * column. A relay rewrite changes the hostname the collector saw, not the
     * hostname the device sent, and the console has to be able to show both.
     *
     * The one exception is `tArrive`, which is a column because it is on every
     * row and is queried and sorted like any other field. It is the
     * collector's column, not the originator's, which is why
     * model.fingerprint deliberately excludes it.
     */
    w.collector = {
      rows: rows,
      level: (cfg && cfg.transport) ? cfg.transport.key : 'clean',
      // M3 fills these. They are declared here so a reader of this file knows
      // what the projection owes the console, and so nothing downstream has to
      // guard against the properties being absent.
      dropped: [],      // {row, why: 'udp'|'ratelimit'|'relay'}
      rewritten: [],    // {row, byRelay: hostId}
      skewed: [],       // {hostId, ms}
      suppressed: [],   // {row, standsFor: n}
      reordered: 0
    };
    return w.collector;
  }

  /*
   * Did the collector receive this row? The single question every console
   * command and every discrepancy view asks, kept here so no caller has to
   * know how the projection is represented.
   *
   * In M1 the answer is always yes, and it still goes through this function.
   */
  function received(w, row) {
    if (!w.collector) return true;
    if (!w.collector.dropSet) {
      w.collector.dropSet = new Set();
      for (var i = 0; i < w.collector.dropped.length; i++) {
        w.collector.dropSet.add(w.collector.dropped[i].row);
      }
    }
    return !w.collector.dropSet.has(row);
  }

  NS.transport = {
    project: project,
    received: received
  };
})(window.Firehose = window.Firehose || {});
