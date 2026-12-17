/*
 * Firehose boot. Last module, and the only one that calls init.
 *
 *   init() ........................ wire the shell and open an environment
 *   startEnvironment(code) ........ resolve, build, take over the hash, draw
 *   current() ..................... the code on screen
 *   resumeChoice(yes) ............. answer the resume offer (U15)
 *   toggleCases() ................. turn the Cases mode on or off (P1)
 *
 * TWO GUARDS, AND THEY DO DIFFERENT JOBS.
 *
 * The last line of this file is the house boot guard. A test page that sets
 * window.__skipAppInit before loading the sources gets the real modules with
 * no boot, which is what the standard asks for from the first commit and what
 * scan.py checks.
 *
 * boot() then opens with a DOM guard. The engine is loadable on its own, by
 * testing/jsrun.py and by anything else that wants to generate a world without a
 * page, so it bails rather than throwing when the application shell is absent.
 * That is the affordance that lets every harness drive the SHIPPED code
 * instead of a copy of it, and it is the single most valuable structural
 * decision in the family.
 *
 * ORDER MATTERS IN startEnvironment: the mode is applied from the code BEFORE
 * the world is built, because scale, fault family and fault count are mixed
 * into the world seed. Building first and applying after would produce a world
 * its own code does not describe.
 */
(function (NS) {
  'use strict';

  var codeNow = '';

  function current() { return codeNow; }

  /*
   * U15: resume where you left off, Hostbound's P4 shape. The code in the
   * hash already rebuilds the same world on a refresh; what a refresh used to
   * lose is the work on top of it. resume.js keeps one snapshot per code and
   * vets it; this file decides when to save and when to offer.
   *
   * SAVED AT SAVE TIME, NOT REPORTED. Any click, keystroke, scroll or drag
   * schedules a save 400 ms later, and leaving the page saves at once. The
   * snapshot is read from the state as it stands, so no handler has to
   * remember to report a change, and a path added later is covered for free.
   *
   * OFFERED, NEVER APPLIED SILENTLY. A snapshot for the code being opened
   * puts a locked card up (Resume or Start fresh); nothing is saved while it
   * is up, so leaving the page then keeps the snapshot as it was.
   *
   * resumeAllowed() is where assignment mode (A2) will say which runs may
   * not resume. An assignment's clock, once there is one (U5), keeps running
   * while the page is closed or hidden, as Hostbound's P5 and Nightshift's
   * P8 do (user, 2026-10-07). Today every environment may resume.
   *
   * Today's environment (P5) resumes too. Hostbound saves nothing for its
   * daily network because a run there races the clock and a closed tab would
   * pause it; Firehose has no clock to race, so that reason does not apply,
   * and a refresh should not restart the day's work any more than another's.
   */
  var offer = null;       // { code, snap } while the card is up
  var saveTimer = 0;
  var fpMemo = { w: null, fp: 0 };

  function fpOf(w) {
    if (fpMemo.w !== w) fpMemo = { w: w, fp: NS.model.fingerprint(w) };
    return fpMemo.fp;
  }

  function resumeAllowed(w) { return !!w; }

  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    var st = NS.ui.state && NS.ui.state();
    if (!st || !st.w || offer || !codeNow || !resumeAllowed(st.w)) return;
    NS.resume.save(codeNow, fpOf(st.w), NS.ui.snapshot());
  }
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 400);
  }

  function offerCard(snap) {
    var R = NS.render, d = NS.resume.describe(snap);
    var f = document.createDocumentFragment();
    f.appendChild(R.el('p', null, 'You were working in this environment ' + d.when
      + ', on ' + d.where + '. Firehose kept your place.'));
    var ul = R.el('ul', 'fh-resume-list');
    if (d.query) {
      var li = R.el('li', null, 'Last query: ');
      li.appendChild(R.el('code', null, d.query));
      ul.appendChild(li);
    }
    d.parts.forEach(function (p) { ul.appendChild(R.el('li', null, p)); });
    if (ul.childNodes.length) f.appendChild(ul);
    f.appendChild(R.el('p', 'fh-note', 'Start fresh opens the same environment from the dashboard '
      + 'and forgets the saved place. The environment itself is the same either way: its code '
      + 'rebuilds it.'));
    var row = R.el('div', 'fh-resume-actions');
    var yes = R.el('button', 'fh-btn fh-btn-primary', 'Resume');
    yes.type = 'button';
    yes.setAttribute('data-action', 'resume-yes');
    var no = R.el('button', 'fh-btn', 'Start fresh');
    no.type = 'button';
    no.setAttribute('data-action', 'resume-no');
    row.appendChild(yes);
    row.appendChild(no);
    f.appendChild(row);
    return f;
  }

  function offerResume(w) {
    if (!resumeAllowed(w)) return false;
    var hosts = {};
    for (var i = 0; i < w.devices.length; i++) hosts[w.devices[i].host] = 1;
    var snap = NS.resume.load(codeNow, {
      code: codeNow, fp: function () { return fpOf(w); }, n: w.n, hosts: hosts,
      formatToggle: !!w.tier.formatToggle,
      ranges: NS.dash ? NS.dash.RANGES.map(function (r) { return r.key; }) : ['all'],
      nCases: (NS.ui.state() && NS.ui.state().cases) ? NS.ui.state().cases.list.length : 0
    });
    if (!snap) return false;
    offer = { code: codeNow, snap: snap };
    NS.menu.modal('Pick up where you left off?', offerCard(snap), { locked: true });
    return true;
  }

  function resumeChoice(yes) {
    if (!offer) return;
    var o = offer;
    offer = null;
    NS.menu.closeModal(true);
    if (o.code !== codeNow) return;
    if (yes) { NS.ui.restore(o.snap); saveSoon(); }
    else NS.resume.drop(o.code);
  }

  function startEnvironment(code) {
    var resolved = NS.codes.resolveLoadCode(code);
    if (!resolved) {
      if (NS.ui.state && NS.ui.state()) {
        var box = document.getElementById('fh-code');
        if (box) box.value = codeNow;
        NS.menu.modal('That code did not resolve',
          'A playable code looks like FH1- followed by nine characters. An assignment code '
          + 'looks like FHO- followed by two. Anything else, including a code from a sibling '
          + 'tool, is refused rather than guessed at.');
      }
      return null;
    }

    // The environment being left keeps its place, and an offer still up for
    // it is withdrawn with its snapshot untouched.
    if (offer) { offer = null; NS.menu.closeModal(true); }
    else if (codeNow) saveNow();

    // Settings before generation. See the file header.
    NS.codes.applyModeFromCode(resolved);

    var w = NS.world.build(resolved);
    if (!w) return null;

    codeNow = resolved;
    if (location.hash.replace(/^#/, '') !== resolved) {
      try { history.replaceState(null, '', '#' + resolved); }
      catch (e) { location.hash = resolved; }
    }

    NS.ui.init(w);
    NS.resume.unpause();
    offerResume(w);
    return w;
  }

  /*
   * P1: re-stamp the code with fresh mode chars WITHOUT rebuilding, as
   * Nightshift's recode does. Cases does not touch the world (seedFromCode
   * strips the mode chars), so turning it on must leave everything on screen
   * where it is and only correct the code that describes it. The saved work
   * follows its code, as Hostbound's resumeRekey does.
   */
  function recode() {
    if (!codeNow) return codeNow;
    var next = NS.codes.rebuildCodeWithMode(codeNow);
    if (!next || next === codeNow) return codeNow;
    NS.resume.drop(codeNow);
    codeNow = next;
    var st = NS.ui.state && NS.ui.state();
    if (st && st.w) st.w.code = next;
    try { history.replaceState(null, '', '#' + next); } catch (e) { location.hash = next; }
    document.title = 'Firehose ' + next + ' | Interactive Zone @ ECT';
    var box = document.getElementById('fh-code');
    if (box) box.value = next;
    return next;
  }

  function toggleCases() {
    var g = NS.codes.settings;
    g.cases = !g.cases;
    recode();
    NS.ui.setCases(g.cases);
    saveNow();
    return g.cases;
  }

  function boot() {
    // The DOM guard. Without a shell there is nothing to draw, and the modules
    // are still perfectly usable by a harness.
    if (!document.getElementById('fh-log-scroll')) return;

    NS.menu.init();

    var box = document.getElementById('fh-code');
    if (box) {
      box.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        startEnvironment(box.value);
      });
      box.addEventListener('focus', function () { box.select(); });
    }

    window.addEventListener('hashchange', function () {
      var h = location.hash.replace(/^#/, '');
      if (!h || h === codeNow) return;
      startEnvironment(h);
    });

    // U15: any interaction schedules a save; leaving the page saves now.
    // Scroll does not bubble, so it is caught on the way down.
    ['click', 'input', 'keyup', 'change', 'pointerup'].forEach(function (t) {
      document.addEventListener(t, saveSoon);
    });
    document.addEventListener('scroll', saveSoon, true);
    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') saveNow();
    });

    var fromHash = location.hash.replace(/^#/, '');
    startEnvironment(NS.codes.resolveLoadCode(fromHash) || NS.codes.randomCode());

    // A resume offer means this is not a first visit, and the card is a
    // choice that must be made, so the welcome never covers it.
    if (!offer) NS.menu.maybeShowWelcome();
  }

  NS.app = {
    init: boot, boot: boot, startEnvironment: startEnvironment, current: current,
    resumeChoice: resumeChoice, recode: recode, toggleCases: toggleCases
  };
})(window.Firehose = window.Firehose || {});

if (!window.__skipAppInit) document.addEventListener("DOMContentLoaded", Firehose.app.init);
