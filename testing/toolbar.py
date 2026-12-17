"""
U17 and U18: the toolbar fits the window at every width, the Collector's
panes do too, and nothing scrolls the page sideways.

Drives index.html in Chromium over file:// at phone, mid and wide widths, on
the dashboard and on the Collector (whose button label is wider), with the
Cases button and without it, in light and dark: the page is exactly as wide
as the window, every toolbar control lies inside it with the hamburger on
its 16px gutter, and the code shows whole wherever the row has room for it.
It also holds the wide layout to what it was (New and Company Info on the
bar above 600px, Nightshift's 14px button padding above 480px) and checks
that the controls a phone drops are still rows in the drawer.

High Visibility gets the same sweep against its own steps (the code label
goes at 760px, New and Info at 700, the phone bar at 560), with widths on
either side of each.

On the Collector screen it also counts the panes (U18): one at a time with
the switcher at 800px and below, three side by side with their splitters
above, and every pane inside the window. The three panes' floors come to
804px, so before U18 the old 760px step left 761px to 797px scrolling
sideways; the widths around both steps are swept.

Usage (from testing/, or with a path to it):
    /c/Python314/python toolbar.py

Prints ALL PASS or the failures, and exits non-zero on a failure.
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
APP = HERE.parent
CODE = "FH1-3400000AA"
WIDTHS = {
    "plain": [320, 360, 375, 390, 414, 480, 481, 560, 567, 600, 601, 640, 720, 721, 760, 761, 780,
              797, 800, 801, 803, 805, 900, 1100, 1400],
    "hivis": [320, 360, 375, 390, 414, 420, 480, 481, 535, 560, 561, 640, 682, 700, 701, 720, 724,
              760, 761, 780, 797, 800, 801, 803, 805, 900, 1100, 1400],
}
# At or below this the Collector shows one pane at a time (U18).
ONE_PANE = 800
# Where each step comes: the code label goes at or below the first, New and
# Info at or below the second, the phone bar at or below the third.
STEPS = {"plain": (720, 600, 480), "hivis": (760, 700, 560)}
# The narrowest window that shows the whole code, with Cases on and off.
WHOLE = {"plain": (360, 320), "hivis": (420, 360)}
fails = []


def ok(name, cond, extra=""):
    if not cond:
        fails.append(name + (" :: " + str(extra) if extra else ""))


MEASURE = """() => {
  function box(id) {
    var e = document.getElementById(id);
    if (!e || !e.offsetParent) return null;
    var b = e.getBoundingClientRect();
    return { l: b.left, r: b.right };
  }
  var code = document.getElementById('fh-code');
  var tools = document.querySelectorAll('.fh-toolbar .tools > *');
  var out = [];
  for (var i = 0; i < tools.length; i++) {
    var b = tools[i].getBoundingClientRect();
    if (b.width) out.push({ id: tools[i].id || tools[i].className, l: b.left, r: b.right });
  }
  return {
    vw: window.innerWidth, sw: document.documentElement.scrollWidth,
    controls: out, menu: box('fh-menu-btn'),
    newBtn: !!box('fh-new-btn'), company: !!box('fh-company-btn'),
    companyLabel: (box('fh-company-btn') && document.getElementById('fh-company-btn').innerText) || '',
    brand: !!document.querySelector('.fh-toolbar .brand').offsetParent,
    label: !!document.querySelector('.fh-code-label').offsetParent,
    padX: getComputedStyle(document.getElementById('fh-dash-btn')).paddingLeft,
    codeWhole: code.scrollWidth <= code.clientWidth,
    cases: !document.getElementById('fh-cases-btn').hidden,
    screen: Firehose.ui.state().screen,
    panes: ['fh-device-pane', 'fh-log-pane', 'fh-side-pane'].map(box).filter(Boolean),
    splitters: ['fh-resize-dev', 'fh-resize-side'].map(box).filter(Boolean).length,
    switcher: !!box('fh-paneswitch')
  };
}"""


def main():
    base = APP.joinpath("index.html").as_uri()
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Exception:  # noqa: BLE001
            browser = p.chromium.launch(channel="msedge")
        pg = browser.new_page(viewport={"width": 1400, "height": 800})
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.goto(base + "#" + CODE)
        pg.wait_for_function("() => Firehose.ui && Firehose.ui.state() && Firehose.ui.state().w")
        pg.keyboard.press("Escape")

        # The drawer still holds what a phone drops from the bar.
        pg.click("#fh-menu-btn")
        ok("New Environment is a drawer row", pg.locator('#fh-menu [data-act="new"]').count() == 1)
        pg.click('#fh-menu [data-popout="docs"]')
        ok("Company and Network is a Docs row", pg.locator('#fh-menu [data-act="company"]').count() == 1)
        pg.keyboard.press("Escape")

        def sweep(mode, theme):
            lab, mid, phone = STEPS[mode]
            for w in WIDTHS[mode]:
                pg.set_viewport_size({"width": w, "height": 800})
                pg.wait_for_timeout(30)
                m = pg.evaluate(MEASURE)
                at = "%s %s %dpx %s%s" % (mode, theme, w, m["screen"], " cases" if m["cases"] else "")
                ok(at + ": the page is as wide as the window", m["sw"] == w, m["sw"])
                for c in m["controls"]:
                    ok(at + ": %s inside the window" % c["id"], c["l"] >= 0 and c["r"] <= w, (c["l"], c["r"]))
                ok(at + ": the hamburger sits on the 16px gutter",
                   m["menu"] is not None and abs(m["menu"]["r"] - (w - 16)) < 1, m["menu"])
                if m["screen"] == "collector":
                    one = w <= ONE_PANE
                    ok(at + ": %s" % ("one pane and the switcher" if one else "three panes and two splitters"),
                       (len(m["panes"]), m["splitters"], m["switcher"]) == ((1, 0, True) if one else (3, 2, False)),
                       (len(m["panes"]), m["splitters"], m["switcher"]))
                    for pn in m["panes"]:
                        ok(at + ": a pane inside the window", pn["l"] >= 0 and pn["r"] <= w, (pn["l"], pn["r"]))
                ok(at + ": the code label", m["label"] == (w > lab), m["label"])
                if w > mid:
                    ok(at + ": New is on the bar", m["newBtn"])
                    ok(at + ": Company Info reads in full", m["companyLabel"] == "Company Info", m["companyLabel"])
                elif w > phone:
                    ok(at + ": New goes to the drawer", not m["newBtn"])
                    ok(at + ": Company Info reads Info", m["companyLabel"] == "Info", m["companyLabel"])
                else:
                    ok(at + ": New and Company Info go to the drawer", not m["newBtn"] and not m["company"])
                    ok(at + ": the brand gives way", not m["brand"])
                ok(at + ": button padding", m["padX"] == ("10px" if w <= phone else "14px"), m["padX"])
                if w >= WHOLE[mode][0 if m["cases"] else 1]:
                    ok(at + ": the code shows whole", m["codeWhole"])

        for mode in ("plain", "hivis"):
            if (mode == "hivis") != pg.evaluate("() => document.documentElement.classList.contains('fh-hivis')"):
                pg.evaluate("() => Firehose.menu.toggleHiVis()")
            for theme in ("light", "dark"):
                pg.evaluate("(t) => Firehose.menu.setTheme(t)", theme)
                for cases in (False, True):
                    if cases != pg.evaluate("() => !document.getElementById('fh-cases-btn').hidden"):
                        pg.set_viewport_size({"width": 1400, "height": 800})
                        pg.click("#fh-menu-btn")
                        pg.click('#fh-menu [data-act="cases"]')
                        pg.keyboard.press("Escape")
                    for screen in ("dash", "collector"):
                        if pg.evaluate("() => Firehose.ui.state().screen") != screen:
                            pg.evaluate("() => document.getElementById('fh-dash-btn').click()")
                        sweep(mode, theme)

        ok("no console errors", not errs, errs[:5])
        browser.close()
    print("\n".join(fails) if fails else "ALL PASS")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
