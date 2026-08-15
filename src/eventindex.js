/*
 * Firehose event index: time-ordered columns plus CSR inverted indexes.
 *
 *   build(w) ...................... sort, permute, invert, derive
 *   timeRange(w, from, to) ........ [lo, hi) on the stated clock
 *   arriveRange(w, from, to) ...... [lo, hi) into w.arriveOrder
 *   postings(w, field, value) ..... {idx, s, e} into the postings array
 *   keySlotsInCidr(w, lo, hi) ..... a contiguous slot range for a prefix
 *   boundPostings(one, s, e, ...) . narrow a postings slice to a row range
 *   countOf(w, field, value) ...... one subtraction, the planner statistic
 *
 * Named `eventindex` rather than `index` so it does not sit next to
 * index.html under a confusable name.
 *
 * TWO PROPERTIES ARE LOAD-BEARING AND BOTH FALL OUT OF THE BUILD ORDER:
 *
 *  - `docs` is filled by walking the ALREADY TIME-SORTED rows, so every
 *    postings list is itself time-sorted. A time window applied to a field
 *    filter is therefore two binary searches inside the slice, yielding
 *    another contiguous slice, with zero allocation.
 *
 *  - for `src` the keys are a sorted Uint32Array, so a CIDR is a CONTIGUOUS
 *    KEY RANGE. Two binary searches and a union, not a scan. A subnet is a
 *    range of integers, which is worth saying out loud in class.
 *
 * Facility and severity are DERIVED here from the permuted `pri` byte rather
 * than stored beside it, so the two can never drift apart. They cost one byte
 * per row each and buy two more inverted indexes.
 */
(function (NS) {
  'use strict';

  var model = NS.model;

  /*
   * Which columns get inverted. `dictBacked` means the stored value is already
   * a dense small integer usable as a key slot, so lookup is start[id] with no
   * search at all. `src` is the exception and carries a sorted key table.
   */
  var INVERTED = [
    { field: 'host',     col: 'host', dictBacked: true },
    { field: 'app',      col: 'app',  dictBacked: true },
    { field: 'severity', col: 'sev',  dictBacked: true },
    { field: 'facility', col: 'fac',  dictBacked: true },
    { field: 'src',      col: 'src',  dictBacked: false }
  ];

  function buildOne(w, spec) {
    var col = w[spec.col], n = w.n, i, k;
    var keys = null, keyOf = null, nKeys;

    if (spec.dictBacked) {
      nKeys = 0;
      for (i = 0; i < n; i++) if (col[i] + 1 > nKeys) nKeys = col[i] + 1;
      if (nKeys < 1) nKeys = 1;
    } else {
      // Distinct values, sorted, so a CIDR maps to a slot range.
      var seen = new Set();
      for (i = 0; i < n; i++) seen.add(col[i]);
      keys = Uint32Array.from(seen);
      keys.sort();
      nKeys = keys.length;
      keyOf = new Map();
      for (k = 0; k < nKeys; k++) keyOf.set(keys[k], k);
    }

    // Count, prefix-sum, scatter.
    var start = new Int32Array(nKeys + 1);
    for (i = 0; i < n; i++) {
      k = spec.dictBacked ? col[i] : keyOf.get(col[i]);
      start[k + 1]++;
    }
    for (k = 0; k < nKeys; k++) start[k + 1] += start[k];

    var docs = new Int32Array(n);
    var fill = new Int32Array(nKeys);
    for (i = 0; i < n; i++) {          // i ascends in time order, so docs does too
      k = spec.dictBacked ? col[i] : keyOf.get(col[i]);
      docs[start[k] + fill[k]] = i;
      fill[k]++;
    }

    return {
      field: spec.field, col: spec.col, dictBacked: spec.dictBacked,
      start: start, docs: docs, keys: keys, keyOf: keyOf, nKeys: nKeys
    };
  }

  /*
   * Sort, permute, invert.
   *
   * The comparator is a TOTAL ORDER, `(t[a]-t[b]) || (a-b)`. Without the
   * tie-break, determinism would depend on the JavaScript engine's sort
   * stability, which is a Firefox-only divergence Nightshift found in week
   * nine. Ties are not rare here: a busy device emitting several lines in the
   * same millisecond is the normal case.
   */
  function build(w) {
    var n = w.n, i, c;

    // Trim to length before sorting. The store grows by doubling, so the tail
    // is uninitialised zeros and a zero timestamp would sort to the front.
    var t = w.tStated;
    var ord = new Array(n);
    for (i = 0; i < n; i++) ord[i] = i;
    ord.sort(function (a, b) { return (t[a] - t[b]) || (a - b); });

    for (c = 0; c < model.COLS.length; c++) {
      var name = model.COLS[c][0], Ctor = model.COLS[c][1];
      var src = w[name], dst = new Ctor(n);
      for (i = 0; i < n; i++) dst[i] = src[ord[i]];
      w[name] = dst;
    }
    w.cap = n;

    /*
     * The permutation, kept because the generation passes recorded row indices
     * BEFORE this sort ran. A fault's evidence rows and a herring's rows are
     * emission-order indices; after the permutation they address somebody
     * else's event entirely.
     *
     * This is not a nicety. Evidence grading compares the row a student
     * pinned, which is post-sort, against the rows generation tagged, which
     * are pre-sort, so without the remap a correct pin can never match and the
     * fourth scoreboard value silently measures nothing. Nightshift measured
     * it: 0 of 107 recorded indices still addressed their own event.
     *
     * world.remapRows walks every recorded list through this map immediately
     * after build returns, so nothing ever observes the stale form.
     */
    var inv = new Int32Array(n);
    for (i = 0; i < n; i++) inv[ord[i]] = i;
    w.rowMap = inv;

    // Derived columns, taken from the permuted PRI so they cannot disagree
    // with it. Not part of COLS, so they are never permuted twice.
    var fac = new Uint8Array(n), sev = new Uint8Array(n);
    for (i = 0; i < n; i++) { fac[i] = (w.pri[i] >> 3) & 31; sev[i] = w.pri[i] & 7; }
    w.fac = fac; w.sev = sev;

    /*
     * The arrival ordering, kept as a permutation rather than a second copy of
     * every column. `by arrival` re-sorts a result set and a window on the
     * arrival clock binary-searches this, which is the whole cost of carrying
     * two clocks.
     */
    var ta = w.tArrive;
    var aOrd = new Array(n);
    for (i = 0; i < n; i++) aOrd[i] = i;
    aOrd.sort(function (a, b) { return (ta[a] - ta[b]) || (a - b); });
    var arriveOrder = new Int32Array(n), arriveKey = new Float64Array(n);
    for (i = 0; i < n; i++) { arriveOrder[i] = aOrd[i]; arriveKey[i] = ta[aOrd[i]]; }
    w.arriveOrder = arriveOrder;
    w.arriveKey = arriveKey;

    var idx = { n: n, by: {} };
    for (i = 0; i < INVERTED.length; i++) {
      var one = buildOne(w, INVERTED[i]);
      idx.by[one.field] = one;
    }
    w.index = idx;

    buildDerived(w);
    return idx;
  }

  /*
   * The two derived views the Firehose-specific verbs read.
   *
   * `lastSeen` is the max ARRIVAL time per host, not the max stated time,
   * because `silence` asks when the collector last heard from a device and a
   * device with a skewed clock must not look alive on the strength of a
   * timestamp it wrote itself.
   *
   * `seqByHost` is the per-host sequence ladder `gap` walks. Only devices that
   * run sequence numbers appear, which is exactly the point: a gap is provable
   * on a Cisco with `service sequence-numbers` and merely suspected anywhere
   * else.
   */
  function buildDerived(w) {
    var n = w.n, i;

    var nHosts = w.dict.host.size();
    var last = new Float64Array(nHosts);
    for (i = 0; i < n; i++) {
      var h = w.host[i];
      if (w.tArrive[i] > last[h]) last[h] = w.tArrive[i];
    }
    w.lastSeen = last;

    var counts = new Int32Array(nHosts);
    for (i = 0; i < n; i++) if (w.seq[i] >= 0) counts[w.host[i]]++;

    var byHost = Object.create(null);
    for (i = 0; i < nHosts; i++) {
      if (counts[i] > 0) {
        byHost[i] = { rows: new Int32Array(counts[i]), seqs: new Int32Array(counts[i]), n: 0 };
      }
    }
    for (i = 0; i < n; i++) {
      if (w.seq[i] < 0) continue;
      var b = byHost[w.host[i]];
      b.rows[b.n] = i; b.seqs[b.n] = w.seq[i]; b.n++;
    }
    w.seqByHost = byHost;
  }

  // ---- binary searches ----------------------------------------------------
  // First position in a sorted Float64Array whose value is >= target.
  function lowerBound(arr, n, target) {
    var lo = 0, hi = n;
    while (lo < hi) {
      var mid = (lo + hi) >>> 1;
      if (arr[mid] < target) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  // [lo, hi) of rows whose STATED time falls in [from, to). Rows are stored in
  // stated order, so this is a row range directly.
  function timeRange(w, from, to) {
    var n = w.n;
    var lo = (from === null || from === undefined) ? 0 : lowerBound(w.tStated, n, from);
    var hi = (to === null || to === undefined) ? n : lowerBound(w.tStated, n, to);
    if (hi < lo) hi = lo;
    return [lo, hi];
  }

  // [lo, hi) into w.arriveOrder for the ARRIVAL clock. Not a row range: the
  // caller reads w.arriveOrder[k] for k in the span.
  function arriveRange(w, from, to) {
    var n = w.n;
    var lo = (from === null || from === undefined) ? 0 : lowerBound(w.arriveKey, n, from);
    var hi = (to === null || to === undefined) ? n : lowerBound(w.arriveKey, n, to);
    if (hi < lo) hi = lo;
    return [lo, hi];
  }

  // First position in a postings slice whose row is >= target. The slice is
  // time-sorted by construction, which is what makes this legal.
  function lowerBoundDocs(docs, s, e, target) {
    var lo = s, hi = e;
    while (lo < hi) {
      var mid = (lo + hi) >>> 1;
      if (docs[mid] < target) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  // Narrow a postings slice [s, e) to the rows inside [rlo, rhi).
  function boundPostings(one, s, e, rlo, rhi) {
    var a = lowerBoundDocs(one.docs, s, e, rlo);
    var b = lowerBoundDocs(one.docs, a, e, rhi);
    return [a, b];
  }

  // The key slot for a value, or -1 when the value never occurs.
  function slotOf(one, value) {
    if (!one) return -1;
    if (one.dictBacked) {
      var v = value | 0;
      return (v >= 0 && v < one.nKeys) ? v : -1;
    }
    var k = one.keyOf.get(value >>> 0);
    return k === undefined ? -1 : k;
  }

  function postings(w, field, value) {
    var one = w.index && w.index.by[field];
    if (!one) return null;
    var k = slotOf(one, value);
    if (k < 0) return { idx: one, s: 0, e: 0 };
    return { idx: one, s: one.start[k], e: one.start[k + 1] };
  }

  /*
   * The slot range covering an address prefix. Because the key table is a
   * sorted Uint32Array, every address in the prefix occupies a contiguous run
   * of slots, so a /16 costs two binary searches rather than a scan of the
   * whole column.
   */
  function keySlotsInCidr(w, lo, hi) {
    var one = w.index && w.index.by.src;
    if (!one || !one.keys) return null;
    var keys = one.keys, n = one.nKeys;
    var a = 0, b = n, mid;
    var loI = 0, hiI = n;
    a = 0; b = n;
    while (a < b) { mid = (a + b) >>> 1; if (keys[mid] < lo) a = mid + 1; else b = mid; }
    loI = a;
    a = loI; b = n;
    while (a < b) { mid = (a + b) >>> 1; if (keys[mid] <= hi) a = mid + 1; else b = mid; }
    hiI = a;
    return { idx: one, from: loI, to: hiI };
  }

  /*
   * How many rows carry this value. One subtraction, which is what makes a
   * genuinely cost-based planner affordable rather than heuristic: the planner
   * can price every candidate driver before choosing one.
   */
  function countOf(w, field, value) {
    var p = postings(w, field, value);
    return p ? p.e - p.s : 0;
  }

  NS.eventIndex = {
    build: build, buildDerived: buildDerived,
    timeRange: timeRange, arriveRange: arriveRange,
    postings: postings, keySlotsInCidr: keySlotsInCidr,
    boundPostings: boundPostings, slotOf: slotOf, countOf: countOf,
    lowerBound: lowerBound,
    INVERTED: INVERTED
  };
})(window.Firehose = window.Firehose || {});
