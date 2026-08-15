/*
 * Firehose chrome: the hamburger menu, theming, high-visibility, the Firefox
 * reset, and the one modal everything shares.
 *
 *   init() ................. read preferences and draw the menu
 *   modal(title, node) ..... open the shared modal
 *   setTheme / cycleTheme .. auto to dark to light and back
 *
 * PERSISTENCE IS FOUR KEYS AND NOTHING ELSE: firehose.theme, firehose.hivis,
 * firehose.faculty and firehose.welcome. Environment state is never persisted,
 * so reopening a code starts fresh and nobody accumulates findings across
 * reloads.
 *
 * THE FIREFOX RESET CLEARS THOSE FOUR KEYS BY NAME. Every application on this
 * docroot shares an origin, so a broad localStorage.clear() would wipe
 * DigSite's and Nightshift's settings as well. That is a bug, not a shortcut,
 * and it is why the keys are listed out.
 *
 * THEMING RIDES ON body.dark. `auto` is resolved here against matchMedia
 * rather than in CSS, which is what lets styles.css declare the dark palette
 * exactly once. A prefers-color-scheme approach would need it written twice,
 * once for the explicit choice and once for auto, and the two copies drift.
 */
(function (NS) {
  'use strict';

  var TH_KEY = 'firehose.theme';
  var HV_KEY = 'firehose.hivis';
  var FAC_KEY = 'firehose.faculty';
  var WELCOME_KEY = 'firehose.welcome';

  var THEMES = ['auto', 'dark', 'light'];
  var NEXT = { auto: 'dark', dark: 'light', light: 'auto' };
  var LABEL = { auto: 'Auto', dark: 'Dark', light: 'Light' };

  var theme = 'auto';
  var mq = null;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { return NS.render.el(tag, cls, text); }

  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function clearLocal() {
    try {
      localStorage.removeItem(TH_KEY);
      localStorage.removeItem(HV_KEY);
      localStorage.removeItem(FAC_KEY);
      localStorage.removeItem(WELCOME_KEY);
    } catch (e) {}
  }

  // ECT rule: a Firefox reload resets to defaults, which is not Firefox's own
  // pref-restoring behaviour. Clear before anything reads them.
  function resetFFDefaults() {
    if (!/Firefox\//.test(navigator.userAgent)) return;
    clearLocal();
  }

  function isDarkActive() {
    if (theme === 'dark') return true;
    if (theme === 'light') return false;
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function applyTheme() {
    document.body.classList.toggle('dark', isDarkActive());
    refreshBadges();
  }

  function setTheme(t) {
    theme = THEMES.indexOf(t) >= 0 ? t : 'auto';
    set(TH_KEY, theme);
    applyTheme();
  }

  function cycleTheme() { setTheme(NEXT[theme] || 'auto'); }

  function hiVisOn() { return document.documentElement.classList.contains('fh-hivis'); }
  function applyHiVis(on) {
    document.documentElement.classList.toggle('fh-hivis', !!on);
    refreshBadges();
    if (NS.ui && NS.ui.state && NS.ui.state()) { NS.ui.paintLogs(); NS.ui.paintDevices(); }
  }
  function toggleHiVis() {
    var on = !hiVisOn();
    applyHiVis(on);
    set(HV_KEY, on ? '1' : '0');
  }

  // ---- the shared modal ---------------------------------------------------
  function modal(title, node) {
    $('fh-modal-title').textContent = title;
    var body = $('fh-modal-body');
    body.textContent = '';
    if (typeof node === 'string') body.appendChild(el('p', null, node));
    else body.appendChild(node);
    $('fh-modal').hidden = false;
    $('fh-modal-close').focus();
  }
  function closeModal() { $('fh-modal').hidden = true; }
  function modalOpen() { return !$('fh-modal').hidden; }

  // ---- menu ---------------------------------------------------------------
  /*
   * The drawer, as data. Rows are one of four kinds: a section heading, a
   * plain action, a toggle carrying its state in a pill, or a popout parent
   * that expands a submenu to the left.
   *
   * Section headings and the pill-not-checkmark convention are ENE's, and so
   * is the rule that no label carries an ellipsis: "Load Code", never
   * "Load Code...".
   */
  /*
   * ORDERED THE WAY ENE ORDERS ITS DRAWER, which is worth stating because it
   * is not the order the rows were written in:
   *
   *   actions first, unlabelled     what you came to the menu to DO
   *   one section heading           the only visual break
   *   Settings, as a submenu        preferences, and the destructive row last
   *   reference and credits         read mid-task, then read once
   *
   * The principle is that a menu is read top to bottom by someone who already
   * knows what they want, so the things done often are above the things read
   * once. About is the last row on purpose.
   *
   * TWO PLACES THIS DIFFERS FROM ENE, both on instruction. ENE keeps its Dark
   * Mode toggle at the top level; here the display preferences and Clear Local
   * Data are inside Settings. And ENE hides Getting Started, Docs and About
   * behind a More flyout; here they are top-level rows, because a submenu that
   * exists only to hold three links is a click in front of the two things a
   * new student most needs to find.
   */
  var ITEMS = [
    { act: 'new', label: 'New Environment' },
    { popout: 'scale', label: 'Scale', build: buildScalePopout },
    { act: 'load', label: 'Load Code' },

    { sec: 'Share' },
    { act: 'share', label: 'Share This Environment' },

    { popout: 'settings', label: 'Settings', build: buildSettingsPopout },
    { act: 'help', label: 'Query Reference' },
    { act: 'started', label: 'Getting Started' },
    { act: 'docs', label: 'Documentation' },
    { act: 'about', label: 'About' }
  ];

  // Rows that live inside a popout. Declared separately so refreshBadges can
  // walk every toggle in the drawer without caring which level it sits on.
  var TOGGLES = [
    { act: 'theme', label: 'Dark Mode',
      title: 'Auto, Dark, Light. Auto follows the operating system.',
      state: function () { return LABEL[theme]; },
      on: function () { return isDarkActive(); } },
    { act: 'hivis', label: 'High Visibility',
      title: 'Larger type and harder contrast, for projection',
      state: function () { return hiVisOn() ? 'On' : 'Off'; },
      on: function () { return hiVisOn(); } }
  ];

  /*
   * Settings: the display preferences and the destructive row, which is
   * exactly what ENE's Settings submenu holds. The danger row is last, after
   * everything harmless, so it is never the thing the cursor lands on.
   */
  function buildSettingsPopout(pop) {
    TOGGLES.forEach(function (it) { pop.appendChild(makeRow(it)); });
    pop.appendChild(makeRow({
      act: 'clear', label: 'Clear Local Data', danger: true,
      title: 'Reset theme and accessibility preferences. Nothing else is stored.'
    }));
  }

  /*
   * The scale submenu. This is what a popout is for: five choices with a
   * sentence each, which as top-level rows would be five more lines on the
   * drawer and would push everything else off the bottom.
   */
  function buildScalePopout(pop) {
    var cur = NS.codes.settings.scaleIdx;
    NS.model.TIERS.forEach(function (t) {
      var b = el('button', 'drawer-item' + (t.idx === cur ? ' is-current' : ''));
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.setAttribute('data-scale', String(t.idx));
      b.appendChild(el('span', null, t.name));
      b.appendChild(el('span', 'drawer-item-desc', t.note));
      pop.appendChild(b);
    });
  }

  // One row builder, used by the drawer and by every popout, so a toggle looks
  // and behaves the same wherever it sits.
  function makeRow(it) {
    var b = el('button', 'drawer-item'
      + (it.state ? ' drawer-toggle' : '')
      + (it.danger ? ' drawer-item-danger' : ''));
    b.type = 'button';
    b.setAttribute('data-act', it.act);
    b.setAttribute('role', 'menuitem');
    if (it.title) b.title = it.title;
    b.appendChild(el('span', null, it.label));
    if (it.state) b.appendChild(el('span', 'drawer-toggle-state', it.state()));
    return b;
  }

  /*
   * A popout is a SIBLING of its parent row, not a child of it, and both go in
   * as one fragment.
   *
   * ENE nests the submenu inside the parent button. Firehose does not, for two
   * reasons. First, a button containing buttons is invalid HTML: the parser
   * reparents it, and only building through createElement rather than markup
   * hides that. Second, and more practically, it broke the click dispatch:
   * a row inside the submenu has the parent's `data-popout` as an ancestor, so
   * `closest('[data-popout]')` matched the container before `closest('[data-act]')`
   * ever saw the row, and clicking Dark Mode silently collapsed the submenu
   * instead of changing the theme.
   *
   * Nothing is lost by unnesting: the popout is position: fixed with
   * JavaScript-written coordinates, so it never needed to be a descendant to
   * be placed. Visibility rides a class on the popout itself.
   */
  function makePopout(it) {
    var frag = document.createDocumentFragment();

    var parent = el('button', 'drawer-item drawer-popout-parent');
    parent.type = 'button';
    parent.setAttribute('data-popout', it.popout);
    parent.setAttribute('aria-haspopup', 'true');
    parent.setAttribute('aria-expanded', 'false');
    parent.appendChild(el('span', null, it.label));
    // Points right while closed, and turns to point at the submenu once it is
    // open on the left.
    var arrow = el('span', 'drawer-popout-arrow', '▸');
    arrow.setAttribute('aria-hidden', 'true');
    parent.appendChild(arrow);
    frag.appendChild(parent);

    var pop = el('div', 'drawer-popout');
    pop.setAttribute('role', 'menu');
    pop.setAttribute('aria-label', it.label);
    pop.setAttribute('data-popout-for', it.popout);
    it.build(pop);
    frag.appendChild(pop);

    return frag;
  }

  function popoutFor(parent) {
    return $('fh-menu').querySelector(
      '[data-popout-for="' + parent.getAttribute('data-popout') + '"]');
  }

  function buildMenu() {
    var nav = $('fh-menu');
    nav.textContent = '';
    ITEMS.forEach(function (it) {
      if (it.sec) { nav.appendChild(el('div', 'drawer-section', it.sec)); return; }
      nav.appendChild(it.popout ? makePopout(it) : makeRow(it));
    });
  }

  // Walks TOGGLES rather than ITEMS, because every toggle now lives inside a
  // popout and the query is against the whole drawer either way.
  function refreshBadges() {
    var nav = $('fh-menu');
    if (!nav) return;
    TOGGLES.forEach(function (it) {
      var row = nav.querySelector('[data-act="' + it.act + '"]');
      if (!row) return;
      var badge = row.querySelector('.drawer-toggle-state');
      if (badge) badge.textContent = it.state();
      row.classList.toggle('is-on', !!(it.on && it.on()));
    });
  }

  /*
   * PANELS EXPAND LEFTWARD; NEITHER ONE COVERS THE TOOLBAR.
   *
   * The drawer hangs just below the toolbar, its right edge against the
   * hamburger's left edge. A submenu opens as a further column to the drawer's
   * left, level with the row that spawned it. This is ENE's arrangement.
   *
   * Two earlier attempts got this wrong and both are worth recording, because
   * the failure was the same each time: solving the horizontal question and
   * then letting the vertical one fall out of it. Anchoring the drawer's top
   * to the BUTTON put it at y=8 and laid it over the toolbar; top-aligning
   * every submenu to the DRAWER detached it from the row it came from, so
   * clicking Scale opened a panel nowhere near Scale. The two axes are
   * separate decisions.
   *
   * Positioned at open time rather than nested in the toolbar, which IS ENE's
   * arrangement and is kept: nested, the drawer would be clipped by the header
   * and would inherit its stacking context.
   *
   * Everything is measured AFTER the panel is shown, because a menu wider or
   * taller than the space available has to be pulled back on screen and its
   * size is not known until it is laid out.
   */
  function menuOpen(on) {
    var d = $('fh-menu'), btn = $('fh-menu-btn');
    if (on) {
      // Rebuilt on every open rather than only at boot, so the scale submenu
      // marks the tier actually loaded and the pills read true after a code
      // has been swapped from the toolbar.
      buildMenu();
      refreshBadges();
      d.style.left = 'auto';
      d.style.right = '0px';
      d.style.top = '0px';
      d.hidden = false;
      placeDrawer();
    } else {
      closeAllPopouts();
      d.hidden = true;
    }
    btn.setAttribute('aria-expanded', on ? 'true' : 'false');
  }

  /*
   * ENE's `toggleHamburgerDrawer`, number for number: four pixels below the
   * button, sixteen in from the window's right edge. The drawer therefore
   * hangs under the hamburger and never lies over the toolbar.
   *
   * The right edge is pinned to the WINDOW rather than measured off the
   * button, which is ENE's choice and the more stable one: the button moves as
   * the toolbar reflows, and a drawer that shifted with it would appear to
   * drift between openings.
   */
  function placeDrawer() {
    var d = $('fh-menu'), btn = $('fh-menu-btn'), bar = $('fh-toolbar');
    var rect = btn.getBoundingClientRect();
    /*
     * ENE's formula is button.bottom + 4, floored here at the toolbar's own
     * bottom. The button is centred in a taller bar, so ENE's figure alone
     * lands a few pixels inside it and clips the green rule along its edge.
     * Same intent, same gap, one fewer artefact.
     */
    var below = Math.max(rect.bottom, bar.getBoundingClientRect().bottom);
    d.style.top = (below + DRAWER_GAP) + 'px';
    d.style.right = DRAWER_EDGE + 'px';
    d.style.left = 'auto';
  }

  // ENE's numbers, kept as its numbers so the two menus sit identically.
  var DRAWER_GAP = 4;    // between the hamburger and the drawer under it
  var DRAWER_EDGE = 16;  // drawer's right edge in from the window
  var POP_PAD = 6;       // between the drawer and a submenu, and at the screen edge

  function menuIsOpen() { return !$('fh-menu').hidden; }

  function closeAllPopouts() {
    var nav = $('fh-menu');
    var open = nav.querySelectorAll('.drawer-popout-parent.expanded');
    for (var i = 0; i < open.length; i++) {
      open[i].classList.remove('expanded');
      open[i].setAttribute('aria-expanded', 'false');
    }
    var pops = nav.querySelectorAll('.drawer-popout.is-open');
    for (i = 0; i < pops.length; i++) pops[i].classList.remove('is-open');
  }

  /*
   * Open a submenu as a further column to the LEFT of the drawer, LEVEL WITH
   * THE ROW THAT SPAWNED IT.
   *
   * Anchoring to the row is the point: a submenu is a continuation of the row
   * it came from, so it has to start there or the connection is lost. Aligning
   * every submenu to the drawer's top instead was tried and was worse, because
   * clicking Scale opened a panel nowhere near Scale.
   *
   * Everything is measured after the popout is shown, because its size is not
   * known until it is laid out, and a submenu with no room on the left has to
   * be flipped to the right of the drawer rather than pushed off screen.
   */
  function togglePopout(parent) {
    var wasOpen = parent.classList.contains('expanded');
    closeAllPopouts();
    if (wasOpen) return;

    parent.classList.add('expanded');
    parent.setAttribute('aria-expanded', 'true');

    var pop = popoutFor(parent);
    if (!pop) return;
    pop.classList.add('is-open');

    // ENE's positionPopout, number for number.
    var rect = parent.getBoundingClientRect();
    pop.style.left = 'auto';
    pop.style.right = (window.innerWidth - rect.left + POP_PAD) + 'px';

    /*
     * Anchored beside the parent row, but a long submenu that would run off
     * the bottom is shifted up so the whole box stays reachable. The height is
     * already capped by the stylesheet, so a list taller than the viewport
     * pins near the top and scrolls inside itself. Without this, a
     * fixed-position popout anchored partway down the drawer pushes its lower
     * rows below the viewport where scrolling cannot reach them, which is a
     * bug ENE hit and documented.
     */
    var ph = pop.offsetHeight;
    var maxBottom = window.innerHeight - POP_PAD;
    var top = rect.top;
    if (top + ph > maxBottom) top = Math.max(POP_PAD, maxBottom - ph);
    pop.style.top = top + 'px';

    // Not in ENE: on a window too narrow to hold drawer plus submenu, put the
    // submenu on the drawer's other side rather than off the left edge.
    var box = pop.getBoundingClientRect();
    if (box.left < POP_PAD) {
      var dr = $('fh-menu').getBoundingClientRect();
      pop.style.right = 'auto';
      pop.style.left = Math.round(Math.min(dr.right + POP_PAD,
        window.innerWidth - POP_PAD - box.width)) + 'px';
    }
  }

  function handleAct(act) {
    /*
     * A toggle leaves the drawer open, so several preferences can be set in
     * one visit and the pill updates under the cursor. ENE behaves the same
     * way and it is the right call: closing the menu on every flip would make
     * turning on High Visibility and then choosing Dark three trips.
     *
     * High Visibility resizes the type, which resizes the drawer, so the open
     * popout is repositioned afterwards or it drifts away from its parent row.
     */
    if (act === 'theme' || act === 'hivis') {
      if (act === 'theme') cycleTheme(); else toggleHiVis();
      placeDrawer();
      var open = $('fh-menu').querySelector('.drawer-popout-parent.expanded');
      if (open) { open.classList.remove('expanded'); togglePopout(open); }
      return;
    }

    menuOpen(false);
    if (act === 'help') return modal('Query reference', NS.render.helpCard());
    if (act === 'about') return modal('About', aboutCard());
    if (act === 'started') return modal('Getting started', startedCard());
    if (act === 'share') return modal('Share this environment', shareCard());
    if (act === 'new') return NS.app.startEnvironment(NS.codes.randomCode());
    if (act === 'clear') return clearAllLocal();
    if (act === 'docs') return openDocs();
    if (act === 'load') {
      var v = window.prompt('Environment code');
      if (v) NS.app.startEnvironment(v);
      return;
    }
  }

  /*
   * The guides open in a new tab, so a student comparing a doc against the
   * collector does not lose the environment they are looking at. A popup
   * blocker under file:// can refuse that silently, so the modal names the
   * path as a fallback rather than leaving nothing to have happened.
   */
  function openDocs() {
    var url = 'docs/index.html';
    var win = null;
    try { win = window.open(url, '_blank', 'noopener'); } catch (e) { win = null; }
    if (win) return;
    var f = document.createDocumentFragment();
    f.appendChild(el('p', null, 'The documentation did not open in a new tab.'));
    var p = el('p', null, 'Open it directly: ');
    var a = el('a', null, url);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    p.appendChild(a);
    f.appendChild(p);
    f.appendChild(el('p', 'fh-note',
      'Some browsers block a new window opened from a page loaded over file://.'));
    modal('Documentation', f);
  }

  /*
   * Reset the preferences. Deliberately not behind a confirmation: it clears
   * four keys, all of them a toggle away from being set again, and nothing
   * about an environment is stored to lose. It carries the danger styling so
   * it reads as the destructive row it is, and it says what it did.
   */
  function clearAllLocal() {
    clearLocal();
    theme = 'auto';
    applyTheme();
    applyHiVis(false);
    var f = document.createDocumentFragment();
    f.appendChild(el('p', null,
      'Theme is back to Auto and High Visibility is off.'));
    f.appendChild(el('p', 'fh-note',
      'Those, a faculty passphrase and a first-run flag are the only four things Firehose '
      + 'stores. Environment state is never persisted, so reopening a code always starts it '
      + 'fresh and there was nothing else here to clear.'));
    modal('Local data cleared', f);
  }

  // ---- modal content ------------------------------------------------------
  /*
   * The About box, matched to DigSite's: app name as a heading, one bold
   * sentence of thesis, the Izzy line paired with a plain statement of what
   * does and does not leave the machine, the author byline over the school and
   * the university, and a muted copyright line last.
   *
   * The Scripps line is carried here as well as the McClure one, because an
   * application that omits the ECT header band owes the full attribution
   * somewhere and this modal is where the standard puts it.
   */
  function aboutCard() {
    var f = document.createDocumentFragment();

    f.appendChild(el('h2', null, 'Firehose'));

    var thesis = el('p');
    thesis.appendChild(el('b', null,
      'Centralized logging and correlation. No single machine knows what happened.'));
    f.appendChild(thesis);

    f.appendChild(el('p', null,
      'An Izzy Tool @ ECT. Every environment is entirely simulated and generated from its '
      + 'share code. There is no live syslog listener, no network traffic of any kind, and no '
      + 'real data: nothing leaves this machine.'));

    var by = el('p');
    by.appendChild(document.createTextNode('Dr. Douglas R. Bowie'));
    by.appendChild(el('br'));
    by.appendChild(document.createTextNode(
      'J. Warren McClure School of Emerging Communication Technologies'));
    by.appendChild(el('br'));
    by.appendChild(document.createTextNode('Scripps College of Communications'));
    by.appendChild(el('br'));
    var link = el('a', null, 'Ohio University');
    link.href = 'https://www.ohio.edu';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    by.appendChild(link);
    f.appendChild(by);

    /*
     * DigSite's line reads "Copyright 2026 Douglas R. Bowie. All rights
     * reserved." Firehose does not copy that wording, because this repository
     * ships the house MIT LICENSE naming Ohio University - ECT Department and
     * an About box contradicting the file beside it is worse than a small
     * inconsistency between two apps. Raised with the user rather than
     * decided quietly; change both together if the LICENSE is the thing that
     * should move.
     */
    f.appendChild(el('p', 'fh-attrib',
      'Copyright 2026 Ohio University - ECT Department. MIT licensed.'));
    return f;
  }

  /*
   * The Getting Started window. Shown once on first use, and reachable from
   * the top of the menu ever after.
   *
   * Modelled on ENE's first-run card: a sentence of orientation, then a
   * short section per thing the student has to know before the interface
   * makes sense, then a run of clickable example queries so the first thing
   * they do is run one rather than read about running one.
   *
   * Kept to what cannot be discovered by poking at the page. The full grammar
   * is one click away under Query Reference and the guides are under
   * Documentation; this card exists so nobody has to read either one first.
   */
  function startedCard() {
    var f = document.createDocumentFragment();

    f.appendChild(el('p', null,
      'Firehose is a syslog collector. The centre pane holds messages that arrived over the '
      + 'network from the devices on the left, and every one of them was generated from the code '
      + 'in the toolbar.'));

    f.appendChild(el('h3', null, 'The three panes'));
    var panes = el('ul');
    panes.appendChild(el('li', null,
      'Devices, on the left. The inventory. The dot shows how recently the collector heard from '
      + 'each one, so a device going quiet greys out on its own. Click one to filter the '
      + 'collector to it.'));
    panes.appendChild(el('li', null,
      'Collector, in the middle. The received stream. raw shows the exact bytes that came off '
      + 'the wire; grid decodes them into columns. This is where the work happens.'));
    panes.appendChild(el('li', null,
      'Detail, on the right. Click any message to decode it: the PRI arithmetic spelled out, '
      + 'both timestamps, and the device that sent it.'));
    f.appendChild(panes);

    f.appendChild(el('h3', null, 'Start by typing a word'));
    f.appendChild(el('p', null,
      'A query with no operators is a plain search across the host, the app, the severity, the '
      + 'facility and the message. That is the floor, and it is what to reach for first. '
      + 'Everything else in the language is a way of narrowing what you get back.'));

    f.appendChild(el('h3', null, 'Severity runs backwards'));
    f.appendChild(el('p', null,
      'In syslog, emerg is 0 and debug is 7, so a LOWER number is MORE severe. That trips up '
      + 'everyone once. The query language hides it: write severity<=err and you get err and '
      + 'everything worse, which reads the way you would say it out loud.'));

    f.appendChild(el('h3', null, 'There are two clocks, and they disagree'));
    f.appendChild(el('p', null,
      'Every message carries the time the device claimed, and the collector separately records '
      + 'when it actually wrote the message down. Add by arrival to any query to re-sort on the '
      + 'second one. When the order changes, a clock somewhere is wrong, and finding out whose '
      + 'is the exercise.'));

    f.appendChild(el('h3', null, 'Two questions a search box cannot answer'));
    var verbs = el('ul');
    verbs.appendChild(el('li', null,
      'gap finds sequence numbers the collector never received. UDP does not retransmit, so a '
      + 'hole in the numbering is how loss is proved rather than merely suspected.'));
    verbs.appendChild(el('li', null,
      'silence finds devices that have sent nothing at all. A dead device cannot be found by '
      + 'searching for anything, because there is nothing of its to search. It is found by '
      + 'noticing what is missing.'));
    f.appendChild(verbs);

    f.appendChild(el('h3', null, 'Try one now'));
    var box = el('div', 'fh-examples');
    ['timeout', 'severity<=err last 30m', 'severity<=err | count by host | sort desc',
      '| silence 30m', '| gap'].forEach(function (ex) {
      var b = el('button', 'fh-example', ex);
      b.type = 'button';
      b.setAttribute('data-example', ex);
      box.appendChild(b);
    });
    f.appendChild(box);

    f.appendChild(el('p', 'fh-note',
      'The full grammar is on the menu under Query Reference, and the guides are under '
      + 'Documentation. This card is on the menu under Getting Started whenever you want it '
      + 'back.'));
    return f;
  }

  /*
   * Share carries the environment's own settings as well as its code, because
   * the two answer one question between them: what am I looking at, and how
   * does somebody else get it? They were a separate Settings modal until
   * Settings became the preferences submenu, and folding them together lost
   * nothing: the decoded mode characters ARE what the code says.
   */
  function shareCard() {
    var w = NS.ui.state() && NS.ui.state().w;
    var g = NS.codes.settings;
    var f = document.createDocumentFragment();

    f.appendChild(el('p', null,
      'This code rebuilds this exact environment, on any machine, at any time.'));
    var ta = el('textarea', 'fh-copybox');
    ta.readOnly = true;
    ta.value = w ? (w.code + '\n\n' + location.href.split('#')[0] + '#' + w.code) : '';
    f.appendChild(ta);

    f.appendChild(el('h3', null, 'What the code says'));
    var kv = el('dl', 'fh-kv');
    function pair(k, v) { kv.appendChild(el('dt', null, k)); kv.appendChild(el('dd', null, v)); }
    pair('scale', NS.model.TIERS[g.scaleIdx].name);
    pair('family', NS.model.FAMILIES[g.familyIdx].label);
    pair('faults', NS.model.FAULT_COUNTS[g.faultCountIdx].label);
    pair('transport', NS.model.TRANSPORT_LEVELS[g.transportIdx].label);
    pair('hints', g.hints ? 'on' : 'off');
    f.appendChild(kv);

    f.appendChild(el('p', 'fh-note',
      'The first three are mixed into the seed before generation, so changing any of them is a '
      + 'different environment. The last two are not, so toggling either changes the code without '
      + 'changing a single message. Scale is on the menu under Scale; fault family and fault '
      + 'count arrive with the fault library in milestone 3.'));

    // navigator.clipboard needs a secure context and file:// is not reliably
    // one, so the textarea is the artifact and any copy button would be a
    // silently degrading extra rather than the mechanism.
    setTimeout(function () { try { ta.select(); } catch (e) {} }, 0);
    return f;
  }

  function maybeShowWelcome() {
    if (get(WELCOME_KEY) === '1') return;
    set(WELCOME_KEY, '1');
    modal('Getting started', startedCard());
  }

  // ---- init ---------------------------------------------------------------
  function init() {
    resetFFDefaults();

    var t = get(TH_KEY);
    theme = THEMES.indexOf(t) >= 0 ? t : 'auto';
    buildMenu();
    applyTheme();
    applyHiVis(get(HV_KEY) === '1');

    // Auto has to follow the OS while the page is open, not only at boot.
    if (window.matchMedia) {
      mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () { if (theme === 'auto') applyTheme(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    $('fh-menu-btn').addEventListener('click', function (ev) {
      ev.stopPropagation();
      menuOpen(!menuIsOpen());
    });

    // One delegated listener on the drawer. A scale button lives inside a
    // popout which lives inside a popout parent, so the most specific match
    // is tested first or picking a tier would only toggle the submenu.
    $('fh-menu').addEventListener('click', function (ev) {
      var scale = ev.target.closest('[data-scale]');
      if (scale) {
        NS.codes.settings.scaleIdx = parseInt(scale.getAttribute('data-scale'), 10);
        menuOpen(false);
        NS.app.startEnvironment(NS.codes.randomCode());
        return;
      }
      var parent = ev.target.closest('[data-popout]');
      if (parent) { togglePopout(parent); return; }
      var b = ev.target.closest('[data-act]');
      if (b) handleAct(b.getAttribute('data-act'));
    });

    // The drawer is a body-level sibling now, so an outside click has to spare
    // the drawer itself as well as the button that opens it.
    document.addEventListener('click', function (ev) {
      if (ev.target.closest('.fh-hamburger') || ev.target.closest('#fh-menu')) return;
      menuOpen(false);
    });
    window.addEventListener('resize', function () { if (menuIsOpen()) menuOpen(false); });
    $('fh-modal').addEventListener('click', function (ev) {
      if (ev.target === $('fh-modal')) closeModal();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { menuOpen(false); closeModal(); }
    });
  }

  NS.menu = {
    init: init, modal: modal, closeModal: closeModal, modalOpen: modalOpen,
    setTheme: setTheme, cycleTheme: cycleTheme, isDarkActive: isDarkActive,
    toggleHiVis: toggleHiVis, hiVisOn: hiVisOn,
    clearLocal: clearLocal, resetFFDefaults: resetFFDefaults,
    maybeShowWelcome: maybeShowWelcome, refreshBadges: refreshBadges
  };
})(window.Firehose = window.Firehose || {});
