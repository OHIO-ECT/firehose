# Firehose

Centralized logging and correlation, for the ECT networking and cybersecurity
curriculum. A browser-based syslog collector holding the received stream from a
generated estate of 1 to several thousand devices, a per-device console for
comparing the local truth against the collector's copy, and a query language
shaped like the ones students will meet at work.

This file is the design document and the durable context. Read it before
changing anything. `README.md` is the technical reference; `TODO.md` is the
backlog.

Section order follows the house standard: scope, then generation, then codes,
then grading, then layout and verification, then one `As built` section per
milestone, then the standing rules from the user.

---

## 1. Scope

### The lesson: no single machine knows what happened

Every tool in this family commits to exactly one perspective shift. Hostbound:
after `ssh`, commands run *there*. DigSite: the answer came from someone else's
cache. Nightshift: triage is elimination. Firehose:

> A host's own log tells you what happened *to that host*. The truth about an
> outage lives in the interleaving of several machines' lines, and only the
> collector can show you that. And the collector's copy is not the host's copy:
> each keeps what the other lost.

Students arrive believing a log server is a backup for log files. It is not. It
is the only place the *system* has a single timeline, and building that timeline
is the entire skill. The second half is that centralization is lossy in both
directions, which is why the tool ships a console as well as a collector.

**Why:** The build prompt, section 2, 2026-08-15. The prompt is the design and
was written by the user.

**How to apply:** Two corollaries must be physically true in the generated
world, not merely asserted in prose.

1. **The collector keeps what the host lost.** At least one environment per run
   contains a device unreachable from the console whose story is recoverable
   only from the collector.
2. **The host keeps what the collector lost.** UDP does not retransmit. A burst
   that overran the socket buffer is a gap on the collector and is sitting
   intact in `/var/log` on the box. Sequence numbers make the gap visible.

Any feature that would let a student solve an environment from one device's log
alone is working against the lesson, whatever else it is worth.

### Truth and projection are two different arrays

`world.truth` is the per-device authoritative event stream. `world.collector`
is a *projection* of that truth through a transport pass modelling what really
happens between an originator and a collector: UDP loss, relay rewriting, clock
skew, rate-limit suppression, format downgrade, and delivery reordering. A
separate host-side pass models what the *host* loses: rotation, truncation, a
full filesystem, a device that stopped booting.

The shell reads truth. The collector pane reads the projection. **They are
never the same array.**

**Why:** The build prompt, section 4, 2026-08-15, which names this "the
load-bearing architectural decision" and the direct analogue of Nightshift's
"alerts are derived, never drawn".

**How to apply:** Three consequences that must hold from the first commit, not
be retrofitted.

- The collector stores **two timestamps per record**: `tStated`, the
  originator's stated time taken from the message, and `tArrive`, the
  collector's arrival time. They disagree on purpose, and telling them apart is
  a graded skill.
- The transport pass runs **last**, after baseline, faults, and red herrings,
  on its own derived RNG stream, so turning transport realism up or down never
  reshapes a seeded world.
- A student can be shown *why* a line is missing, because every discrepancy is
  the consequence of a modelled mechanism rather than a scripted gotcha.

### Transport may never destroy the only copy of a load-bearing line

The transport pass may drop a line from the collector when the originating host
is reachable from the console, and it may rotate a line away locally when the
collector received it. **Never both.**

**Why:** The build prompt, section 4, 2026-08-15, where it is stated as
"Invariant, absolute". It is solvability invariant 5.

**How to apply:** Assert it in the sweep rather than trusting it. Any new drop
mechanism added to `transport.js` gets a corresponding check in the same commit
that it cannot fire on a row whose host-side copy has also been removed. When
in doubt the transport pass keeps the line: a world that is slightly too easy
still teaches, and a world that is unsolvable teaches that the tool is broken.

### The display cap is not an analysis cap

The log pane caps how many rows it renders. Aggregating verbs (`count by`,
`rate`, `gap`, `silence`, `unique`, `first`, `last`) run over the **full
matched set** and must bypass that cap.

**Why:** Ported from `nightshift/src/query.js:686-691`, whose comment records
the same trap: "A detection rule that only saw the first 5000 rows of a busy
source would silently miss anything late in the shift, which is both a wrong
queue and the hardest kind of bug to notice: the alert simply is not there."

**How to apply:** `query.run` takes an explicit `limit`; the UI passes the
display cap and every aggregate stage passes `Infinity`. At Firehose tier a
`gap` that silently examined only the first 5,000 of 700,000 rows would report
no loss on a world built to have loss, and nothing in the interface would say
so. Any new stage is aggregate until proven otherwise.

### Severity is inverted, and the query language hides that

`PRI = facility * 8 + severity`. Severity 0 is `emerg` and severity 7 is
`debug`, so **lower is more severe**, which is backwards from every student's
intuition.

**Why:** RFC 5424 section 6.2.1. The build prompt, section 5, asks for one
dedicated line about it on the help card.

**How to apply:** `SEVERITIES` carries `urgency = 7 - num`, and every ordering
comparison in the query language is on `urgency`, never on `num`. So
`severity<=err` means "err and worse" and reads correctly. The inversion is
explained in a comment at the point of use in `model.js`, in the help card, and
in `docs/student.html`. Do not add a second comparison path on the raw number;
one query that reads backwards undoes the whole teaching point.

### No functional offensive content

Attacker behaviour is log metadata only. There is no field anywhere in the model
that holds an executable command line.

**Why:** Standing house constraint, carried from `nightshift/CLAUDE.md` and
restated in the build prompt, section 14.

**How to apply:** Enforce it by architecture rather than by review. Security
faults carry a bounded vocabulary of descriptive phrases interned into the
message dictionary, so the renderer *cannot* print a payload because the data to
print does not exist. If a new fault seems to need a command line, it needs a
phrase instead.

### Hard constraints

From `w:\tools\CLAUDE.md`, restated because these are the ones a new build is
most likely to break.

- **No build step.** No bundler, no transpiler, no `package.json`, no
  `node_modules`.
- **No external resources.** Nothing with an `http:`, `https:`, or
  protocol-relative `src` or `href`.
- **`file://` must work.** Double-clicking `index.html` runs the application.
- **No frameworks.** Ordered classic `<script>` tags under one global
  `Firehose` namespace, not ES modules.
- **Script order is dependency order.** A lower module never reaches up.
- **Theming is token-only.** See section 5.
- **Firefox reload resets to defaults**, clearing only the four `firehose.*`
  preference keys by name; resume snapshots are left to be offered.
- **Persistence is** theme, high-visibility, faculty passphrase, the first-run
  welcome flag, and up to five resume snapshots of the work on top of an
  environment (section 5). The world itself is never stored.
- **No live syslog listener, no network egress, no real customer data.**
- **Never an em dash or an en dash**, anywhere, including commit messages.
- **No ellipsis on a label.**
- **Attribution is Ohio University, ECT Dept.**
- **`w:\tools\firehose` is a public docroot.** The kept harnesses live in its
  `testing/`; scratch lives in `w:\tools\fhdev`.
- **Do not commit and never push.** `git-go.bat` is the user's to run.

### Rejected, do not reintroduce

- A live syslog listener, a real UDP socket, or any network egress.
- Real malware, real payloads, or working offensive tooling of any kind.
- Vendor-specific query syntax as the primary language. SPL and KQL are the
  transfer targets, not the model.
- A single collapsed score.
- A full POSIX shell. The console is log-centric on purpose; Bashquest already
  owns general CLI practice.
- Subnet-gated `ssh` reachability. That is Hostbound's lesson and importing it
  here dilutes both tools.
- Hacker-movie theatrics. Two hundred thousand real log lines are pressure
  enough.

---

## 2. Seeded generation

### A pass consumes only its own stream, and never depends on a later pass

The house pipeline: FNV-1a 32 of the code body into mulberry32, with derived
streams spun off by XOR.

| Stream | XOR constant | Draws |
| --- | --- | --- |
| main | none | org shape: site count, device counts, subnets, business hours, vendor mix, window length |
| identity | `0x5BD1E995` | addresses, hostnames, roles, versions, forwarding config |
| name | `0x27D4EB2F` | org, site, and department names |
| baseline | `0x85EBCA6B` | normal chatter across the whole window, per device role |
| fault | `0x9E3779B9` | which faults, which devices, stage timing |
| herring | `0xC2B2AE35` | which red herrings, where, when |
| transport | `0x7FEB352D` | loss, skew, suppression, relay rewriting, rotation. Runs last. |
| cases | `0x165667B1` | not a world pass: the Cases mode's questions (P1), drawn from a finished world that never reads them |

Pass order is baseline, then faults, then red herrings, then transport.

**Why:** The build prompt, section 10, 2026-08-15, and the same discipline
documented at `nightshift/src/rng.js:13-17` and `nightshift/src/world.js:9-30`.

**How to apply:** Concretely, and each of these has already cost a sibling a
bug.

- `baseline.js` never asks whether a fault exists. It cannot; faults do not
  exist yet when it runs.
- `faults.js` **selects, it does not mutate**. Where a fault needs the baseline
  to look a certain way, it scans the inventory in a deterministic order for a
  device that already has that shape. It never edits a baseline row.
- `herrings.js` may not reference faults. A herring that collides with one is
  re-rolled from its own stream.
- **No reject loop.** Draw from a pool one smaller and step over the already
  chosen entry, so consumption is a fixed number of draws. A reject loop makes
  consumption depend on its own luck, which breaks the discipline in the least
  visible way possible.
- Filler in the context registers is drawn **before** claims are merged, so
  filler draw count never depends on how many claims arrived.
- A pass's draw count may depend on the tier, which is fixed before generation
  and mixed into the seed. It may never depend on a later pass's output.

Break any of these and adding one fault type in a later milestone reshuffles
every world at every seed. That surfaces months later as a student whose
assigned code no longer matches the answer key, and it is almost impossible to
diagnose after the fact. `model.fingerprint` is the tripwire.

`0x7FEB352D` appears twice on purpose: as the transport stream constant and as
an avalanche constant inside `rng.mix`. They are unrelated uses of the same
well-known value. Do not "fix" either one.

### Row indices recorded during generation are pre-sort

`eventIndex.build` physically permutes every column into time order, and
`world.remapRows` walks every recorded index through that permutation
immediately afterwards, before anything reads them.

**Why:** Nightshift's most expensive lesson, recorded at
`nightshift/src/eventindex.js:112-123`. Measured on one of its worlds, **0 of
107** recorded indices still pointed at their own event, and one of the four
scoreboard values was structurally unsatisfiable for an entire milestone as a
result. The failure is silent: the indices stay in range and simply address
somebody else's event.

**How to apply:** Anything new that records a row index during generation gets
added to `remapRows` in the same commit. `w.rowMap` is the **inverse**
permutation, `rowMap[preSortIndex] = postSortIndex`.

### The time-sort comparator is a total order

`(t[a] - t[b]) || (a - b)`.

**Why:** Ported from `nightshift/src/eventindex.js`. Without the tie-break,
determinism depends on the JavaScript engine's sort stability, which is a
Firefox-only divergence that Nightshift found in week nine.

**How to apply:** Every sort anywhere in the generator that could see equal keys
carries an index tie-break. Firehose sorts on `tStated`, and a busy device
emitting several lines in the same millisecond is normal, so ties are common
rather than rare.

### Tier, family, and fault count are mixed into the seed; the toggles are not

`rng.mix(seed, scaleIdx, familyIdx, faultCountIdx)` folds the three values that
genuinely change world shape into the world seed before generation. `hintsBit`
and `transportIdx` are deliberately not mixed in.

**Why:** The build prompt, section 12, 2026-08-15: "Build it this way from the
start; retrofitting it is painful." Hostbound left the caveat that the same code
at a different level is a different world; here all three shape values travel in
the mode chars, so a code fully pins its world and the caveat never arises.

**How to apply:** `seedFromCode` strips the mode chars and seeds only from the
seven seed characters, so toggling hints leaves the world byte-identical.
`transportIdx` changes only the projection, which runs last on its own stream,
so it leaves the truth byte-identical too. Both facts are asserted in
`testing/t_world.js`.

### Solvability invariants

Asserted by a sweep over 300 seeds times 5 tiers times 3 fault families before
any release, driving the real JavaScript through `page.evaluate`.

1. **Clean baseline.** With the fault pass disabled, no environment presents a
   fault.
2. **Root cause reachable.** Every fault's root cause is identifiable from the
   collector alone, or from the collector plus at most three console visits.
3. **Correlation required.** At Campus tier and above, no fault is solvable
   from a single device's log.
4. **Herring disprovability.** Every red herring has a specific record that
   settles it, and that record is present in the generated world.
5. **Transport never destroys.** No load-bearing line is absent from both the
   collector and the reachable local log.
6. **No orphan evidence.** No required evidence sits only in a log file, device
   type, or command that this tier does not include.
7. **Silence is not a giveaway.** Where a fault is discoverable by silence, the
   world also contains at least one benign quiet device, so `silence` returns
   more than one row.

**Why:** The build prompt, section 10, 2026-08-15.

**How to apply:** Invariants 3 and 5 do the heavy lifting, and 3 is the one most
likely to be quietly violated by a new fault type. Never port the generator to
Python to test it: a second implementation drifts. `opts.noFaults` and
`opts.noHerrings` ship in the production code rather than only in the harness,
because invariant 1 is the check most likely to break silently.

---

## 3. Share codes

| Form | Meaning |
| --- | --- |
| `FH1-<M1><M2><SEED7>` | A playable environment. Nine-character body. |
| `FHO-<M1><M2>` | Assignment code. Settings, no seed, so every student gets their own environment under identical parameters. |
| `FH4-<PACKED><M1><M2><NONCE>` | Pinned fault. |
| `FHC-<B9><C10><G1><K2>` | Completion code (P7): a finished set of cases, read by the faculty board. Never opens an environment. |
| `#auth=` | URL-safe base64 of an authored environment JSON. |

The two mode chars pack, in this order:

```
idx = ((((scaleIdx*3 + familyIdx)*3 + faultCountIdx)*3 + transportIdx)*2 + hintsBit)*2 + assignBit
idx += 540 when Cases is on
```

`scaleIdx` 0 to 4 (Single to Firehose), `familyIdx` 0 to 2 (infra, security,
mixed), `faultCountIdx` 0 to 2 (one, two, two with one a diversion),
`transportIdx` 0 to 2 (clean, realistic, hostile), `hintsBit`, `assignBit`,
and since 2026-10-09 the Cases mode (P1), added in the spare range on top of
the old index rather than as a new low bit, so every code minted before it
still means exactly what it meant. Range 0 to 1079 in two base36 characters,
leaving 216 reserved values.

### An out-of-range mode index is rejected, never clamped

**Why:** Ported from `nightshift/src/codes.js:70-72`, which rejects a tier index
beyond the shipped table rather than clamping it.

**How to apply:** A code minted by a future version that added a tier must
fail to load rather than quietly play at the wrong tier. A code that
misdescribes its own world is worse than no code at all.

### `resolveLoadCode(raw)` is the only entry point

Wired to the boot hash, `hashchange`, the footer code box, the menu Load
prompt and the Today's Environment row.

**Why:** The build prompt, section 12, and the same contract in Hostbound,
DigSite, and Nightshift.

**How to apply:** `FHO_RE` stays out of `CODE_RE`, so an assignment code can
never reach the generator. Resolving an `FHO-` code sets the settings globals as
a side effect and mints a fresh `FH1-` that takes over `location.hash`, so a
student's own reloads reproduce their own environment.

### A completion code carries the marks, never the work (P7)

The hand-in report's **Completion** line holds one code a faculty board
reads: the environment's nine character body, the five cases at two base36
places each (`solved + 2*onPar + 4*misses + 16*min(queries, 80)`, at most
1295), the badges as a four bit mask, and two check characters.
`cases.completionCode` writes it; `cases.readCompletion` is the only reader.

**Why:** User decision, 2026-10-09, choosing a one-line code that faculty
paste over whole reports pasted into the board ("2, then build P7").

**How to apply:**

- **The check is ISO/IEC 7064's pure system with modulus 1271 and radix 36**,
  not a hash. 1271 is 31 times 41, and no difference between two base36
  digits, nor 36, nor 35, shares a factor with it, so every single mistyped
  character and every swap of two neighbours is refused; `t_cases.js` tries
  every one. A truncated hash (FNV-1a mod 1296 was the first draft) lets
  about one change in 1,300 through.
- **It catches typing, not forgery.** The arithmetic is in a public file, so
  a student can mint a perfect code. The P7 row accepted that from the start:
  the board is practice, never a grade, and every guide says so. Do not add
  a secret to the check; it would only make the arithmetic look like security.
- **Contradictions are refused as edited**: on par but not solved, solved
  after three misses, Clean Run with a miss, a clean set without Clean Run,
  or an environment without Cases. Each refusal has a reason the board
  prints.
- **Queries stop counting at 80 a case**, and a code at the cap says so, so
  the board shows `80+` rather than a wrong number.
- **A change of format takes a new prefix**, never a new meaning for `FHC-`,
  so a code handed in this term still reads next term.

### Today's environment is one code per local date (P5)

**Today's Environment**, the menu row under New Environment, opens
`codes.dailyCode()`: the local date as `YYYYMMDD` through three bijective
rounds as the seed, at the current settings. The Share card names it
("Today's environment at these settings is ...") or says the one on screen is
it.

**Why:** User direction, 2026-10-09: "build P5", step 5 of the gamification
plan. Hostbound's "Today's network" (its U8) is the model: a class talks about
one environment without anybody passing a code around.

**How to apply:**

- **The settings are part of it.** The date fixes the seed body only; the mode
  chars are whatever is set, so Campus with Cases on and with Cases off are two
  codes over one world, and another tier is another world. The Share card says
  so, because a student on other settings will otherwise insist they opened
  today's.
- **It resumes**, unlike Hostbound's, which saves nothing for its daily
  network because a run there races a clock that a closed tab would pause.
  Firehose has no clock to race, and U15's direction is that a refresh never
  restarts the work. Revisit this if a clock lands (U5) and a daily race is
  wanted.
- **A second press while on it does not rebuild.** Opening the code on screen
  would rebuild it and then offer to resume the work just saved, so the row
  says the student is already there.
- **Two dates never share an environment.** The mix was Hostbound's
  `dailySeed`, whose multipliers come from the value being mixed, so it is not
  one to one: the new harness found seventy pairs of days in 2026 to 2028 with
  one seed (3 February and 9 June 2026, for one). It is now `rng.mix`'s three
  avalanche rounds, each a bijection on 32 bits. Nothing had exposed the old
  daily code, so no code anybody holds changed. Keep any replacement one to
  one; `t_world.js` checks three years of dates.
- **Nothing is stored and nothing marks a code as daily.** Today's code is an
  ordinary `FH1-` code that changes at local midnight by the computer's clock;
  `dailyCode(d)` takes a date only so the harness can name one.
- **Tested** by `testing/t_world.js` (one code all day at the current
  settings, the next day another, three years of days all distinct, Cases off
  another code over the same world, another tier the same seed body and
  another world) and `testing/daily.py` (the row, the second press, the Share
  card both ways, a refresh resuming the day's work, Cases keeping it today's,
  another tier).

---

## 4. Grading

Sandbox is the default: no clock, no score, no finding form. An `FHO-` or `FH4-`
code, or the menu, switches on assignment mode.

The finding form asks for the root cause device, the fault class from a fixed
list, the **stated** time of the earliest evidence line, the affected devices,
and pinned evidence of which at least one line must come from a device other
than the root cause.

### Four scoreboard values, never collapsed into one

1. **Root cause.** Correct device and correct fault class, reported separately.
2. **Scope.** Affected devices found, missed, and over-claimed, with
   over-claiming its own number.
3. **Timeline.** First-occurrence accuracy against tolerance, and whether the
   student used stated or arrival time.
4. **Method.** How many distinct devices the evidence spans, and whether the
   earliest available evidence line was found.

**Why:** The build prompt, section 13, and the SubAtlas rule it cites.

**How to apply:** Collapsing them into a percentage destroys precisely the
information the student needs. Naming the right box and the wrong mechanism is a
different error from the reverse, so those two stay separate inside value 1 as
well. Grading is entirely client side, so there is no answer key to distribute.

---

## 5. Conventions resolved once

Places where the siblings disagree with each other or with the standard.
Deciding here is cheaper than rediscovering it twice.

### Dispatch: `data-action` for verbs, purpose-named attributes for selection

One delegated listener per static container, bound once to an element that
`index.html` declares and JavaScript never replaces.

**Why:** ENE and `w:\tools\CLAUDE.md` mandate `data-action="verb-noun"`.
Nightshift has no `data-action` at all and uses `data-act` plus `data-row`,
`data-tab`, `data-alert`. The delegation rule is Nightshift's, stated at
`nightshift/src/ui.js:423-428`: "Nothing here re-binds on repaint, so a repaint
can never leak listeners."

**How to apply:** Buttons carry `data-action`. Rows and tabs carry
`data-row`, `data-device`, `data-tab`. Never attach a handler to an element the
renderer will replace; attach to its container and use `closest`.

### Theming is token-only, on `body.dark`

One `:root` block declares every colour, font, and dimension under the five
comment headings Brand, Surfaces, State, Type, Layout. **One `body.dark` block
re-declares those same properties and nothing else.** Responsive breakpoints
re-declare tokens rather than rewriting rules. JavaScript resolves `auto`
through `matchMedia` and toggles the class.

**Why:** `w:\tools\CLAUDE.md` mandates it and quotes ENE's `isDarkActive()` as
the model. User confirmed 2026-08-15 when asked, choosing it over Nightshift's
`html[data-theme]` approach.

**How to apply:** The advantage being bought is that the dark palette is written
**once**. Nightshift and the portal theme on `html[data-theme]` and consequently
declare every dark token twice, once for `[data-theme="dark"]` and again inside
a `prefers-color-scheme` media query for `[data-theme="auto"]`, where the two
can drift. Targeted `body.dark .thing` overrides are a last resort; ENE has
about 16 across 4,300 lines and almost all are SVG fill or stroke. If you are
writing the seventeenth, the value wants to be a token.

Two such tokens exist now: `--fh-accent-ink` (the accent used as text) and
`--fh-on-accent` (text on an accent fill). `.fh-btn` moved onto them on
2026-10-06 because its `body.dark .fh-btn` override also outranked
`.fh-btn:hover`, so in dark mode a hovered Run, New or Add turned its label the
same green as its fill and the label vanished. The same trap hid the query
error's fix button and an `.on` toggle such as follow; both moved onto the
tokens the same day, on request. A dark override written to recolour a
control's idle state will outrank its `:hover` too, which is the reason to
reach for a token instead. Measured after: 7.9:1 on every dark hover that
had been 1.0:1, and the dark `.on` toggle went from 2.3:1 to 7.9:1 because
`--fh-on-accent` replaced white on the lifted green.

### Light is the default theme

A first visit, and any visit after Clear Local Data, opens in Light whatever
the operating system prefers. Auto and Dark are a press of Dark Mode away and
are remembered once chosen.

**Why:** User direction, 2026-10-07: "default theme is light". Nightshift and
gHost Build already default to Light; Firehose had defaulted to Auto, so a
student on a dark operating system met Firehose dark and Nightshift light.

**How to apply:** `menu.js` falls back to `light` everywhere a theme is
unknown, and the preference is written only by `setTheme`, never on load.
That second half is why a stored `auto` is honoured here, where Nightshift
reads one as unset: Nightshift wrote its preference back on every load before
its own switch, so its stored `auto` recorded nothing anybody chose, and
Firehose never did. The cycle stays the house order (auto to dark to light),
so from Light a press goes to Auto first, as it does in Nightshift.

### A refresh offers to resume; the world is never saved

A refresh, a closed tab or a crash used to lose the work on top of an
environment. Now the work is kept per code in `firehose.resume.<CODE>`, and
opening that code again puts up a locked card, **Resume** or **Start fresh**.
Hostbound's P4 is the model, and `src/resume.js` follows it field for field.

**Why:** User direction, 2026-10-07: "much like the changes to hostbound that
saved information locally I want to make that change to Nightshift and
firehose so that a refresh of the browser doesn't restart the exercise."

**How to apply:**

- **Progress, never the world.** The code rebuilds the world byte-identically,
  so a snapshot holds only what a student did: the query that last ran and an
  unsubmitted draft, the history, the device filter, the selected device and
  message, the screen, the view and format toggles, follow, the tab and pane,
  the dashboard range, search and open tables, the splitter widths and the
  three scroll positions. The query is run again on Resume, never restored
  from a saved result.
- **One gate.** `resume.vet` is the only reader and is type-restricted: a
  wrong version, another code, another world (`model.fingerprint`, so a
  generator change retires every old snapshot by itself), a row past the end,
  a host not in the inventory or any malformed field discards the key. It
  builds a clean copy field by field, so nothing unknown survives.
- **Default elision.** `pack` writes only what differs from a fresh
  environment and writes nothing when there is no progress: a query, a draft,
  a device filter, a selection or leaving the dashboard. The history (which
  carries between environments within a visit) and the layout ride along but
  never trigger a save, so a refresh after moving a splitter offers nothing.
- **Read at save time.** `app.js` saves 400 ms after any click, keystroke,
  scroll or drag and at once on `pagehide` or a hidden tab, reading the state
  as it stands through `ui.snapshot()`. No handler reports a change, so a path
  added later is covered without anyone remembering to.
- **Offered, never applied silently**, and nothing is saved while the card is
  up, so leaving then keeps the snapshot. The welcome card never covers it.
  Opening another code saves the one being left.
- **Cap 5**, oldest pruned, only `firehose.resume.*` keys ever counted or
  removed, because the origin is shared with every sibling.
- **The Firefox reset leaves snapshots alone.** It still clears the four
  preference keys, so the page opens at its defaults, which is what the house
  rule asks; the snapshot is a choice offered on top, never applied. Bashquest
  draws the same line for its resume records. Clearing them on a Firefox
  reload would make the feature not exist there.
- **Clear Local Data forgets every snapshot** and stops saving until another
  environment opens, or the click that cleared would write the screen
  straight back.
- **A new per-environment field** goes into `resume.pack`, `resume.vet` and
  `ui.restore` together, or it silently resets on Resume, and a format change
  bumps `resume.VER`. Assignment mode (A2) decides in `app.resumeAllowed`
  which runs may resume, and **an assignment's clock keeps running while
  the page is closed or hidden** (user, 2026-10-07: "assignments should keep
  running like hostbound"), as Hostbound's P5 and Nightshift's P8 do. Firehose
  has no clock yet, so this lands with U5 and A2.
- **Tested** by `testing/t_resume.js` (the gate, elision, the cap, the pause)
  and `testing/resume.py` (real reloads over `file://` and HTTP, Resume,
  Start fresh, a draft, two environments, a tampered fingerprint, Clear Local
  Data, and a Firefox user agent).

**Superseded rule (history, 2026-08-15 to 2026-10-07):** "Persistence is
limited to theme, high-visibility, faculty passphrase, and the first-run
welcome flag. Environment state is never persisted", and under Rejected,
"Persisting environment progress. Reopening a code starts fresh." Reversed by
the direction above.

### Cases are questions the engine proves

Cases is a mode: five questions about the environment on screen, one per
skill, in order (Find with a quoted phrase, Count with a filter and an hour,
Rank with `count by`, Timeline with `first` or `last`, Absence with
`silence`). A **Cases** button in the toolbar opens a side panel; the student
answers in it and works in the ordinary query box. `src/cases.js` generates
and draws them; `ui.js` holds their state.

**Why:** User direction, 2026-10-09: build steps 1 and 2 of the gamification
plan (TODO P1 and P2), with four decisions: the toolbar button opening a side
panel, Cases as a mode rather than always on, three tries then a reveal plus a
**Show me** that costs the par mark, and (for P3) the next tier's code handed
over when every case is solved.

**How to apply:**

- **A mode in the code.** The mode chars carry it in the spare range, 540 on
  top of the old index, so every code minted before Cases means what it always
  meant and a Cases code is the same settings 540 higher (section 3). An
  `FHO-` code carries it too, so a posted assignment can switch Cases on for
  the class. Turning it on or off from the menu re-stamps the code through
  `app.recode` without rebuilding, because `seedFromCode` strips the mode
  chars and the world cannot change; the saved work follows the new code.
- **Generated, never written.** Each skill draws from `rng.STREAM.cases`
  mixed with its own index, after the world is built, so a new variant for one
  skill cannot reshuffle another, the world never reads the stream, and a
  class holding one code gets the same five. Candidates are shuffled once and
  walked; checking one draws nothing.
- **Every answer is proved.** `cases.js` counts each answer by a direct scan;
  `testing/t_cases.js` runs every reference query through the engine, at every
  tier over six seeds, and fails on any difference, the arrangement that holds
  the dashboard to its printed searches. Computing the answer by running the
  query would make that check prove nothing.
- **The dashboard never answers a case.** Count is scoped to a site or role
  and an hour (notices, not warnings, when there is nothing to scope by), Rank
  to warnings by role or tagged apps in a two hour span or the busiest device
  in one, Timeline skips a last error the Latest errors card shows, and
  Absence never uses the 30 minute silence. The harness checks that no
  reference query is one the dashboard prints, at any range.
- **Answers a student would type.** Hosts and apps in any case, counts with or
  without commas, times as `h:mm` or `hh:mm(:ss)`. A blank or malformed answer
  explains the form and is not a miss; three misses reveal the case.
- **Single tier asks when, not which.** With one device, "which device logged
  this line" answers itself, so Find asks for the time instead.
- **Par (P2) is queries.** Every case's par is the fewest queries that answer
  it (one, so far). Every query run while a case is the open one counts toward
  it, except the same text twice in a row and a finished case's chip, which
  runs its reference query uncounted. Cases open in order so a query always
  belongs to exactly one case.
- **Marks side by side, never a score.** Each case reads On par, +N over par,
  with its misses, or Revealed; the completion card lists Solved, On par,
  Misses and Revealed separately, and says Clean run when all five are solved
  on par with no misses. Section 1 rejects a single collapsed score.
- **The ladder (P3): only solved cases count** (user, 2026-10-09: "no, only
  solved cases count"). Five solved, misses allowed, hand over the code for an
  environment one tier up with Cases on and every other setting kept, seeded
  from this world on the cases stream so the same code always leads to the
  same next code and a class on one code climbs together. At Firehose tier it
  hands over another environment at the top. Nothing is stored: the
  progression is the codes, as in Hostbound's cipher ladder. A revealed case
  shows its answer, so it earns nothing, and the card tells the student to
  press New for a fresh environment at the tier. Start fresh on the resume
  card does reset the cases of an environment whose answers a student has
  already seen, so the ladder is motivation rather than a credential, the same
  caveat P7 carries for the faculty board.
- **Badges (P4) are read from the queries, and shown only when all five are
  done**, never mid-case, so a badge can never point at an answer. Each case
  records the text of every query that counted toward it (`qs`, at most 100).
  **Pivot**: a host, address or app from one query's result used as a filter
  in the next; the earlier query is run again to see what it returned, and a
  value the case's question already named does not count. **Absence Is
  Evidence**: a case solved (not revealed) with the student's own `gap` or
  `silence`; the finished-case chip never counts, so it cannot be farmed.
  **Prefix Thinking**: a `src` filter on a prefix. **Clean Run**: all five on
  par with no misses and nothing revealed. The card lists what was earned with
  why, queries in code, and the rest with how to earn them. Worked out once
  per finished set (`ui.caseBadges` memoizes), because Pivot runs queries.
- **The hand-in report (P6) is the completion card as text.** A **Hand-in
  report** button, last on the card and only there, opens a wide modal with
  `cases.report`'s lines in a read-only box, a **Copy** button (the clipboard
  API, falling back to selecting the text and saying how to copy it) and a
  **Download .txt** link on a `data:` URI, after Hostbound's run report; all
  three work from `file://`. The report holds the code, the company, when it
  was made, the four marks, the badges and the next tier's code or why there
  is none, then every case with its question (and the log line it quotes), the
  answer, its mark, each query that counted toward it and the query that finds
  it, then the badges with their reasons. It is a report, not proof: the text
  can be edited, and what makes it checkable is the code at its top, which
  builds the same five cases, and the queries, which can be run again. Nothing
  new is stored; it is drawn from the progress the snapshot already keeps.
- **Progress rides in the resume snapshot** (U15): each case's state, queries
  and misses, and whether the panel was closed. `resume.vet` refuses a
  snapshot with the wrong number of cases, an unknown state, more than three
  misses, or an open case before a finished one.
- **The panel is a fixed sibling under the toolbar**, like the drawer and the
  builder. Open, it takes `--fh-cases-w` off the panes and the dashboard on a
  wide window and lies over them below 1100px. High Visibility widens it.
- **Tested** by `testing/t_cases.js` (the engine agrees with every answer,
  determinism, a byte-identical world with Cases on, no dashboard query, the
  checker, the marks, the ladder's code and that a revealed case earns
  nothing, each badge earned and not, the hand-in report line by line) and
  the completion code (P7: read back, every single change and swap refused,
  each contradiction refused, the cap, the report's Completion line) and
  `testing/cases.py` (the real page: the menu toggle and the code, a blank and
  a wrong answer, par counting, Show me, three misses, the completion card,
  the hand-in report with its download and Copy, a refresh resuming the cases
  and a closed panel, the mode off, an `FHO-` code, a full solve at Small
  climbing to Campus, a full solve at Firehose staying at the top, a narrow
  window).

### The faculty board reads completion codes, one mark at a time

**Faculty Board**, under Share in the menu, is a wide modal behind the
faculty passphrase: a box for students' completion codes, one per line, and
under it a table with a row a student, a column a mark (Solved, On par,
Misses, Revealed, Queries, Badges) plus the student, the tier and the
environment. `src/board.js` reads the paste and draws the table; `menu.js`
holds the gate, the paste and the sort.

**Why:** User direction, 2026-10-09, building TODO P7 as planned: "Faculty
paste students' completion codes into a panel behind the faculty passphrase
and sort by any one mark."

**How to apply:**

- **One mark at a time, never a score.** Every column sorts on its own (the
  good end first: most solved, fewest misses) and a second press reverses it;
  ties go by name, then line. Nothing adds two marks together, section 1's
  rule, and `t_board.js` fails on a column named score, total or points.
- **The gate is Nightshift's, word and rule**: the passphrase `mcclure`, asked
  by a prompt that shows Nightshift's hint, kept in `firehose.faculty` with an
  in-memory mirror for a `file://` page whose storage throws. Soft on purpose:
  it gates the board, never play, and a student who finds it sees a board of
  codes they would have to be handed. The guides do not print it, as
  Nightshift's do not. The Firefox reset clears it with the other three
  preference keys, and Clear Local Data locks it again.
- **Nothing pasted is stored.** The paste and the sort live in `menu.js` for
  the visit, so closing the board or opening a student's environment and
  coming back keeps them, and a refresh forgets them. Students' names and
  marks never reach `localStorage`; `board.py` checks.
- **A line is a code and a label.** The first `FHC-` code on a line is read,
  and the rest of the line, less every code on it, the report's
  `Completion :` lead and the separators around it, names the row, so a
  spreadsheet's name and code columns paste straight in. A line with no code
  is skipped and counted. A mistyped or edited code, something that only looks
  like a code, two codes on a line and one code handed in twice are each
  listed with the line number and the reason; the duplicate's row still
  shows, because two students with one code is the thing to see.
- **Open** on a row opens that student's environment with Cases on, so the
  work can be checked against the questions they were given.
- **Download .csv** is the board as sorted. A cell a spreadsheet would run as
  a formula (`=`, `+`, `-`, `@`) opens with an apostrophe, because a label is
  whatever was on the pasted line.
- **Tested** by `testing/t_board.js` (reading a paste: labels, the skipped
  line and every kind of problem; every column sorted both ways; the CSV's
  quoting and formula guard; the table as drawn) and `testing/board.py` (the
  real page: a Completion line taken from a real report, the row under Share,
  a wrong passphrase, the right one in any case, a paste read as typed,
  sorting and reversing, reopening with the paste kept and no second prompt,
  Open, a refresh keeping the unlock and forgetting the paste, and Clear Local
  Data locking it).

### The hamburger drawer is ENE's, and its submenus pop out to the left

The main menu is a body-level `.dropdown-drawer` positioned against the
hamburger at open time, not a child of the toolbar: a light panel with a 2px
green border, bold `.drawer-item` rows, uppercase `.drawer-section` headings
separated by hairlines, `.drawer-toggle-state` pills carrying the state, and a
red `.drawer-item-danger` row. The hamburger itself is `.btn-tertiary`,
bordered in Putnam at normal weight rather than in green.

**The drawer hangs below the toolbar; a submenu opens to its LEFT, level with
the row that spawned it.** ENE's positioning is copied number for number:
drawer at `button.bottom + 4` and `right: 16px`; submenu at
`right = innerWidth - parentRow.left + 6` and `top = parentRow.top`, lifted
only when it would otherwise run off the bottom of the window.

The rows are ordered the way ENE orders its drawer: **actions first**
(New Environment, Today's Environment, Tier, Cases, Load Code), then a single
`Share` section heading over Share This Environment and the Faculty Board
(P7), the board there because it is the other half of sharing,
then a **Settings** submenu holding the display preferences with the
destructive row last, then a **Docs** submenu holding everything there is to
read (Getting Started, Query Reference, and a new-tab link per guide plus the
docs index), then About. The principle is that a menu is read top to bottom by
somebody who already knows what they want, so things done often sit above
things read once, and About is the last row.

**One place this differs from ENE, on instruction.** ENE keeps its Dark Mode
toggle at the top level; here the display preferences and Clear Local Data are
inside Settings. Docs is Nightshift's flyout: user direction, 2026-10-07, "Move
all Documentation to a Docs sub menu entry. Like Nightshift." The guides are
real `<a target="_blank">` rows, which a popup blocker never catches the way it
can catch a scripted `window.open` from `file://`, so the old modal fallback
for a blocked Documentation tab went with the row it served.

**Superseded rule (history, 2026-08-15):** Getting Started, Query Reference,
Documentation and About were top-level rows, "because a submenu that exists
only to hold three links is a click in front of the two things a new student
most needs to find." Reversed 2026-10-07 by the instruction above; Getting
Started is still the first thing a new student sees, because it opens by itself
on first use.

**Why:** User instruction, 2026-08-15, over four messages: "make main menu
visually match ENE main menu", "main menu drawers should pop out to the left
and the open down", "main menu drawers need to open to the left not down"
(twice), and finally "make main menu work same way ENE main menu works."
Class names and measurements come from `w:\ene\styles.css:3746-4015`;
positioning comes from ENE's `toggleHamburgerDrawer` and `positionPopout` in
`w:\ene\app.js` around lines 44238 and 45004.

**Two wrong attempts, and they failed the same way**, which is the part worth
keeping: both solved the horizontal question and let the vertical one fall out
of it. Anchoring the drawer's top to the BUTTON put it at y=8 over the toolbar.
Top-aligning every submenu to the DRAWER detached it from the row it came from,
so clicking Tier (then labelled Scale) opened a panel nowhere near it. **The
two axes are
separate decisions.** Horizontally a submenu opens left because that is the
side with room; vertically it starts at its parent row because it is a
continuation of that row.

The lesson for next time: when an instruction about direction is repeated
unchanged, stop re-reading the words and go read the code being pointed at.

**How to apply:** Three mechanics are load-bearing and were all learned from
ENE rather than invented.

- **The drawer is a body-level sibling.** Nested in the toolbar it would be
  clipped by the header and would inherit its stacking context.
- **The popout is `position: fixed`**, with its `top` and `right` written by
  JavaScript from its **parent row's** `getBoundingClientRect()`. The drawer
  scrolls, and `overflow-y: auto` implicitly clips `overflow-x` too, so an
  absolutely positioned popout would be cut off at the drawer's edge.
- **A long submenu is shifted up, never off.** Its height is already capped by
  the stylesheet, so a list taller than the viewport pins near the top and
  scrolls inside itself. Without the shift, a fixed-position popout anchored
  partway down the drawer pushes its lower rows below the viewport where
  scrolling cannot reach them. ENE hit this and documented it.
- **Two additions ENE does not have**, both small and both safety nets. The
  drawer's top is floored at the toolbar's own bottom, because ENE's
  `button.bottom + 4` lands a few pixels inside a taller bar and clips the
  green rule along its edge. And a submenu with no room on the left flips to
  the drawer's right rather than going off the edge, which only fires on a
  window too narrow to hold both panels.
- **The popout is a SIBLING of its parent row, not a child of it**, and this
  is the one place Firehose deliberately departs from ENE's markup. ENE nests
  the submenu inside the parent `<button>`, which is invalid (a button may not
  contain buttons) and is only survivable because the DOM is built through
  `createElement` rather than parsed from markup. It also shadowed the click
  dispatch: a row inside a submenu has the parent's `data-popout` as an
  ancestor, so `closest('[data-popout]')` matched the container before
  `closest('[data-act]')` ever saw the row, and clicking Dark Mode silently
  collapsed the submenu instead of changing the theme. Nothing is lost by
  unnesting, because a `position: fixed` popout never needed to be a
  descendant to be placed. Visibility rides `.is-open` on the popout itself.
- **A toggle leaves the drawer open**, so several preferences can be set in one
  visit and the pill updates under the cursor. High Visibility resizes the
  type and therefore the drawer, so reposition the open popout afterwards or
  it drifts away from its parent row.
- **`.drawer-item[hidden]` needs an explicit rule.** The class selector's
  `display: block` beats the user agent's `[hidden]` rule at equal specificity,
  so without it the HTML `hidden` attribute does nothing on a menu row. ENE
  records the same trap after being bitten by it.

Firehose deliberately does **not** use `iz.css`'s `.ect-nav-menu`, which is a
dark green panel of links. The shared sheet is still linked for the brand
palette. Do not reintroduce the link-panel styling on this menu.

### The toolbar's shared controls match Nightshift's

Where the two toolbars carry the same kind of control, Firehose's is built to
Nightshift's measurements: the bar (`0 16px`, 46px plus the 2px rule, so 48px
here where boxes are border-box), the 24px brand mark, brand text at 1.4 times
the type size, the code box (outlined 2px at 6px radius, the label inside the
border, a transparent 14ch mono input), the outlined buttons (Dashboard,
Company Info and End shift there; Dashboard, Company Info and New here: 2px,
6px radius, `6px 14px`, bold), and the hamburger (Putnam on light, muted ink on
dark, 1.25rem). Code box and buttons share one height, `--fh-tb-h`,
Nightshift's `--ns-tb-h` formula, and one side padding, `--fh-tb-pad-x`.
Company Info shortens to Info below 600px, as Nightshift's does at its own
narrow width.

The received-count readout pill that stood beside the code box was removed on
2026-10-07 (user: "Remove "X received" box from title bar"); the dashboard's
Messages received tile and the Collector pane's own meta carry the count.
Toolbar hovers are Nightshift's too: a Sycamore wash on light, the accent
filled on dark. Below 720px the code box drops its visible label, as
Nightshift's does.

**Why:** User instruction, 2026-10-07: "I want the Firehose top bar to match
the Nightshift top bar in theme and overlapping layout", clarified as "overlapping
as in they have some of the same option buttons". The controls in common are
what match; each app keeps its own content (Nightshift's speed pills and
pulldowns, Firehose's tier readout and window pill) and its own narrow-screen
behaviour.

**How to apply:** Measured, not eyeballed: every listed property was compared
as computed style against the live Nightshift page in both themes and matches,
except the dark hover text (`--fh-on-accent` `#0b1a14` against Nightshift's
`#06120e`) and the dark hamburger hover, which uses Firehose's brighter dark
Marigold. New colour differences between themes go through the four toolbar
tokens (`--fh-tb-hover`, `--fh-tb-hover-ink`, `--fh-tertiary-hover`,
`--fh-tertiary-ink`) rather than `body.dark` overrides. The code input is
`content-box` on purpose: under this sheet's border-box default its padding
came out of the 14ch and clipped the last character of a code. If Nightshift's
bar changes, re-measure rather than copy by eye.

### On a phone the toolbar gives way, never the page

Below 600px New leaves the bar; below 480px Company Info and the brand go
too, the buttons and the hamburger narrow from 14px to 10px of side padding
through `--fh-tb-pad-x`, and the code box takes whatever is left of the row.
Nothing is lost: New Environment is the drawer's first row and Company and
Network is in Docs. Above 600px the bar is exactly what it was. High
Visibility takes the same three steps at wider windows: the code label at
760px rather than 720, New and Info at 700 rather than 600, and the phone bar
at 560 rather than 480.

**Why:** Measured 2026-10-09 (user: the toolbar "overflows the page at phone
widths"): the tools were a fixed 391px, 460 with the Cases button, so at
375px and 390px the bar ended at 419px, the hamburger was clipped and the
page scrolled sideways. With Cases the overflow ran up to 552px, and to 567px
the bar ate the right gutter. High Visibility followed the same day (user:
"fix the High Visibility overflow too"): with Cases on it still overflowed at
485 to 515px and 605 to 665px.

**How to apply:**

- **A control added to the bar is measured at 320px with Cases on**, on the
  Collector screen, whose button label is the wider one. If it does not fit,
  it gets a drawer row first and then leaves the bar on a phone, the way New
  and Company Info do; a control with no row in the drawer cannot leave.
- **The code box is the one control that shrinks.** It shows the whole code
  at 360px and up in every combination; at 320px with Cases on it shows nine
  or ten of thirteen characters and scrolls the rest inside its own box,
  rather than push the hamburger off the screen.
- **High Visibility has its own steps, measured, not scaled.** Its 17px type
  makes every control about two fifths wider: the full bar needs 682px with
  Cases on the Collector screen, 722 with the code label, and 535 once New
  and Info have gone. A media query cannot ask for `html.fh-hivis`, so the
  three blocks repeat the rules under that class at 760, 700 and 560px. A
  control added to the bar is measured in High Visibility too, and moves
  these steps if it needs to. The code shows whole from 420px up with Cases
  on and from 360px without; at 320px with Cases on the Collector screen the
  box has room for only two or three characters and scrolls the rest.
- **Tested** by `testing/toolbar.py`: the page is exactly as wide as the
  window, every control inside it and the hamburger on its 16px gutter, at
  widths on either side of every step in both modes, from 320px to 1400px, on
  both screens, Cases on and off, light and dark, with each step, the label,
  the padding and the whole code checked where they should be, and the wide
  layout held to what it was. Run against the bar as it stood before U17, it
  found the page wider than the window in 142 of its 312 sweeps (50 normal,
  92 in High Visibility). A 1px sweep from 320px to 1700px in both modes
  found nothing left on the toolbar.

### The dashboard opens every environment, and every panel is a search

`src/dash.js` draws a SIEM-style dashboard in the panes' place, and every
environment opens on it. The toolbar's first button names where a press goes:
Collector from the dashboard, Dashboard from the panes. Since U16 it is laid
out like Wazuh's: Dashboard and Events tabs, a search row (the search box, a
time picker and Update) over a row of filter pills with **+ Add filter**, a
strip of six large counters, then titled panels with their legends on the
right: messages by severity over time beside a top apps donut and a volume by
role donut, errors and worse by host over time beside the severity bars,
authentication failures by host, log source health, volume by site, and a
latest alerts table last.

**Why:** User direction, 2026-10-07: "add a dashboard that will be the default
page that loads", pointing at Google SecOps, Splunk Enterprise Security and
CyberSilo for what a SIEM dashboard holds. Those references agree on the shape
(key indicators on top, volume and severity over time, top-N breakdowns,
source health) and, in Chronicle's and Splunk's case, on every widget being a
query you can open. That last property is what keeps a dashboard from undoing
the lesson: it shows the language rather than replacing it. Then 2026-10-09:
"I want to update the dashboard for Firehose to look more like. Wazuh's
dashboard", with the user choosing the layout plus a search bar over a layout
alone, and the Izzy brand colours over Wazuh's blue.

**The search is text, and the pills are that text.** Wazuh keeps its filter
pills apart from its query. Here each pill is one top-level term of the
dashboard search, read by `dash.splitTerms` with the real tokenizer (an `or`
at the top level makes the whole search one pill), so removing a pill removes
exactly those words and the box always says what is applied. Pressing a
legend entry, a donut segment, a severity bar, a site, a host link or a column
**writes a term** into the search, never a hidden filter: the filter
builder's rule, and **+ Add filter** is that builder pointed at the dashboard
box. A term already there is not added twice. A column writes
`between hh:mm hh:mm`, and a window replaces the one already in the search,
so the picker then reads Custom; choosing a preset takes the written window
back out.

**The dashboard search filters; it never stages.** A pipe is refused with
"the dashboard search filters, and stages run in the Collector", and a `by`
clock is refused too, because each panel already brings its own stage. A
refused search keeps its text in the box with the reason under it, and the
panels keep the last search that worked. Events and every counter open the
Collector on the dashboard search plus their own terms.

**How to apply:**

- **Every number is a search's answer, and proved so.** Each panel prints its
  query at its foot and opens it in the collector from there or from its
  corner, by writing it into the box and running it, exactly as if typed. A
  panel's query is `dash.compose`: the dashboard search first, then the
  panel's own terms, then the window, then its stage. `dash.js` counts in one
  pass over the scoped rows for speed; `testing/t_dash.js` runs every printed
  query through the engine at every preset and under eight searches (among
  them a site, a regex, an `or`, `app=""`, a `between` and a `not` with a
  `since`) and fails on any difference, down to each column of each band and
  host. A new panel ships with its query and its line in that harness, or not
  at all.
  `testing/dashboard.py` presses everything a student can in a real page and
  checks the pills and printed searches as text.
- **Columns are wall-clock bins with `[from, to)` edges**, the same edges
  `between hh:mm hh:mm` uses, so a column's drill down returns exactly its
  count, and `| rate Nm` buckets the same way. Bins are whole minutes; an
  unaligned window would break that, and the per-column check in the harness
  would catch it.
- **Untagged messages are a group**, `(no app tag)`, opened with `app=""`,
  because the printed `count by app` counts them. The harness caught the
  panel leaving them out and disagreeing with its own search.
- **Reads only the received stream and the inventory.** Nothing in
  `dash.js` may read the truth array, a fault, a herring or an answer key. The
  host-level panels (errors by host, auth failures by host) are each one help
  card example away today; **review them when the fault library lands**, as
  Nightshift kept host rankings off its dashboard because they pointed at the
  incident. The quiet-devices tile is a count that opens `| silence 30m`; it
  names nobody, and invariant 7 keeps benign quiet devices in every world.
- **Colour has a job each, and follows the entity, never its rank.** One
  accent for every single-series mark. The severity histogram stacks four
  bands: err and worse (`--fh-chart-err`) at the baseline and warning
  (`--fh-chart-warn`), the validated pair, then notice and info as neutrals
  (`--fh-chart-notice`, `--fh-chart-info`) so the bad slivers stand out. Apps,
  roles and hosts take five categorical slots in fixed order, Cutler Green,
  Marigold, blue, orange and violet (`--fh-cat-1` to `--fh-cat-5`), plus a
  neutral `--fh-cat-other`; everything past five folds into Other. All of them
  went through the dataviz palette validator on adjacent pairs against this
  sheet's light and dark panels, and the dark set is its own steps, not a
  flip. An entity keeps the slot it was first drawn in while it stays on
  screen (`ui.js` holds the memory per environment as `dashSlots`), so
  narrowing the search never repaints the survivors. The log pane's severity
  colours failed as fills and are not reused. Every chart has a legend, a
  table twin behind its foot's table button (kept open across repaints and
  in the resume snapshot), and hover tooltips.
- **Drawn at the width shown.** `ui.js` draws, measures the chart box and
  redraws once if the width moved, so axis text stays 11px; the model is kept
  per environment, range and search, so a repaint is drawing only. Measured:
  37 ms for the model at Firehose tier, 15 ms with a search, against budgets
  of 400 and 600.
- **The search is kept with the work.** `dashSearch` is in `resume.pack`,
  `resume.vet` and `ui.restore`, and a restored search goes back through
  `dash.scope`, so one this version would refuse is dropped rather than
  applied.
- **Narrow widths.** When the dashboard itself is 1260px wide or less, the
  third-width panels go two to a row and log source health takes the full
  width in three columns. That is a container query on `.fh-dash`, not a
  media query, because the Cases panel (P1) takes 360px off the dashboard on
  a wide window; below 1240px a third is too narrow for a donut and its
  legend side by side (measured). At a 760px window everything is one column,
  the counters go two to a row, and the alerts table scrolls inside its own
  panel.

**Superseded rule (history, 2026-10-07 to 2026-10-09):** "all scoped by one
row of range chips (whole window, 4 hours, 1 hour, 15 minutes)". The chips
became the time picker's presets in U16, and the search scopes every panel
alongside them.

### The company briefing states structure, never behaviour

`src/company.js` is the briefing behind the toolbar's **Company Info** button
and the Docs row **Company and Network**, Nightshift's `infra.js` in Firehose's
terms: the company, a map of how each site's logs reach the collector (through
its relay or straight across), a map of the busiest site from the provider to
the access layer, the address plan, every device role with makers, formats,
facilities and what it logs, transports, wire formats, naming conventions and
service accounts. Generated from the world, so every code gets its own.

**Why:** User direction, 2026-10-07: "Like Nightshift add a Company button that
provides info, maps and details about the company being shown." Nightshift's
rule for its own briefing carries over whole: it says what exists and where,
never a schedule, a change, an owner or anything a red herring is settled by,
because those belong to the context registers where finding them is the work.

**How to apply:**

- **Inventory only.** Everything it shows is already in the device list; it
  only lays it out. `testing/t_company.js` hands it a world whose faults,
  herrings, context registers, collector projection and truth throw when read.
  A new section that needs any of those is a section that does not belong.
- **"What it logs" comes from `baseline.MIX`**, kinds of message per role,
  never rates or times. When a fault or a role adds a message kind, add it
  here only if it is part of normal chatter.
- **Site timezones are shown** because the student guide names the inventory
  as where the timezone trap is settled; the briefing is that record laid out.
  Relays are explained as the one place a message is handled twice, which the
  traps section of the student guide already teaches.
- **The maps wrap to their columns.** Six sites at Firehose tier leave about
  140px a column, so a site's lines are wrapped by character budget and the
  direct label shortens; checked by screenshot at every tier and by the
  harness's no-empty-label and grammar checks ("1 devices" and friends).
- **The collector lives on the management network, `10.<org>.250.10`.** It
  was at `10.<org>.0.10`, which is also the primary site's first device, so
  the briefing (and the Detail pane before it) showed two machines at one
  address. Moved 2026-10-07 on instruction ("fix the collector address"),
  knowing it changed the `Logging to host` line, and so the fingerprint, of
  every environment; nothing was graded yet. Sites stop at `.191.255` and
  every generated neighbour, peer and client address stays inside its
  device's /24, so nothing reaches the top of the /16. Keep it that way: a
  new address generator stays inside a site, and `t_world.js` (G6) fails on
  any line other than `Logging to host` that names the collector.

### Panes resize, and the Collector takes the rest

Two splitters sit in their own grid columns between Devices, Collector and
Detail, ported from Nightshift. Dragging pins Devices and Detail to pixels and
the Collector takes whatever is left, never less than 380px; double-click puts
the stylesheet's split back, and arrow keys move a focused splitter.

**Why:** User direction, 2026-10-07: "Panes should be resizeable."

**How to apply:** The requested widths are remembered and the drawn widths are
fitted to the window, Detail giving way before Devices, so shrinking a window
and growing it back restores the layout. Kept in the resume snapshot with the
rest of the work, never on its own.
Below 800px one pane shows at a time and the splitters are hidden, so nothing
there can be dragged. A `ResizeObserver` on the grid catches zoom and docked
devtools, which fire no window resize.

**The one pane step follows the floors.** The three floors (`DEV_MIN` 180,
`COL_MIN` 380 and `SIDE_MIN` 220 in `ui.js`, the same numbers as the grid's
`minmax` below 1180px), two 6px splitters and 6px of padding a side come to
804px. The step was 760px until U18 (user, 2026-10-09: "switch to one pane
below 800px"), so between 761px and 797px the Collector screen scrolled
sideways; `testing/toolbar.py` found it. From 801px to 803px the panes fit
with the right padding a few pixels short, and nothing scrolls. Raise a floor
and this step moves with it. The dashboard keeps its own one column step at
760px, because it was never too wide.

### The setting is called Tier; the code still says scale

The menu row, the Share card and every guide call the setting **Tier**, the
same word the toolbar readout ("Campus tier") and `model.TIERS` already used.
The identifiers keep the older name: `scaleIdx`, `data-scale`, the popout key
`scale`, `buildScalePopout`, `refreshScale` and the `fh-scale-*` ids.

**Why:** User instruction, 2026-10-07: "Rename "Scale" to Tier". The menu said
Scale while everything around it said tier, so a student met two words for one
setting.

**How to apply:** Anything a person reads says Tier. Leave the identifiers
alone unless the whole set moves in one change: `scaleIdx` is part of the
share-code packing in `codes.js` and `rng.mix`, and every harness mints codes
with it, so a partial rename buys nothing visible and risks a code that no
longer means what it did. History in `TODO.md` Done rows still says Scale where
that was the label at the time.

### The filter builder writes text; it never filters

Each filter box (the device list and the query bar) has a **Builder** button
that opens one shared panel, `src/builder.js`: pick a field, an operator and a
value, or a time window, and Add writes the term into the box. The box is the
only thing that filters. The panel shows the term and the whole box as it will
read before anything is added.

**Why:** User instruction, 2026-10-06: "the filter options in different panes
need a filter builder dropdown helper". Writing text rather than holding a
hidden filter state is what keeps a helper from undoing the tool's purpose: the
query language is the transferable skill, and a builder that filtered on its
own would teach clicking instead. Writing the syntax teaches it by example
every time it is used.

**How to apply:**

- **Never give the builder state of its own that filters.** Anything it can do
  must be expressible in the box, so a new builder field needs grammar first.
- **A term goes ahead of the first top-level pipe**, found with the real
  tokenizer so a pipe inside quotes or a regex is not mistaken for one.
  Appended, `| count by host` plus a host becomes a second group-by field.
- **A time window or clock replaces the one already in the box.** The parser
  keeps whichever it read last, so a second window would silently win while
  the box read as two.
- **Nothing is offered that will not run.** The term alone must parse, and a
  regex and an address are checked the way the engine checks them at run
  time, because the parser only tokenizes both. `t_builder.js` asserts the
  panel and the engine agree.
- **Value lists come from the world**, with counts from the inverted index
  (one subtraction each): only facilities and apps actually present, but all
  eight severities, zeros included, because the ladder is the lesson. Counts
  for role, site and format are devices and say so.
- **The device box grew a grammar to have something to write.** Bare words
  match hostname, role, site or address exactly as the box always did (the
  harness compares against the old filter), and `field=value` narrows on one
  of eight fields, all terms ANDed, with no `or` and no brackets: the query bar
  is where the language lives. A term the box cannot read is skipped and
  explained under the box rather than allowed to empty the list.
- **No `state=quiet` device field, on purpose.** It would answer the question
  `silence` exists to teach. `status` (in service, lab, decommissioned) is
  inventory, and is exactly the record that settles a benign quiet device.
- **The panel is a body-level fixed sibling, like the drawer**, for the
  drawer's reason: inside a pane it would be clipped by the pane's overflow.
  It hangs under the box (and the device box's error line), opens upwards
  when there is more room above, and closes on an outside click, Escape, a
  resize, a pane switch or a new environment. Its width is the
  `--fh-builder-w` token, which High Visibility widens.
- **It never reaches up.** `builder.js` loads before `ui.js` and gets back into
  the application only through the `apply(text, run)` callback `ui.js` hands
  it. Its buttons carry `data-build`, not `data-action`, so the document-level
  dispatcher never sees them; the same reason the drawer uses `data-act`.
- **Option text is padded with no-break spaces.** A browser collapses runs of
  ordinary spaces inside an `<option>`, which ran the field name into its
  description; padded, the mono font lines the columns up.

### About is the standard ECT About box, and Getting Started shows once on first use

About is the standard ECT About box (user direction, 2026-10-07: Nightshift's
About box is the standard for every ECT app, and every other app matches it).
`src/iz-about.js` is a byte-for-byte copy of the canonical file in Nightshift
(`W:\tools\nightshift\src\iz-about.js`, repo OHIO-ECT/nightshift); never edit
the copy here, recopy it when the canonical one changes. It brings its own
overlay, frame, CSS and exits (the icon, Close, the backdrop, Escape), so it
does not use the shared `#fh-modal`. `menu.js` holds the content in `var ABOUT`
and opens it with `showAbout()`, which lazy-loads the script if a cached page
lacks the tag. The text is the old card's: the thesis split into the line under
the name ("Centralized logging and correlation") and the opening sentence ("No
single machine knows what happened."), then the Izzy line with what does and
does not leave the machine. The box reads dark mode from `body.dark` by itself;
`hiVis` and `fontSize` (the `--fh-fs` token) are passed so High Visibility
scales it.

Getting Started opens automatically on first use as **Welcome to Firehose**,
gated on the `firehose.welcome` key, and is the first row of the Docs submenu
ever after. Since 2026-10-07 it follows Nightshift's card (user: "Current
Getting started is bland. See Nightshift for reference."): a hero line with the
thesis, three idea cards (severity runs backwards, two clocks, absence is
evidence), where you start (the Dashboard), the Collector's panes, a numbered
first five minutes, then the tiers, the grammar and the guides folded under
`<details>`. Every example is an inline chip that runs in the Collector, from
over the dashboard as well, because a query run from a card should land where
it runs.

**Why:** User instruction, 2026-08-15: "Create a Getting Started window, show it
upon first use of the app, and list it in the Main menu". The About box was
first matched to DigSite's (2026-08-15, "make about box match DNSDance"); that
shape was retired on 2026-10-07 for the standard box.

**How to apply:** The license sentence is the box's default, "MIT License.",
under "Ohio University, ECT Dept.", which matches the house MIT `LICENSE`; if
the LICENSE ever moves, pass the new short name as `license`. The box carries
the Scripps College and McClure School attribution itself, which this app owes
because it omits the ECT header band. Do not hand-build a second About.

### The docs are ENE-shaped and the tables of contents are audited

`docs/index.html` is a prose overview closing on an `.index-grid` of `.tile`
cards, one per guide, plus a `.tile-secondary` back to the README, which is
ENE's arrangement rather than the bare tile page the umbrella document
describes. The three guides carry a page-header, a hand-maintained `nav.toc`, a
`doc-body` and a page-footer.

**Why:** User instruction, 2026-08-15: "create /docs like ENE".

**How to apply:** Firehose links the **shared** `../../docs.css` and vendors
nothing. ENE keeps a private `docs/docs.css` only because it lives outside
`w:\tools` and cannot reach that path; DigSite and Hostbound vendor copies that
have since drifted from the shared sheet by 1,572 bytes, which is the outcome to
avoid rather than the practice to copy.

**The table of contents is hand-maintained**, and the standard names keeping it
in step as the most-forgotten step in the whole house. Do not eyeball it: a
throwaway Playwright script that walks every `.toc a` href against
`document.getElementById`, and every `.doc-body h2[id]` and `h3[id]` back
against the TOC, settles it in seconds and caught nothing only because it was
run. Delete the script after the run; it is scratch.

Every section describing unbuilt work says so explicitly, and the milestone that
builds it owns updating those sections. `TODO.md` row **D7** carries the list of
places to walk.

### Both boot guards

`app.js` ends with `if (!window.__skipAppInit) document.addEventListener(...)`,
and `boot()` opens with a DOM guard that returns when the app shell is absent.

**Why:** `w:\tools\CLAUDE.md` requires `__skipAppInit` from the first commit and
`scan.py` warns without it. Neither DigSite nor Nightshift ships it; both use a
DOM guard instead, which is what makes `jsrun.py` work.

**How to apply:** Keep both. The first satisfies the standard and the scan; the
second is what lets `testing/jsrun.py` load the real shipped sources into a blank
headless page with no DOM at all and drive the generator directly. That is the
single most valuable structural affordance in the family and it costs one line.

### Never a literal control byte in source

Write `'\u0000'`, not an embedded 0x00.

**Why:** `nightshift/src/detect.js` embeds real 0x00 and 0x01 bytes as key
separators. Grep tools therefore classify the file as binary and skip it by
default, which silently hides it from any content search.

**How to apply:** Use `'\u0000'` for a composite key separator, or better, join
with a character that cannot occur in the parts.

### Modules are created when a milestone needs them, never stubbed

**Why:** `scan.py` requires every `src/*.js` on disk to be loaded by
`index.html`, and `w:\tools\firehose` is a public docroot, so a near-empty stub
is a file published on the web for no reason.

**How to apply:** The intended final load order is recorded in `README.md` so it
never has to be rediscovered. A milestone adds its modules to `index.html` and
`scan-deps.json` in the same commit that creates them. `transport.js` is the one
deliberate exception: it shipped in M1 as a documented no-op, because the truth
versus projection split has to exist before anything reads through it.

---

## 6. Verification

Harnesses live in the repo's `testing/` and drive the app they sit in, so a
scratch copy tests itself. Scratch, and the screenshot, go in `w:\tools\fhdev`.

- `python scan.py firehose` from `w:\tools` before anything ships.
- `testing/jsrun.py` loads the shipped `src/*.js` into a blank headless page and
  evaluates a `t_*.js` script against them, so the tests exercise the actual
  shipped code rather than a port of it.
- `testing/resume.py` reloads the real page over `file://` and HTTP and
  checks that the work comes back (U15).
- `testing/cases.py` works through all five cases in the real page (P1, P2).
- `testing/daily.py` opens Today's Environment in the real page (P5).
- `testing/board.py` takes a report's completion code to the faculty board in
  the real page (P7).
- `testing/dashboard.py` presses every control on the dashboard in a real
  page and checks the search and pills as text (U16).
- `testing/toolbar.py` sweeps the window from 320px to 1400px and fails if
  the page is ever wider than the window (U17).
- `testing/shot.py` loads `index.html` over `file://`, runs a scripted
  interaction, writes `fhshot.png` to `w:\tools\fhdev`, and prints console errors. **Then read the
  PNG.** Do not ask the user for a screenshot of something that can be rendered.

### Harnesses live in testing/, scratch in fhdev

**Why:** User decision, 2026-10-07: the kept test tools go into each app's
repo, so they are versioned and committed with the code they test. It
replaces the decision of 2026-08-15, which kept every harness in the sibling
`w:\tools\fhdev` and published nothing test-related. `w:\tools\CLAUDE.md` was
changed to match the same day, and ENE, Inflight, Subnetris, and Nightshift
keep theirs the same way.

**How to apply:** Name a harness after the `TODO.md` row that introduced it,
and put it in `testing/` in the same commit as the code it tests. Everything
there is public, so it carries nothing that is not already public in `src/`.
Scratch and run output, the screenshot included, go in `w:\tools\fhdev`,
never in the docroot.

---

## 7. As built (Milestone 1)

Fourteen modules, three harnesses, `scan.py` clean apart from the missing ducky
asset. The full record of what each row cost is in `TODO.md`; what follows is
the part a future reader needs and could not reconstruct from the code.

### The baseline scheduler must scale, not accumulate

A device's event times are drawn as a whole schedule of `rng.gap` values, then
**scaled onto the window**. The obvious version, accumulating gaps into a
running clock and emitting until it passes `tEnd`, is wrong.

**Why:** Found by measurement on 2026-08-15, not by reasoning. Accumulated gaps
are a random walk, so a device exhausts its event budget somewhere either side
of the window's end and on average well before it. On a Campus world **all 92
devices had gone quiet by 13:20 against a 16:00 window**, so `silence 30m`
returned the entire estate and a dead device was indistinguishable from a
healthy one. The most important verb in the tool was measuring the generator
rather than the world.

**How to apply:** Scaling preserves the gap distribution's shape, keeps the
draw count at exactly one per event, and puts the last message near the end of
the window. `t_world.js` asserts the median in-service device is quiet for no
more than fifteen minutes at the close of the window, at every tier. That
assertion is the tripwire; treat a failure as a generator bug rather than as a
threshold to raise. Any future diurnal shaping is a time warp applied to the
scaled schedule, never a per-gap multiplier, which would reintroduce exactly
the drift the scaling removes.

### One benign quiet device is placed deliberately, not drawn

Every tier above Single forces one device from the fill roles to
`decommissioned`, in addition to whatever the random lifecycle draw produced.

**Why:** Solvability invariant 7. The random draw is about one in forty, so at
Small tier with twelve devices most seeds produced none at all, and `silence`
would have returned exactly one row: the answer.

**How to apply:** The draw is unconditional even when the random pass already
produced a quiet device, so the pass consumes a fixed number of draws either
way. It picks from `access`, `ap`, `web`, `db` and `esx` rather than from the
guaranteed infrastructure, because a decommissioned core switch is a different
puzzle. When the fault library lands, check this still holds at every tier
rather than assuming it.

### Two query diagnostics that the harness found, not the design

Both went in after `t_query.js` failed on them, and both are worth keeping.

**Damerau-Levenshtein, not plain Levenshtein**, for the "did you mean" on an
unknown field. Plain Levenshtein scores `hsot` against `host` as two edits, so
a four-letter field name with its middle letters transposed falls outside any
threshold tight enough to be useful. A transposition is the most common typo
there is; counting a swap as one edit puts it back inside.

**A pair diagnosis** when every conjunct matches on its own but the query as a
whole does not. `host=a host=b` is the single most common misunderstanding of
"bare terms AND together", and the original diagnostic, which only looked for a
term matching nothing, had nothing to say about it. The pair search is
quadratic and is capped at the first five conjuncts.

### Read the PNG. Two layout bugs were invisible in the source

`shot.py` found both, and neither was findable by reading the CSS.

Raw wire lines were being truncated with an ellipsis, hiding the end of the
message, which on a syslog line is usually the half that matters. The fix is
that `.fh-log-rows` drops `right: 0` and rows are `width: max-content`, so the
pane scrolls sideways instead. The decoded grid still truncates per cell,
because that view exists to be scanned rather than read.

The narrow-viewport pane switcher was declared **after** the media query that
reveals it, so its base `display: none` won on source order. Below 760px every
pane is hidden and the switcher chooses one, so the result was a blank page.
Declared before the breakpoints now, with a comment saying why.

**How to apply:** The standing rule already says to read the PNG rather than
ask for a screenshot. These are what that rule is for. A CSS rule that reveals
something must be declared after the rule that hides it, and the responsive
section sitting at the bottom of the file makes that easy to get backwards.

### `t_gap.js` was folded into `t_query.js`

`gap` and `silence` are query stages, their tests need the same Campus world,
and a separate harness would have duplicated the fixture to prove the same
things. The coverage is in `t_query.js` under its own comment banners,
including a synthetic sequence hole punched into a real ladder and then
restored.

**How to apply:** The naming convention says a harness is named after the row
that introduced it. Where a row's coverage lives somewhere else, say so in the
Done row rather than shipping an empty file to satisfy the convention.

### A record and the herring it settles are authored in the same commit

The context registers (change calendar, maintenance windows, on-call roster,
prior tickets) belong to the milestone that builds the red herrings, not to the
milestone that builds the panes.

**Why:** Decided 2026-08-15. They were scoped into milestone 2 alongside the
clock, and that was wrong: every register exists to settle a herring, so built
first they would disprove nothing and **solvability invariant 4 could not be
checked at all**. The in-app Context tab and both guides already said milestone
3, so the backlog was the thing out of step, not the tool.

**How to apply:** Never author a context record speculatively. When a herring
is written, the record that settles it is written in the same commit and the
sweep asserts the pair. A herring whose disproof did not generate is an unfair
herring and fails the sweep, which is only enforceable if the two are never
separated in time.

The same reasoning generalises: **a piece of evidence belongs to the milestone
that creates the thing it is evidence for.** When a backlog row and the running
tool disagree about when something lands, check which one is reasoning from the
dependency before assuming the backlog is right.

### Measured, and left to disagree with the design

The tier ladder measured over four seeds each is recorded in `TODO.md` under
Notes. Every tier lands inside its design band and the 250 ms cold-query budget
is met with room to spare: the worst case, a bare-text grep at Firehose tier
where no index can drive and every message must be rendered, measured 156 ms
over 578,934 events.

**How to apply:** The design figures in `model.TIERS` are not edited to match
the measurements. Nightshift's aspirational alerts-per-hour column was never
met and recording that was worth more than moving the number; the gap between
intended and actual is information about the generator.

---

## 8. Standing rules from the user

### TODO.md follows the ENE document shape

`TODO.md` is built to `w:\ene\TODO.md`: a status legend at the top
(**DONE** landed, **QUEUED** scoped but not built, **DEFERRED** explicitly
skipped with the reason noted), one markdown table per section, newest first
inside `Done`, and **dense prose Notes cells that earn their length**. A Notes
cell carries the root cause, the fix, what was deliberately not done, and the
harness that covers it. A row that says "handles rendering" is not worth the
line it occupies.

IDs are area-prefixed and are the naming key for the whole project: a row's ID
names the harness that proves it and appears in a source comment at the code it
introduced.

**Why:** User explicit instruction, 2026-08-15: "create a TODO.md like the one
used in W:\ene".

**How to apply:** Take ENE's shape, not its section order or its columns; those
are governed by the two rules below, both of which are more recent. Where the
two conflict, the specific instruction wins over the general "like ENE". So the
legend, the dense Notes cells, the area-prefixed IDs and the newest-first Done
ordering are ENE's; the section order and the five columns are not.

### TODO.md columns are ID, Size, Feature, Notes, Dependencies

Every table in `TODO.md` uses that column order. Size is the second column, not
the third, and it is headed **Size** rather than **Tier**. `Remaining` carries a
fifth column, **Dependencies**, listing the row IDs that must land first, with
`None` where a row can be picked up as it stands. There is no `Status` column:
the section a row sits in is its status.

**Why:** User explicit instruction, 2026-08-15, recorded in
`nightshift/CLAUDE.md` section 10: "in todo size should be it's own column.
Sort by size. Add right most column that shows dependancies," then "Colums
should be ID size Feature (replace gist with Notes) Dependancies." It is a
house-wide rule, not a Nightshift-local one, so Firehose adopts it from its
first commit.

**How to apply:** This is a **conscious divergence from the
`| ID | Feature | Tier | Notes |` shape in `w:\tools\CLAUDE.md`**; do not
normalise it back. The sort rule is unchanged and still binding: order by Size S
to M to L to XL, then by ID within a size, re-sorting on every edit that adds,
removes, or re-sizes a row. It applies to `Done` as well as to `Remaining`.
`Dependencies` restates what the `Notes` prose already says, so the two must be
edited together or they drift. A report in chat does not use these columns: it
follows the global "show todos" format in the rule below.

**Superseded rule (history, 2026-08-15):** "When summarizing the table in chat,
use the same five columns in the same order rather than grouping by size under
headings." Replaced 2026-12-17.

### Report TODO state in the global "show todos" format

`TODO.md` sections run `Done`, `Remaining`, `Notes`, `Suggested next steps`, in
that order. **A report of TODO state in chat follows the user's global format**
in `C:\Users\bowie\.claude\CLAUDE.md`, section 8.3, in three parts:

1. **Completed:** one or two sentences naming the last few rows that landed,
   picked by git history or the dates in the rows, not by their place in the
   table, with IDs and commits. No table, and never the whole Done table.
2. **To do:** a numbered table of the open rows that are not deferred, in Size
   order (S to XL), columns #, Code, Task, Prereqs, Size. Prereqs is the row's
   Dependencies, or "none". When nothing is open, the table still appears with
   one row saying so.
3. **Suggestions:** a numbered table, columns #, Suggestion, Prereqs, Size, Why.
   Suggestions argue from dependency and payoff, never from difficulty, since
   the umbrella rule against a hardest-first build order still stands.

A declined or deferred item is never offered, in To do or in Suggestions: a
one-line count at most. Nothing comes ahead of the Completed summary, no status
preamble, whether or not the user asked for the todos.

**Why:** The user's global rules, 2026-12-17, which set one "show todos" form
for every application's backlog. It keeps the core of the 2026-10-07 rule (a
short summary of recent Done first, never the whole Done table) and replaces
its Remaining table, notes and next steps with the To do and Suggestions
tables. Nightshift's section 13 carries the same rule.

**How to apply:** This reorders the four sections given in `w:\tools\CLAUDE.md`
(`Remaining`, `Deferred`, `Done`, `Suggested next pick`) and renames two of
them in the file; the content of each is unchanged, and `Deferred` rows live
under `Notes` with their reason. The chat report is the same as every other
application's.

**Superseded rule (history, 2026-10-07):** "when showing todos don't list all
the Done. Just summarize the last few that have been completed then show
remaining and then notes and suggested next steps", restated to this project
the same day: "showing todos should not show full done table. Update to current
rules to only show done summary." A summary of three to five recent Done rows,
then the Remaining table in the five TODO.md columns, then the notes and the
suggested next steps. Replaced 2026-12-17.

**Superseded rule (history, 2026-08-15):** "ALWAYS show Done first, then table
of current, last show any notes along with suggestions of next steps", stated
three times that day, with "nothing comes before the Done table" written out
after a report opened with a summary line above it. Replaced 2026-10-07: a
whole Done table opening a report (52 rows, in Nightshift's case) buried the
part that was being asked about.

### Milestones stop and report

Six milestones. Stop at the end of each, report state, and wait.

**Why:** The build prompt, section 17, 2026-08-15: "Stop at the end of each,
report state, and wait."

**How to apply:** Do not roll into the next milestone because the current one
finished early. The report follows the reporting rule above: recent Done
first, then what is open, then notes and next steps.
