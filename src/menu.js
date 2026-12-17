/*
 * Firehose chrome: the hamburger menu, theming, high-visibility, the Firefox
 * reset, and the one modal everything shares.
 *
 *   init() ................. read preferences and draw the menu
 *   modal(title, node) ..... open the shared modal
 *   setTheme / cycleTheme .. auto to dark to light and back
 *   showBoard() ............ the faculty board, behind the passphrase (P7)
 *
 * PERSISTENCE IS FOUR PREFERENCE KEYS PLUS RESUME SNAPSHOTS: firehose.theme,
 * firehose.hivis, firehose.faculty and firehose.welcome, and since U15 up to
 * five firehose.resume.<CODE> snapshots of the work on top of an environment
 * (resume.js). The world itself is never stored; its code rebuilds it.
 *
 * THE FIREFOX RESET CLEARS THE FOUR PREFERENCE KEYS BY NAME, and leaves the
 * resume snapshots alone: a snapshot is offered on load, never applied
 * silently, so the page still opens at its defaults, which is what the rule
 * asks; clearing them too would make a Firefox refresh lose the work, which
 * is the thing U15 exists to stop. Every application on this
 * docroot shares an origin, so a broad localStorage.clear() would wipe
 * DigSite's and Nightshift's settings as well. That is a bug, not a shortcut,
 * and it is why the keys are listed out.
 *
 * THEMING RIDES ON body.dark. `auto` is resolved here against matchMedia
 * rather than in CSS, which is what lets styles.css declare the dark palette
 * exactly once. A prefers-color-scheme approach would need it written twice,
 * once for the explicit choice and once for auto, and the two copies drift.
 *
 * LIGHT IS THE DEFAULT (user direction, 2026-10-07), as in Nightshift and
 * gHost Build. Nothing is stored until the user picks a theme, and a stored
 * 'auto' is honoured: Firehose never wrote the preference back on load, so an
 * 'auto' in storage is one somebody chose. The cycle is the house order, so
 * from Light a press goes to Auto, then Dark, then Light again.
 */
(function (NS) {
  'use strict';

  var TH_KEY = 'firehose.theme';
  var HV_KEY = 'firehose.hivis';
  var FAC_KEY = 'firehose.faculty';
  var WELCOME_KEY = 'firehose.welcome';

  /*
   * P7: the faculty passphrase, Nightshift's word and Nightshift's rule (see
   * its author.js). The gate is SOFT and gates the faculty board only, never
   * play: a student who finds it can read a board of codes they would have to
   * be handed first, which is a curiosity rather than a breach. The in-memory
   * mirror is Nightshift's too: file:// can throw on localStorage, and
   * without it an unlock would be forgotten on the next click.
   */
  var PASS = 'mcclure';
  var PASS_HINT = 'the school short name, lower case';
  var memFaculty = false;
  function facultyUnlocked() { return get(FAC_KEY) === '1' || memFaculty; }
  function unlockFaculty(pass) {
    var ok = String(pass || '').trim().toLowerCase() === PASS;
    if (ok) { memFaculty = true; set(FAC_KEY, '1'); }
    return ok;
  }

  var THEMES = ['auto', 'dark', 'light'];
  var NEXT = { auto: 'dark', dark: 'light', light: 'auto' };
  var LABEL = { auto: 'Auto', dark: 'Dark', light: 'Light' };

  var theme = 'light';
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
    theme = THEMES.indexOf(t) >= 0 ? t : 'light';
    set(TH_KEY, theme);
    applyTheme();
  }

  function cycleTheme() { setTheme(NEXT[theme] || 'light'); }

  function hiVisOn() { return document.documentElement.classList.contains('fh-hivis'); }
  function applyHiVis(on) {
    document.documentElement.classList.toggle('fh-hivis', !!on);
    refreshBadges();
    if (NS.ui && NS.ui.state && NS.ui.state()) {
      NS.ui.paintLogs(); NS.ui.paintDevices();
      if (NS.ui.paintDash) NS.ui.paintDash();
    }
  }
  function toggleHiVis() {
    var on = !hiVisOn();
    applyHiVis(on);
    set(HV_KEY, on ? '1' : '0');
  }

  // ---- the shared modal ---------------------------------------------------
  // `wide` is for content that needs the room, the company maps; every other
  // card keeps the reading width. `locked` is for a choice that must be made
  // (the resume offer): no Close button, and Escape and the backdrop do
  // nothing, so only the card's own buttons, which call closeModal(true),
  // put it away.
  var locked = false;
  function modal(title, node, opts) {
    locked = !!(opts && opts.locked);
    $('fh-modal-close').hidden = locked;
    $('fh-modal-title').textContent = title;
    var body = $('fh-modal-body');
    body.textContent = '';
    body.scrollTop = 0;
    if (typeof node === 'string') body.appendChild(el('p', null, node));
    else body.appendChild(node);
    document.querySelector('#fh-modal .fh-modal-card').classList.toggle('fh-modal-wide', !!(opts && opts.wide));
    $('fh-modal').hidden = false;
    if (locked) {
      var first = body.querySelector('button');
      if (first) first.focus();
    } else {
      $('fh-modal-close').focus();
    }
  }

  /*
   * The company and network briefing (company.js), drawn from the environment
   * on screen, so it always describes the world being worked. Opened by the
   * toolbar's Company Info button and by the Docs submenu, as Nightshift's is.
   */
  function showCompany() {
    var st = NS.ui && NS.ui.state && NS.ui.state();
    if (!st || !st.w || !NS.company) return;
    modal('Company and network: ' + st.w.org.name, NS.company.render(st.w), { wide: true });
  }
  function closeModal(force) {
    if (locked && !force) return;
    locked = false;
    $('fh-modal-close').hidden = false;
    $('fh-modal').hidden = true;
  }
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
   *   Docs, as a submenu            everything there is to read
   *   About                         read once, so last
   *
   * The principle is that a menu is read top to bottom by someone who already
   * knows what they want, so the things done often are above the things read
   * once. About is the last row on purpose.
   *
   * ONE PLACE THIS DIFFERS FROM ENE, on instruction: ENE keeps its Dark Mode
   * toggle at the top level; here the display preferences and Clear Local
   * Data are inside Settings. Docs is Nightshift's flyout (user direction,
   * 2026-10-07: "Move all Documentation to a Docs sub menu entry. Like
   * Nightshift."): Getting Started, the query reference, and a row per guide.
   * It replaced the top-level reading rows of 2026-08-15.
   */
  /*
   * P1: Cases is a mode, carried in the code's mode chars, so the row is a
   * toggle at the top level beside Tier rather than a display preference in
   * Settings. Turning it on re-stamps the code (app.recode) and leaves the
   * environment exactly where it is, because Cases never touches the world.
   */
  var CASES_ROW = {
    act: 'cases', label: 'Cases',
    title: 'Five questions about this environment, each one proved by a query. Carried in the code, so a shared code shares them.',
    state: function () { return NS.codes.settings.cases ? 'On' : 'Off'; },
    on: function () { return !!NS.codes.settings.cases; }
  };

  /*
   * P7: the faculty board sits under Share because it is the other half of
   * sharing: Share gives a code out, the board takes students' codes back in.
   * Its pill says whether the passphrase has been given in this browser.
   */
  var BOARD_ROW = {
    act: 'board', label: 'Faculty Board',
    title: 'Paste students\' completion codes and sort them by any one mark. Behind the faculty passphrase.',
    state: function () { return facultyUnlocked() ? 'Unlocked' : 'Locked'; },
    on: function () { return facultyUnlocked(); }
  };

  var ITEMS = [
    { act: 'new', label: 'New Environment' },
    // P5: one environment per local date at the current settings, after
    // Hostbound's "Today's network", so a class can talk about the same one
    // without passing a code around.
    { act: 'daily', label: 'Today\'s Environment',
      title: 'The same environment for everyone today, at the same settings' },
    // Labelled Tier, the word the toolbar and the guides use. The popout key,
    // data-scale and scaleIdx keep the older name: scaleIdx is part of the
    // share-code packing and every harness, so it is not renamed for a label.
    { popout: 'scale', label: 'Tier', build: buildScalePopout },
    CASES_ROW,
    { act: 'load', label: 'Load Code' },

    { sec: 'Share' },
    { act: 'share', label: 'Share This Environment' },
    BOARD_ROW,

    { popout: 'settings', label: 'Settings', build: buildSettingsPopout },
    { popout: 'docs', label: 'Docs', build: buildDocsPopout },
    { act: 'about', label: 'About' }
  ];

  /*
   * Docs, Nightshift's shape: the two in-app cards first, then the guides.
   * The guides are real links that open in a new tab, so the environment on
   * screen survives reading one, and a link a person clicks is never caught
   * by a popup blocker the way a scripted window.open from file:// can be.
   */
  var GUIDES = [
    { label: 'Student Guide', href: 'docs/student.html' },
    { label: 'Faculty Guide', href: 'docs/faculty.html' },
    { label: 'Maintainer Guide', href: 'docs/maintainer.html' },
    { label: 'All Documentation', href: 'docs/index.html' }
  ];

  function buildDocsPopout(pop) {
    pop.appendChild(makeRow({ act: 'started', label: 'Getting Started',
      title: 'What Firehose is, what is on the screen, and your first five minutes' }));
    pop.appendChild(makeRow({ act: 'help', label: 'Query Reference',
      title: 'Every field, operator and stage, with examples to run' }));
    pop.appendChild(makeRow({ act: 'company', label: 'Company and Network',
      title: 'The same briefing as Company Info in the toolbar' }));
    GUIDES.forEach(function (g) {
      var a = el('a', 'drawer-item drawer-link');
      a.href = g.href;
      a.target = '_blank';
      a.rel = 'noopener';
      a.setAttribute('role', 'menuitem');
      a.setAttribute('data-link', '');
      a.title = 'Opens in a new tab, so this environment stays open';
      a.appendChild(el('span', null, g.label));
      var mark = el('span', 'drawer-link-mark', '↗');
      mark.setAttribute('aria-hidden', 'true');
      a.appendChild(mark);
      pop.appendChild(a);
    });
  }

  // Rows that live inside a popout. Declared separately so refreshBadges can
  // walk every toggle in the drawer without caring which level it sits on.
  var TOGGLES = [
    { act: 'theme', label: 'Dark Mode',
      title: 'Light, Auto, Dark. Light is the default; Auto follows the operating system.',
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
   * The Tier submenu. This is what a popout is for: five choices with a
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
    TOGGLES.concat([CASES_ROW, BOARD_ROW]).forEach(function (it) {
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
   * clicking Tier (then labelled Scale) opened a panel nowhere near it. The
   * two axes are separate decisions.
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
      // Rebuilt on every open rather than only at boot, so the Tier submenu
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
   * clicking Tier (then labelled Scale) opened a panel nowhere near it.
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
    if (act === 'cases') {
      // Like a preference, the drawer stays open and the pill flips under
      // the cursor, but this one changes the code.
      NS.app.toggleCases();
      refreshBadges();
      return;
    }
    if (act === 'theme' || act === 'hivis') {
      if (act === 'theme') cycleTheme(); else toggleHiVis();
      placeDrawer();
      var open = $('fh-menu').querySelector('.drawer-popout-parent.expanded');
      if (open) { open.classList.remove('expanded'); togglePopout(open); }
      return;
    }

    menuOpen(false);
    if (act === 'help') return modal('Query reference', NS.render.helpCard());
    if (act === 'about') return showAbout();
    if (act === 'company') return showCompany();
    if (act === 'started') return modal('Getting Started', startedCard(false));
    if (act === 'share') return modal('Share this environment', shareCard());
    if (act === 'board') return showBoard();
    if (act === 'new') return NS.app.startEnvironment(NS.codes.randomCode());
    if (act === 'daily') {
      // Opening the code already on screen would rebuild it and then offer
      // to resume the work just saved, so say where the student already is.
      var today = NS.codes.dailyCode();
      var st = NS.ui.state && NS.ui.state();
      if (st && st.w && st.w.code === today) {
        return modal('Today\'s environment', 'This is already today\'s environment at these settings. '
          + 'Everyone who chooses Today\'s Environment today, at the same settings, opens this same one.');
      }
      return NS.app.startEnvironment(today);
    }
    if (act === 'clear') return clearAllLocal();
    if (act === 'load') {
      var v = window.prompt('Environment code');
      if (v) NS.app.startEnvironment(v);
      return;
    }
  }

  /*
   * Reset the preferences and forget the saved work. Deliberately not behind
   * a confirmation: the four preferences are a toggle away from being set
   * again, and the environment on screen keeps its work in front of you; what
   * goes is the ability to get it back after a refresh, and the saved work of
   * other environments. Saving stays off until another environment opens, or
   * the next click would write this one straight back. It carries the danger
   * styling so it reads as the destructive row it is, and it says what it did.
   */
  function clearAllLocal() {
    clearLocal();
    memFaculty = false;
    board.text = '';
    refreshBadges();
    if (NS.resume) NS.resume.clearAll();
    theme = 'light';
    applyTheme();
    applyHiVis(false);
    var f = document.createDocumentFragment();
    f.appendChild(el('p', null,
      'Theme is back to Light, High Visibility is off, the faculty board is locked again, '
      + 'and saved work is gone.'));
    f.appendChild(el('p', 'fh-note',
      'Firehose stores four preferences and, for the last few environments you worked in, '
      + 'your queries and where you were, so a refresh can pick up where you left off. The '
      + 'environment on screen is unchanged, but it will not be saved again until you open '
      + 'another one.'));
    modal('Local data cleared', f);
  }

  // ---- modal content ------------------------------------------------------
  /*
   * About is the standard ECT About box (user direction, 2026-10-07:
   * Nightshift's About box is the standard for every ECT app). It comes from
   * src/iz-about.js, a byte-for-byte copy of the canonical file in Nightshift
   * that is never edited here, and it brings its own frame, so it does not use
   * the shared modal. The text is the old card's: the thesis split into the
   * one line under the name and the opening sentence, then the Izzy line with
   * what does and does not leave the machine. The box carries the Scripps and
   * McClure attribution itself, and its license sentence is the default MIT
   * one, which matches LICENSE. Dark mode is read from body.dark.
   */
  var ABOUT = {
    name: 'Firehose',
    sub: 'Centralized logging and correlation',
    about: [
      'No single machine knows what happened.',
      'An Izzy Tool @ ECT. Every environment is entirely simulated and generated from its '
        + 'share code. There is no live syslog listener, no network traffic of any kind, and no '
        + 'real data: nothing leaves this machine.'
    ],
    logo: 'images/ducky-small-canvas-clear-firehose.png',
    ohioLogo: '../Ohio-Primary-Logo.png',
    hiVis: function () { return hiVisOn(); },
    fontSize: function () {
      return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fh-fs')) || 13;
    }
  };

  // A page cached from before the iz-about.js tag still opens the box.
  function showAbout() {
    if (window.IzAbout) { window.IzAbout.show(ABOUT); return; }
    var s = document.createElement('script');
    s.src = 'src/iz-about.js';
    s.onload = function () { if (window.IzAbout) window.IzAbout.show(ABOUT); };
    document.head.appendChild(s);
  }

  /*
   * Getting Started (D10): the window a student meets first, shown once on
   * first use as "Welcome to Firehose" and on the menu under Docs ever after.
   *
   * Rebuilt on Nightshift's card (user direction, 2026-10-07: "Current Getting
   * started is bland"), which works because it is ordered the way a first
   * session runs: what the job is, where you start, what is on the screen,
   * then a numbered first five minutes. Three idea cards carry the things
   * that cannot be discovered by poking at the page, each with a query to run,
   * and every example is a chip that runs in the Collector when pressed. The
   * reference half (the grammar, tiers, guides) folds away under details, so
   * the card reads short and still answers the second visit.
   */
  function chip(q) {
    var b = el('button', 'fh-example', q);
    b.type = 'button';
    b.setAttribute('data-example', q);
    b.title = 'Run this in the Collector';
    return b;
  }

  // A sentence with chips in it: strings are text, arrays are a chip each.
  function line(tag, cls, parts) {
    var p = el(tag, cls);
    parts.forEach(function (x) {
      if (typeof x === 'string') p.appendChild(document.createTextNode(x));
      else if (x.b) p.appendChild(el('b', null, x.b));
      else if (x.code) p.appendChild(el('code', null, x.code));
      else p.appendChild(chip(x.q));
    });
    return p;
  }

  function startedCard(firstRun) {
    var f = document.createDocumentFragment();
    var st = NS.ui && NS.ui.state && NS.ui.state();
    var w = st && st.w;

    if (firstRun) {
      f.appendChild(el('p', 'fh-gs-lead',
        'This opens once, the first time. It is always on the menu under Docs, then Getting Started.'));
    }

    var hero = el('div', 'fh-gs-hero');
    var duck = el('img', 'fh-gs-duck');
    duck.src = 'images/ducky-small-canvas-clear-firehose.png';
    duck.alt = '';
    hero.appendChild(duck);
    var ht = el('div');
    ht.appendChild(el('p', 'fh-gs-thesis', 'No single machine knows what happened.'));
    ht.appendChild(el('p', null,
      'You are working the central log collector' + (w ? ' for ' + w.org.name + ', '
        + w.devices.length.toLocaleString() + ' device' + (w.devices.length === 1 ? '' : 's') : '')
      + '. Every device ships its syslog here, and this is the only place the whole estate has '
      + 'one timeline. A device\'s own log tells you what happened to that device; the story of '
      + 'an outage lives in how several devices\' lines interleave. Building that timeline is the skill.'));
    hero.appendChild(ht);
    f.appendChild(hero);

    var ideas = el('div', 'fh-gs-ideas');
    function idea(title, parts) {
      var c = el('div', 'fh-gs-idea');
      c.appendChild(el('div', 'fh-gs-ititle', title));
      c.appendChild(line('p', null, parts));
      ideas.appendChild(c);
    }
    idea('Severity runs backwards', ['emerg is 0 and debug is 7, so lower is worse. The language reads the way you speak: ',
      { q: 'severity<=err' }, ' is err and everything worse.']);
    idea('There are two clocks', ['The time the device claimed, and the time the collector wrote it down. Re-sort on the second: ',
      { q: 'severity<=err by arrival' }, '. Where the order changes, a clock is wrong.']);
    idea('Absence is evidence', ['A dead device sends nothing to search for. ', { q: '| silence 30m' },
      ' finds the quiet ones, and ', { q: '| gap' }, ' finds messages that never arrived.']);
    f.appendChild(ideas);

    f.appendChild(el('h3', null, 'Where you start: the Dashboard'));
    f.appendChild(line('p', null, ['Every environment opens on the ', { b: 'Dashboard' },
      ': counters across the top, then severity over time, the busiest hosts and apps, failed logins, '
      + 'log source health, sites, and the latest errors. ',
      { b: 'The search box scopes every panel' }, ' in the same language the Collector runs: try ',
      { code: 'severity<=warning' }, '. Each term shows as a pill you can remove, and pressing a legend entry, a bar '
      + 'or a host adds its term the same way. ',
      { b: 'Every panel is a search.' }, ' The query it runs is printed at its foot, and pressing that line, '
      + 'a counter or Events opens it in the Collector, so the dashboard shows you the language '
      + 'as well as the numbers.']));
    f.appendChild(line('p', null, ['When you are ready to work, press ', { b: 'Collector' },
      ' in the toolbar, where the Dashboard button is. The same button brings the Dashboard back.']));
    f.appendChild(line('p', null, ['Before you start, press ', { b: 'Company Info' }, ' beside it: a map of '
      + 'this company\'s sites and how their logs reach the collector, a map of one site from the provider down '
      + 'to the access switches, the address plan, and what each kind of device logs.']));

    f.appendChild(el('h3', null, 'The Collector'));
    var panes = el('ul', 'fh-gs-list');
    panes.appendChild(line('li', null, [{ b: 'Devices' }, ', on the left: the inventory. The dot shows how recently '
      + 'each device was heard, so one going quiet greys out by itself. Click a device to filter the stream to it. '
      + 'The box above filters the list: words match a name, role, site or address, and ', { code: 'role=web' },
      ' style terms narrow it.']));
    panes.appendChild(line('li', null, [{ b: 'Collector' }, ', in the middle: the received stream and the query bar, '
      + 'where the work happens. ', { b: 'raw' }, ' shows the exact bytes off the wire; ', { b: 'grid' },
      ' decodes them into columns.']));
    panes.appendChild(line('li', null, [{ b: 'Detail' }, ', on the right: click any message to decode it, the PRI '
      + 'arithmetic spelled out, both clocks, and the device that sent it.']));
    panes.appendChild(line('li', null, ['Drag the gap between two panes to resize them; double-click a gap to put it back. ',
      { b: 'Builder' }, ', beside each filter box, writes a term from dropdowns when you know what you want but not '
      + 'how to say it, and shows you the syntax before it adds it.']));
    f.appendChild(panes);

    f.appendChild(el('h3', null, 'Your first five minutes'));
    var steps = el('ol', 'fh-gs-steps');
    steps.appendChild(line('li', null, ['Read the Dashboard. Find the host with the most errors, press its name, and read the search it wrote.']));
    steps.appendChild(line('li', null, ['Search for a word: ', { q: 'timeout' },
      '. A query with no operators greps the host, app, severity, facility and message.']));
    steps.appendChild(line('li', null, ['Click a message and read Detail: the PRI, both clocks, and who sent it.']));
    steps.appendChild(line('li', null, ['Ask an aggregation question: ', { q: 'severity<=err | count by host | sort desc' },
      '. One host far above the rest is a lead you would never reach by scrolling.']));
    steps.appendChild(line('li', null, ['Narrow it in time: ', { q: 'severity<=err last 30m' },
      ', then ask who else spoke in the same minutes. One device\'s log is never the whole story.']));
    steps.appendChild(line('li', null, ['Ask what is missing: ', { q: '| silence 30m' },
      '. Check the status column before you blame a quiet device: some are decommissioned on purpose.']));
    f.appendChild(steps);

    f.appendChild(el('h3', null, 'More when you want it'));
    var tiers = el('details', 'fh-gs-more');
    tiers.appendChild(el('summary', null, 'The five tiers'));
    var tl = el('dl', 'fh-kv');
    NS.model.TIERS.forEach(function (t) {
      tl.appendChild(el('dt', null, t.name));
      tl.appendChild(el('dd', null, t.note));
    });
    tiers.appendChild(tl);
    tiers.appendChild(el('p', 'fh-note', 'Choose one from the menu under Tier. Each is a new environment.'));
    f.appendChild(tiers);

    // P1: the practice mode, named here so a student knows it exists.
    var cases = el('details', 'fh-gs-more');
    cases.appendChild(el('summary', null, 'Cases: five questions to practise on'));
    cases.appendChild(el('p', null, 'Turn on Cases from the menu and a panel asks five questions about '
      + 'this environment, one per skill. You answer from the query box, every query counts toward '
      + 'par, three misses or Show me reveal the answer, and each finished case shows the query that '
      + 'finds it. Solve all five and you earn the code for the next tier up, with badges for the '
      + 'habits your queries showed, and a hand-in report of it all to copy or download.'));
    f.appendChild(cases);

    var grammar = el('details', 'fh-gs-more');
    grammar.appendChild(el('summary', null, 'The query language on one card'));
    grammar.appendChild(el('div', 'fh-pre', NS.query.HELP.lines.join('\n')));
    f.appendChild(grammar);

    var guides = el('details', 'fh-gs-more');
    guides.appendChild(el('summary', null, 'The full guides'));
    var gp = el('p');
    GUIDES.forEach(function (g, i) {
      if (i) gp.appendChild(document.createTextNode('  |  '));
      var a = el('a', null, g.label);
      a.href = g.href;
      a.target = '_blank';
      a.rel = 'noopener';
      gp.appendChild(a);
    });
    guides.appendChild(gp);
    guides.appendChild(el('p', 'fh-note', 'They open in a new tab, so this environment stays open. '
      + 'Share This Environment, on the menu, gives a code that rebuilds exactly what you are looking at.'));
    f.appendChild(guides);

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

    /*
     * P5: today's environment at these settings, after Hostbound's "Today's
     * network". Faculty can name it to a room without posting a code, and a
     * student can see whether the one on screen is it. The settings are the
     * environment's own, because opening a code applies its mode chars and
     * the Cases toggle re-stamps the code to match.
     */
    var today = NS.codes.dailyCode();
    f.appendChild(el('h3', null, 'Today\'s environment'));
    var tp = el('p');
    if (w && w.code === today) {
      tp.textContent = 'This is today\'s environment. Everyone who chooses Today\'s Environment '
        + 'from the menu today, at the settings below, opens this same one.';
    } else {
      tp.appendChild(document.createTextNode('Today\'s environment at these settings is '));
      tp.appendChild(el('code', null, today));
      tp.appendChild(document.createTextNode('. Everyone who chooses Today\'s Environment from the '
        + 'menu today, at the settings below, opens it.'));
    }
    tp.setAttribute('data-share-today', '');
    f.appendChild(tp);
    f.appendChild(el('p', 'fh-note',
      'It changes at midnight by this computer\'s clock. Every setting below is part of it, so a '
      + 'student on another tier, or with Cases off where yours is on, gets a different one.'));

    f.appendChild(el('h3', null, 'What the code says'));
    var kv = el('dl', 'fh-kv');
    function pair(k, v) { kv.appendChild(el('dt', null, k)); kv.appendChild(el('dd', null, v)); }
    pair('tier', NS.model.TIERS[g.scaleIdx].name);
    pair('family', NS.model.FAMILIES[g.familyIdx].label);
    pair('faults', NS.model.FAULT_COUNTS[g.faultCountIdx].label);
    pair('transport', NS.model.TRANSPORT_LEVELS[g.transportIdx].label);
    pair('hints', g.hints ? 'on' : 'off');
    pair('cases', g.cases ? 'on' : 'off');
    f.appendChild(kv);

    f.appendChild(el('p', 'fh-note',
      'The first three are mixed into the seed before generation, so changing any of them is a '
      + 'different environment. The last two are not, so toggling either changes the code without '
      + 'changing a single message. Tier is on the menu under Tier; fault family and fault '
      + 'count arrive with the fault library in milestone 3.'));

    // navigator.clipboard needs a secure context and file:// is not reliably
    // one, so the textarea is the artifact and any copy button would be a
    // silently degrading extra rather than the mechanism.
    setTimeout(function () { try { ta.select(); } catch (e) {} }, 0);
    return f;
  }

  /*
   * P7: the faculty board. board.js reads the paste and draws the table; this
   * holds the paste and the sort for the visit, and never stores either, so a
   * refresh forgets students' names and marks. Typing repaints only the board
   * under the box, so the box keeps its focus and caret.
   */
  var board = { text: '', key: 'label', dir: 1 };

  function showBoard() {
    if (!facultyUnlocked()) {
      var got = window.prompt('Faculty passphrase (' + PASS_HINT + ')');
      if (got === null) return;
      if (!unlockFaculty(got)) { window.alert('That is not the passphrase.'); return; }
      refreshBadges();
    }
    var f = document.createDocumentFragment();
    f.appendChild(el('p', null, 'Paste your students\' completion codes, one per line. Each hand-in '
      + 'report carries one on its Completion line. Anything else on a line, such as a name, labels the row.'));
    var ta = el('textarea', 'fh-copybox fh-board-input');
    ta.id = 'fh-board-input';
    ta.spellcheck = false;
    ta.wrap = 'off';
    ta.setAttribute('aria-label', 'Completion codes, one per line');
    ta.placeholder = 'Jordan Lee   FHC-...';
    ta.value = board.text;
    f.appendChild(ta);
    f.appendChild(el('p', 'fh-note', 'Nothing you paste is stored: it stays while this page is open and is '
      + 'gone after a refresh. A code is checked for typing mistakes, not forgery, so the board is for '
      + 'practice and never a grade.'));
    var out = el('div', 'fh-board-out');
    out.id = 'fh-board-out';
    f.appendChild(out);
    modal('Faculty board', f, { wide: true });
    paintBoard();
    ta.focus();
  }

  function paintBoard() {
    var out = $('fh-board-out');
    if (!out || !NS.board) return;
    out.textContent = '';
    out.appendChild(NS.board.render({ read: NS.board.read(board.text), key: board.key, dir: board.dir }));
  }

  function maybeShowWelcome() {
    if (get(WELCOME_KEY) === '1') return;
    set(WELCOME_KEY, '1');
    modal('Welcome to Firehose', startedCard(true));
  }

  // ---- init ---------------------------------------------------------------
  function init() {
    resetFFDefaults();

    var t = get(TH_KEY);
    theme = THEMES.indexOf(t) >= 0 ? t : 'light';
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

    // One delegated listener on the drawer. A tier button lives inside a
    // popout which lives inside a popout parent, so the most specific match
    // is tested first or picking a tier would only toggle the submenu.
    $('fh-menu').addEventListener('click', function (ev) {
      // A guide is a real link: let the browser open it, and only put the
      // menu away behind it.
      if (ev.target.closest('[data-link]')) { menuOpen(false); return; }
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
      if (ev.target === $('fh-modal')) { closeModal(); return; }
      // P7: the board's column headers and environments.
      var sort = ev.target.closest('[data-board-sort]');
      if (sort) {
        var k = sort.getAttribute('data-board-sort');
        if (board.key === k) board.dir = -board.dir;
        else { board.key = k; board.dir = NS.board.firstDir(k); }
        paintBoard();
        var again = $('fh-modal-body').querySelector('[data-board-sort="' + k + '"]');
        if (again) again.focus();
        return;
      }
      var open = ev.target.closest('[data-board-open]');
      if (open) {
        closeModal(true);
        NS.app.startEnvironment(open.getAttribute('data-board-open'));
      }
    });
    $('fh-modal').addEventListener('input', function (ev) {
      if (ev.target.id !== 'fh-board-input') return;
      board.text = ev.target.value;
      paintBoard();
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
    maybeShowWelcome: maybeShowWelcome, refreshBadges: refreshBadges, showCompany: showCompany
  };
})(window.Firehose = window.Firehose || {});
