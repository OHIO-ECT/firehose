"""
U16 end to end: the Wazuh-style dashboard in a real page.

Drives index.html over file:// in Chromium and presses everything a student
can: a legend entry, a donut segment, a bar, a site, a column (which zooms by
writing a window), the time picker (which takes the window back out), a
pill's remove button, the search box with Enter and with Update, a search the
dashboard refuses, Add filter (the filter builder on the dashboard box),
Events, a counter, a table toggle, an alerts row and the host link inside it,
and the keyboard on a chart mark. Then a refresh, to see the search come back
with the rest of the work (U15).

Every edit is checked as text: the pills must be the search's own terms, and
every panel's printed search must start with the filter. The numbers are
proved against the engine in t_dash.js; this proves the wiring.

Usage (from testing/, or with a path to it):
    /c/Python314/python dashboard.py

Prints ALL PASS or the failures, and exits non-zero on a failure.
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
APP = HERE.parent
CODE = "FH1-6400C29CF"
fails = []


def ok(name, cond, extra=""):
    if not cond:
        fails.append(name + (" :: " + str(extra) if extra else ""))


def ready(pg):
    pg.wait_for_function("() => Firehose.ui && Firehose.ui.state() && Firehose.ui.state().w")


def S(pg, expr):
    return pg.evaluate("() => { var S = Firehose.ui.state(); return " + expr + "; }")


def pills(pg):
    return pg.evaluate("() => Array.prototype.map.call(document.querySelectorAll('#fh-dash .fh-dash-pill code'),"
                       " function (c) { return c.textContent; })")


def printed(pg):
    return pg.evaluate("() => Array.prototype.map.call(document.querySelectorAll('#fh-dash .fh-dash-q code'),"
                       " function (c) { return c.textContent; })")


def click_mark(pg, locator):
    """Press an SVG mark at a point on it: a ring segment's box centre is in
    the hole, so the point is taken a quarter of the way along its outline."""
    h = locator.element_handle()
    pt = pg.evaluate("""(e) => { var L = e.getTotalLength(), p = e.getPointAtLength(L * 0.1), m = e.getScreenCTM();
      var q = e.ownerSVGElement.createSVGPoint(); q.x = p.x; q.y = p.y; q = q.matrixTransform(m);
      var c = e.ownerSVGElement.createSVGPoint(); c.x = 88; c.y = 88; c = c.matrixTransform(m);
      return { x: q.x + (c.x - q.x) * 0.12, y: q.y + (c.y - q.y) * 0.12 }; }""", h)
    pg.mouse.click(pt["x"], pt["y"])


def main():
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Exception:  # noqa: BLE001
            browser = p.chromium.launch(channel="msedge")
        ctx = browser.new_context(viewport={"width": 1500, "height": 1000})
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.goto(APP.joinpath("index.html").as_uri() + "#" + CODE)
        ready(pg)
        pg.keyboard.press("Escape")

        ok("the dashboard is the opening screen", S(pg, "S.screen") == "dash")
        ok("it opens with no search and no pills", S(pg, "S.dashSearch") == "" and pills(pg) == [])
        ok("six counters and nine panels", pg.locator("#fh-dash .fh-dash-counter").count() == 6
           and pg.locator("#fh-dash .fh-dash-card").count() == 9)

        # A legend entry writes its term.
        first_band = pg.get_attribute("#fh-dash .fh-dash-legend [data-dash-pill] >> nth=0", "data-dash-pill")
        pg.click("#fh-dash .fh-dash-legend [data-dash-pill] >> nth=0")
        ok("a legend entry adds its term as a pill", pills(pg) == [first_band], pills(pg))
        ok("and every panel's search starts with it", all(q.startswith(first_band) for q in printed(pg) if "silence" not in q),
           printed(pg)[:3])
        msgs = S(pg, "S.dashModel.tiles.total.n")

        # A donut segment, and the same term again is not added twice.
        seg = pg.locator("#fh-dash svg.fh-dash-donut [data-dash-pill] >> nth=0")
        term = seg.get_attribute("data-dash-pill")
        click_mark(pg, seg)
        ok("a donut segment adds its term", pills(pg) == [first_band, term], pills(pg))
        seg = pg.locator("#fh-dash svg.fh-dash-donut [data-dash-pill] >> nth=0")
        if seg.get_attribute("data-dash-pill") == term:
            click_mark(pg, seg)
            ok("the same term is not added twice", pills(pg) == [first_band, term], pills(pg))
        ok("the counters narrowed", S(pg, "S.dashModel.tiles.total.n") <= msgs)

        # Remove the first pill.
        pg.click("#fh-dash [data-dash-unpill='0']")
        ok("removing a pill removes its words", pills(pg) == [term], pills(pg))

        # A column zooms: its window becomes a pill and the picker says custom.
        pg.click("#fh-dash rect.fh-dash-hit[data-dash-pill] >> nth=3")
        p3 = pills(pg)
        ok("a column writes a window", len(p3) == 2 and p3[1].startswith("between "), p3)
        ok("the picker reads the window", pg.input_value("#fh-dash-range") == "custom")
        ok("the columns are now minutes", S(pg, "S.dashModel.binMin") <= 5, S(pg, "S.dashModel.binMin"))

        # The picker takes the window back out.
        pg.select_option("#fh-dash-range", "1h")
        ok("a preset removes the written window", pills(pg) == [term], pills(pg))
        ok("and applies itself", S(pg, "S.dashRange") == "1h" and all("last 1h" in q for q in printed(pg) if "silence" not in q))
        pg.select_option("#fh-dash-range", "all")

        # Typing: Update appears, Enter applies.
        pg.fill("#fh-dash-search", "severity<=warning")
        ok("typing turns Refresh into Update", pg.inner_text("#fh-dash [data-dash-update]").strip() == "Update")
        pg.press("#fh-dash-search", "Enter")
        ok("Enter applies the search", pills(pg) == ["severity<=warning"], pills(pg))
        ok("and the search box keeps focus", pg.evaluate("() => document.activeElement.id") == "fh-dash-search")

        # A refused search keeps the panels and says why.
        before = S(pg, "S.dashModel.tiles.total.n")
        pg.fill("#fh-dash-search", "severity<=warning | count by host")
        pg.click("#fh-dash [data-dash-update]")
        ok("a stage is refused with a reason", pg.locator("#fh-dash .fh-dash-err").count() == 1
           and "Collector" in pg.inner_text("#fh-dash .fh-dash-err"))
        ok("the refused text stays in the box", pg.input_value("#fh-dash-search") == "severity<=warning | count by host")
        ok("and the panels keep the last search that worked", S(pg, "S.dashSearch") == "severity<=warning"
           and S(pg, "S.dashModel.tiles.total.n") == before)
        pg.fill("#fh-dash-search", "severity<=warning")
        pg.press("#fh-dash-search", "Enter")
        ok("a good search clears the reason", pg.locator("#fh-dash .fh-dash-err").count() == 0)

        # Add filter is the filter builder on the dashboard box.
        pg.click("#fh-dash [data-dash-addfilter]")
        ok("Add filter opens the builder", pg.evaluate("() => Firehose.builder.isOpen()"))
        pg.click("#fh-builder [data-build='add']")
        ok("the builder's term lands in the search", len(pills(pg)) == 2, pills(pg))
        ok("and the builder closes", not pg.evaluate("() => Firehose.builder.isOpen()"))

        # A bar and a site row write their terms.
        pg.click("#fh-dash .fh-dash-sname >> nth=0")
        ok("a site writes its term", any(x.startswith("site=") for x in pills(pg)), pills(pg))
        pg.evaluate("() => { document.getElementById('fh-dash-search').value = ''; }")
        pg.click("#fh-dash [data-dash-update]")
        ok("an empty search clears every pill", pills(pg) == [], pills(pg))
        pg.click("#fh-dash .fh-dash-bar >> nth=2")
        ok("a severity bar writes its term", pills(pg) == ["severity=crit"], pills(pg))

        # The keyboard on a chart mark.
        pg.focus("#fh-dash svg.fh-dash-donut [data-dash-pill] >> nth=0")
        pg.keyboard.press("Enter")
        ok("Enter on a donut segment adds its term", len(pills(pg)) == 2, pills(pg))

        # A table toggle survives a repaint.
        pg.click("#fh-dash [data-dash-table='volume']")
        ok("a table toggle shows the table", pg.locator("#fh-dash .fh-dash-table").count() == 1)
        pg.click("#fh-dash [data-dash-unpill='1']")
        ok("and it stays open across a repaint", pg.locator("#fh-dash .fh-dash-table").count() == 1)

        # The host link in an alerts row filters; the row opens.
        pg.evaluate("() => { document.getElementById('fh-dash-search').value = ''; }")
        pg.click("#fh-dash [data-dash-update]")
        host = pg.inner_text("#fh-dash .fh-dash-alink >> nth=0").strip()
        pg.click("#fh-dash .fh-dash-alink >> nth=0")
        ok("a host link in the alerts filters by it", pills(pg) == ["host=" + host], pills(pg))
        ok("and stays on the dashboard", S(pg, "S.screen") == "dash")
        row = int(pg.get_attribute("#fh-dash tr[data-dash-row] >> nth=0", "data-dash-row"))
        pg.click("#fh-dash tr[data-dash-row] >> nth=0 >> td.fh-dash-amsg")
        ok("an alerts row opens in the Collector", S(pg, "S.screen") == "collector")
        ok("decoded", S(pg, "S.selectedRow") == row, (S(pg, "S.selectedRow"), row))
        ok("on its search", pg.input_value("#fh-query").startswith("host=" + host), pg.input_value("#fh-query"))

        # Events and a counter open the Collector on the dashboard's search.
        pg.click("#fh-dash-btn")
        pg.click("#fh-dash .fh-dash-tab:not(.on)")
        ok("Events opens the Collector on the search", S(pg, "S.screen") == "collector" and pg.input_value("#fh-query") == "host=" + host)
        pg.click("#fh-dash-btn")
        pg.click("#fh-dash .fh-dash-counter >> nth=1")
        ok("a counter opens its search", pg.input_value("#fh-query") == "host=" + host + " severity<=err", pg.input_value("#fh-query"))

        # A refresh brings the search back with the rest of the work.
        pg.click("#fh-dash-btn")
        pg.wait_for_timeout(600)
        pg.reload()
        ready(pg)
        if pg.locator("[data-action='resume-yes']").count():
            pg.click("[data-action='resume-yes']")
        pg.wait_for_timeout(300)
        ok("the dashboard search comes back after a refresh", S(pg, "S.dashSearch") == "host=" + host and pills(pg) == ["host=" + host],
           (S(pg, "S.dashSearch"), pills(pg)))

        ok("no console errors", not errs, errs[:5])
        browser.close()
    print("\n".join(fails) if fails else "ALL PASS")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
