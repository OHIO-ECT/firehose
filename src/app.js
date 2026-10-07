/*
 * Firehose boot. Last module, and the only one that calls init.
 *
 *   init() ........................ wire the shell and open an environment
 *   startEnvironment(code) ........ resolve, build, take over the hash, draw
 *   current() ..................... the code on screen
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
    return w;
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

    var fromHash = location.hash.replace(/^#/, '');
    startEnvironment(NS.codes.resolveLoadCode(fromHash) || NS.codes.randomCode());

    NS.menu.maybeShowWelcome();
  }

  NS.app = { init: boot, boot: boot, startEnvironment: startEnvironment, current: current };
})(window.Firehose = window.Firehose || {});

if (!window.__skipAppInit) document.addEventListener("DOMContentLoaded", Firehose.app.init);
