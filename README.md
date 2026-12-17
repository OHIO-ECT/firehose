# Firehose - Centralized Logging and Correlation

A browser-based syslog collector and console simulator used in the ECT
networking and cybersecurity curriculum. Students work a generated estate of 1
to several thousand devices: read the received stream, query it with a
vendor-neutral language that transfers to SPL, KQL and `journalctl`, open a
console on any device, and compare what the box kept against what the collector
kept. RFC 3164, RFC 5424 and Cisco IOS message formats are rendered
byte-faithfully, PRI decodes to a real facility and severity, and the estate is
large enough at the top tiers that scrolling stops being an option.

The lesson is that **no single machine knows what happened**. A host log tells
you what happened to that host. The truth about an outage lives in the
interleaving of several machines' lines, and only the collector has that
timeline. The second half is that centralization is lossy in both directions,
which is why the tool ships a console as well as a collector: the collector
keeps what the host lost, and the host keeps what the collector lost.

The load-bearing architectural decision is that **the collector's view is a
projection, never the truth**. Every device has a complete, correct local log;
`transport.js` derives the collector's copy from it through the mechanisms that
really operate between an originator and a collector. Every discrepancy a
student finds is therefore the consequence of a modelled mechanism rather than
a scripted gotcha, the realism dial can be turned without regenerating the
world, and a student can be shown *why* a line is missing.

An environment is fully described by its share code, so faculty post one
`FHO-` code, every student gets their own environment under identical
parameters, grading happens client side, and there is no answer key to
distribute.

No build step, no libraries, no CDN, and no network egress of any kind. Pure
vanilla JavaScript across ordered `<script>` tags under one global `Firehose`
namespace, so the page opens by double-click.

## Documentation

| Page | Audience |
| --- | --- |
| [`docs/index.html`](docs/index.html) | Entry page. What Firehose is, the lesson, the two structural decisions that shape everything else, and what is built so far. |
| [`docs/student.html`](docs/student.html) | The dashboard and the three panes, reading a message including the PRI arithmetic and the severity inversion, the query language in full, `gap` and `silence` in detail, the seven traps with how each is settled, and a method for working a problem. |
| [`docs/faculty.html`](docs/faculty.html) | Assigning with a code, what each setting changes and what a code does and does not pin, the measured tier ladder, the format reference, the trap catalogue, the fault and herring libraries, grading, and three lab shapes that work. |
| [`docs/maintainer.html`](docs/maintainer.html) | The narrative version of CLAUDE.md: truth versus projection, the pass discipline, the row remap, the store and the index, the planner, the solvability invariants, the harnesses, and every trap that has already bitten. |

The docs pages link the shared `../../docs.css` and vendor nothing. Their tables
of contents are hand-maintained: a new `<h2 id>` or `<h3 id>` needs a matching
`<li>` in the same commit.

The same material is reachable without leaving the app, all of it under the
menu's **Docs** submenu, Nightshift's shape: **Getting Started** (which also
opens once on first run, as Welcome to Firehose), **Query Reference** (also the
`help` link above the query bar), and a row per guide that opens it in a new
tab.

The menu is ordered the way ENE orders its drawer: actions first, one section
heading, a **Settings** submenu holding the display preferences and the
destructive row, the **Docs** submenu, then About.

[CLAUDE.md](CLAUDE.md) is the design document: the rationale behind each
decision and the rules that must not be broken. [TODO.md](TODO.md) is the
backlog, and its Done rows are the permanent record of why the code looks the
way it does.

## Run

Open [`index.html`](index.html) directly, or serve the directory:

```sh
python -m http.server 8000     # then visit http://localhost:8000/
```

`file://` is a supported target and stays supported. Nothing fetches anything;
every message in an environment is generated from its share code.

Load a specific environment by putting its code in the hash:

```
index.html#FH1-3400000AA        a fixed, reproducible Small environment
index.html#FHO-34              an assignment code: mints a fresh one per visit
```

## Share codes

| Form | Meaning |
| --- | --- |
| `FH1-<M1><M2><SEED7>` | A playable environment. Two base36 mode chars pack tier, fault family, fault count, transport realism, hints, the assignment bit and the Cases mode into an index of 0 to 1079 (Cases adds 540, so older codes are unchanged); seven base36 chars are the world seed. |
| `FHO-<M1><M2>` | An assignment code. Pins the settings and no seed, so every student who opens it gets their own environment under identical parameters. Resolving one mints a fresh `FH1-` that takes over `location.hash`, so a student's own reloads reproduce their own environment. |
| `FHC-<B9><C10><G1><K2>` | A completion code (P7), the hand-in report's Completion line: the environment's body, the five cases' marks at two base36 places each, the badges as a four bit mask, and two ISO/IEC 7064 check characters (modulus 1271, radix 36) that refuse every single mistyped character and every swapped pair. Read only by the faculty board; it never opens an environment. It catches typing, not forgery. |

`seedFromCode` strips the mode chars, so toggling hints or transport realism
never perturbs the world. Tier, fault family and fault count **are** mixed
into the seed before generation, because all three change world shape, which
means a code fully pins its world and Hostbound's "same code, different level,
different world" caveat never arises. An out-of-range mode index is **rejected
rather than clamped**: a code minted by a future version that added a tier
fails to load instead of quietly playing at the wrong one.

`resolveLoadCode(raw)` is the only entry point into either form and is wired to
the boot hash, `hashchange`, the toolbar code box, the menu Load prompt and the
Today's Environment row.

`dailyCode()` is today's environment (P5): the local date mixed into a seed
by three bijective rounds, so no two dates share one, at the current settings,
so everyone at the same settings on the same day opens the same `FH1-` code. The menu's Today's
Environment row opens it and the Share card names it.

`FH4-` (pinned fault) and `#auth=` (authored environment) land in milestone 5.

## Layout

| File | What it is |
| --- | --- |
| [`index.html`](index.html) | Shell: one toolbar (brand and tier left, window readout centre, tools and hamburger right: the Dashboard and Collector button, Company Info, the code box, New, the hamburger; on a phone New, Company Info and the brand leave the bar for the drawer, which already holds them), three panes (devices, collector, side) with a splitter between each pair, a Builder button beside each filter box, the dashboard container that takes the panes' place, the narrow-viewport pane switcher, the one filter builder panel both buttons share, one modal, then the ordered `<script>` tags. There is no ECT header band; see CLAUDE.md for why. |
| [`styles.css`](styles.css) | Console aesthetic: monospace collector pane, dense device rows. One `:root` token block, one `body.dark` block re-declaring the same properties and nothing else, breakpoints re-declaring tokens rather than restating layout. Light / Dark / Auto plus High-Visibility. |
| [`CLAUDE.md`](CLAUDE.md) | Design document and durable context. Read it before changing anything. |
| [`TODO.md`](TODO.md) | Backlog, Done first, sorted by size S to XL. |
| [`scan-deps.json`](scan-deps.json) | The module dependency map `scan.py` asserts load order against. Firehose is the first application in `w:\tools` to ship one. |
| `src/rng.js` | FNV-1a, mulberry32, the derived-stream helper, and the three-value seed mix that folds tier, family and fault count into a world seed. |
| `src/names.js` | Org, site, department, app and Cisco mnemonic pools, plus the composed `role + site + ordinal` hostname scheme that lets Firehose tier mint 5,000 unique names without a pool that size. |
| `src/model.js` | What a world is made of: the complete RFC 5424 facility and severity tables, `FORMATS`, `TRANSPORTS`, `ROLES`, `VENDORS`, `TIERS`, the interning dictionaries, the typed-array column store with its two clock columns, the message-template catalogue, the three wire formatters, and `fingerprint`. |
| `src/codes.js` | Share-code grammar: mode-char packing, parse, mint, `dailyCode` (Today's Environment, P5), and `resolveLoadCode`. |
| `src/eventindex.js` | Time-ordered columns plus CSR inverted indexes on host, app, severity, facility and src. Also derives the facility and severity columns from PRI, the arrival ordering, the per-host sequence ladder `gap` walks, and the `lastSeen` map `silence` reads. Named to avoid sitting next to `index.html` as `index.js`. |
| `src/query.js` | The language: tokenize, parse, cost-based plan, execute, `explain`, `diagnose`, and the help card as data. Ten pipeline stages including `gap` and `silence`. |
| `src/inventory.js` | The identity pass: org, sites, subnets, devices, users. Every field a later fault will select on, including the lifecycle status that keeps `silence` from being an auto-solve. |
| `src/baseline.js` | Seeded normal chatter per role. Never asks whether a fault exists. |
| `src/transport.js` | The truth-to-collector projection. A documented passthrough in milestone 1; the header states in full what it will model and the invariant it may never break. |
| `src/world.js` | The pipeline that runs every pass in order, and `remapRows`. The pass discipline is documented at the top of this file. |
| `src/render.js` | Pure rendering. Both virtualized panes, the decoded detail view, the zero-result diagnostic, and the help card. Holds no state and binds no handlers. |
| `src/builder.js` | The filter builder and the device filter grammar. The panel picks a field, an operator and a value from what exists in this world (with counts from the index), then **writes the term into the box as text** and never filters by itself: ahead of any pipe in a query, replacing an existing window or clock rather than adding a second, quoted only where the tokenizer needs it, and checked to parse and compile before Add is offered. `DEVICE_FIELDS` is the device box's grammar (bare words as before, plus `field=value` on host, role, site, addr, vendor, status, fmt and transport), read by the matcher, the panel and the error line alike. Loads before `ui.js` and reaches back only through the `apply` callback it is handed. |
| `src/dash.js` | The dashboard, the page every environment opens on, laid out like Wazuh's (U16): Dashboard and Events tabs, a search row with a time picker over filter pills, six counters, stacked severity and host histograms beside top apps and role donuts, severity bars, authentication failures, log source health, volume by site and a latest alerts table. `scope` reads the dashboard search into its pills, filter and window (the pills are the search's own top-level terms, so removing one removes its words) and refuses a pipe or a `by` clock; `compose` builds a panel's query as that search plus its own terms. `model` counts one pass over the scoped rows (37 ms at Firehose tier); `render` builds DOM and SVG with a legend, a table twin and tooltips for each chart, and colour slots that follow the entity rather than its rank. **Every panel is a search**: it prints the query that produces it and opens it in the collector, and `testing/t_dash.js` proves each number equals what that query returns, at every time range and under a set of searches. Reads only the received stream and the inventory. Pure apart from the colour slot memory `ui.js` hands it: no handlers. |
| `src/cases.js` | The Cases mode (P1, P2): five questions per environment, one per skill (Find, Count, Rank, Timeline, Absence), generated from the code on `rng.STREAM.cases` so a class holding one code gets the same five. Each carries an answer counted here by a direct scan, a reference query, and a par in queries; `check` reads what a student types, `mark` and `summary` give the ratings side by side, `nextCode` is the ladder's code one tier up (P3, earned only by solving all five), `badges` reads the queries each case counted for Pivot, Absence Is Evidence, Prefix Thinking and Clean Run (P4, shown only on the completion card), `report` writes the completion card as hand-in text (P6: the marks, every case with each query that counted, the badges), `completionCode` and `readCompletion` write and read its one-line `FHC-` code (P7), and `render` draws the panel. `testing/t_cases.js` proves every answer equals what its query returns. |
| `src/board.js` | The faculty board (P7): `read` turns a paste into a row per completion code (the rest of the line names the student) plus the lines to check, each with its reason, and the lines skipped; `sorted` orders rows by any one column, ties by name; `csv` writes the board as sorted, opening a formula-looking cell with an apostrophe; `render` draws the table with a sort button on every mark and an Open button on every environment. One mark at a time, never a score. Pure: `menu.js` holds the gate, the paste and the sort, and stores neither. |
| `src/resume.js` | Resume where you left off (U15), Hostbound's shape. One snapshot per code in `firehose.resume.<CODE>`, at most five: the work on top of an environment, never the world, which the code rebuilds. `pack` keeps only what differs from a fresh environment and writes nothing without progress; `vet` is the one type-restricted gate and refuses another version, code or world (`model.fingerprint`). Pure storage and rules; `app.js` decides when to save and when to offer. |
| `src/ui.js` | Every handler and all interaction state: the query path, history, tab completion, selection, follow mode, the device filter, the tabs and the pane switcher, the dashboard toggle, its search box and pills (a press on a chart writes a term into the search, Add filter opens the builder on it) and its drill downs and tooltip, and the pane splitters. Opens the builder with a callback that writes into the right box. |
| `src/company.js` | The company briefing behind the toolbar's Company Info button and the Docs row: the company, a map of how each site's logs reach the collector (through its relay or straight across), a map of the busiest site from the provider down to the access layer, the address plan, every device role with its makers, formats, facilities and what it logs, the transports and wire formats, and the naming conventions and service accounts. `describe` is the estate as data and `render` builds DOM and SVG. Structure, never behaviour: it reads only the inventory, and `testing/t_company.js` makes the hidden parts of the world throw if it ever reaches for them. |
| `src/iz-about.js` | The standard ECT About box, opened by the menu's About row. A byte-for-byte copy of the canonical file in Nightshift: never edit it here, recopy it when the canonical one changes. |
| `src/menu.js` | Hamburger, theme cycle, high-visibility, the Firefox reset, the shared modal (with a wide form for the company maps), the Docs submenu, Getting Started, the company briefing, and the About content handed to `src/iz-about.js`. |
| `src/app.js` | Boot order, hash wiring, `startEnvironment`, both guards, and the resume wiring: a save 400 ms after any interaction and at once on leaving, the locked Resume or Start fresh card, and saving the environment being left. |
| `images/` | `ducky-small-canvas-clear-firehose.png` is the favicon and the toolbar brand mark. Not yet supplied; see TODO. |

Dependencies point one direction and a lower module never reaches up, which is
why the script order in `index.html` is also the dependency order and why
`scan-deps.json` can assert it.

### Modules still to come

`faults.js` and `herrings.js` (milestone 3), `clock.js` and a fuller
`inventory.js` (milestone 2), `replay.js` and `report.js` (milestones 3 and 5),
`fs.js` and `shell.js` (milestone 4). The intended load order is the one in
`testing/jsrun.py`, so a new module is inserted rather than appended.

## Conventions

- **No build, no server, no external resources.** No CDN, no fonts, no
  libraries. Verified by `python scan.py firehose` from `w:\tools`.
- **Public docroot.** This directory is served publicly. Never leave scratch
  files here; scratch lives in `w:\tools\fhdev\`. The kept harnesses are the
  exception, in `testing/`.
- **Truth and projection are two different arrays.** `world.truth` is what the
  devices produced; `world.collector` is what the collector received. The shell
  reads the first and the collector pane reads the second, and the transport
  pass may never destroy the only copy of a load-bearing line.
- **Two timestamps per record.** `tStated` is what the originator said,
  `tArrive` is when the collector wrote it down. They disagree on purpose.
  `model.fingerprint` deliberately excludes `tArrive`, because turning
  transport realism up must leave the truth byte-identical.
- **Determinism.** A code maps to one mulberry32 stream and must regenerate a
  byte-identical world. Derived streams spin off by XORing a distinct constant
  so no pass can perturb another's draw order.
- **Row indices recorded during generation are pre-sort.** `eventIndex.build`
  physically permutes every column into time order and `world.remapRows` walks
  the recorded indices through that permutation immediately afterwards.
  Anything new that records a row index during generation must be added there
  in the same commit, or it will silently address somebody else's event.
- **The time-sort comparator is a total order**, `(t[a]-t[b]) || (a-b)`. Ties
  are the normal case, and without the tie-break determinism would depend on
  the engine's sort stability.
- **Severity compares by urgency, never by number.** `severity<=err` means err
  and worse. There is deliberately no second comparison path on the raw number.
- **The display cap is not an analysis cap.** Every aggregating stage runs over
  the full matched set.
- **Persistence.** Four preferences, `firehose.theme`, `firehose.hivis`,
  `firehose.faculty` and `firehose.welcome`, plus up to five
  `firehose.resume.<CODE>` snapshots of the work on top of an environment
  (never the world). All cleared by name and never by `localStorage.clear()`,
  which would damage a sibling tool on the shared origin. On Firefox, boot
  clears the four preferences so a reload opens at its defaults; a snapshot is
  only ever offered, so it is left in place.
- **No functional offensive content.** Message parameters are integers, so
  there is no field a command line could occupy. The constraint is
  architectural rather than editorial.
- **Never a literal control byte in source.** Write `'\u0000'`.
- **Never an em dash or an en dash** in code, comments, UI text, or docs.
- **No ellipsis in menu or button labels.**
- Attribution is **Ohio University, ECT Dept**. Not Ohio State, not ITS.
- `git-go.bat` (add, commit, push) is the user's to run.

## Verification

Quality gates are scripts, run by hand. The kept harnesses live in `testing/`;
scratch goes in `w:\tools\fhdev\`, never in this directory.

```sh
python scan.py firehose          # from w:\tools
```

```sh
python jsrun.py t_format.js      # from testing/
python jsrun.py t_query.js
python jsrun.py t_world.js
python jsrun.py t_builder.js
python jsrun.py t_dash.js
python jsrun.py t_resume.js
python resume.py                 # real reloads, file:// and HTTP
python jsrun.py t_cases.js
python cases.py                  # the Cases mode in the real page
python daily.py                  # Today's Environment in the real page
python jsrun.py t_board.js
python board.py                  # a completion code to the faculty board
python dashboard.py              # every dashboard control in a real page
python toolbar.py                # the toolbar fits the window, 320px to wide
python jsrun.py t_company.js
python shot.py FH1-3400000AA query:"severity<=err | count by host"
```

`jsrun.py` loads the **shipped** `src/*.js` into a blank headless page and
evaluates a harness against them, so every test drives production code rather
than a copy of it. That works because `app.js` carries a DOM guard alongside
the `__skipAppInit` boot guard: the modules load cleanly with no application
shell present. A harness returns `{fails: [...]}` and sets the process exit
code, so the six can be chained.

`shot.py` writes `fhshot.png`. **Read the PNG** and check the layout rather
than asking for a screenshot of something that can be rendered.

## License

See [LICENSE](LICENSE).
