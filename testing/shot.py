#!/usr/bin/env python
"""
Firehose headless visual harness. Lives in the repo's testing/ and drives the
app it sits in, so a scratch copy tests itself.

Usage (from testing/, or with a path to it):
    /c/Python314/python shot.py [CODE] [step ...]

CODE : an environment code, default FH1-3400000AA (fixed, for repeatable
       diffs). Anything starting with FH is treated as a code.
step : any of
    dash         show the dashboard (every environment opens on it)
    company      open the Company Info briefing
    collector    show the collector panes; the steps that need them do this
    range:<k>    pick a dashboard time range: all, 4h, 1h, 15m
    search:<q>   type a dashboard search and apply it (U16)
    pill:<n>     press the nth term the dashboard offers (0 based, document order)
    drill:<n>    press the nth dashboard drill down (0 based, document order)
    drag:<s>:<dx> drag splitter dev or side by dx pixels
    query:<q>    type a query and run it
    grid         switch the collector to the decoded grid
    raw          switch back to the raw wire line
    fmt          toggle the wire format (Single tier only)
    follow       turn follow mode on
    device:<n>   click the nth device in the list (0 based)
    dev:<name>   click the device with that hostname
    row:<n>      select the nth visible collector row
    tab:<name>   detail, console or context
    help         open the query reference
    menu         open the hamburger
    popout:<n>   open the hamburger and expand a submenu (scale, settings, docs)
    act:<n>      open the hamburger and click a row (share, about)
    sub:<p>/<a>  expand submenu <p> and click row <a> inside it
    welcome      keep the first-run card up (otherwise dismissed)
    dark         dark theme
    light        light theme
    hivis        toggle High-Visibility
    narrow       re-render at 700px wide to check the pane switcher
    filter:<t>   type into the device filter box
    build:<box>  open the filter builder for query or devices
    bfield:<k>   pick a field in the open builder (severity, host, last, role)
    bop:<op>     pick an operator
    bval:<v>     choose or type the value (bval2: the second time for between)
    bjoin:<j>    and, or
    badd         press Add       brun   press Add and Run
    wait:<ms>    pause

Loads index.html via file://, runs the steps, writes fhshot.png into the
sibling scratch folder (w:\\tools\\fhdev for the live app), never into the
public docroot, and prints every console message and page error. Then READ THE PNG to
self-check the layout, rather than asking the user for a screenshot of
something that can be rendered here.
"""
import sys
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
APP = HERE.parent / "index.html"
OUT = HERE.parent.parent / "fhdev" / "fhshot.png"

try:
    from playwright.sync_api import sync_playwright
except Exception as e:  # noqa: BLE001
    print("PLAYWRIGHT-MISSING:", e)
    print("Install once with:  /c/Python314/python -m pip install playwright")
    print("then:               /c/Python314/python -m playwright install chromium")
    sys.exit(2)


def run(code, steps, out=OUT, width=1600, height=1000):
    msgs = []
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Exception:  # noqa: BLE001
            # Playwright's own Chromium is not installed everywhere; the
            # system's Edge is the same engine.
            browser = p.chromium.launch(channel="msedge")
        page = browser.new_page(viewport={"width": width, "height": height})
        page.on("console", lambda m: msgs.append("console:%s %s" % (m.type, m.text)))
        page.on("pageerror", lambda e: msgs.append("pageerror: %s" % e))

        page.goto(APP.as_uri() + "#" + code)
        # The dashboard is the opening screen, so wait for a world rather than
        # for the log pane, which starts hidden behind it.
        page.wait_for_function("() => window.Firehose && Firehose.ui && Firehose.ui.state() && Firehose.ui.state().w",
                               timeout=10000)
        page.wait_for_timeout(500)

        def collector():
            if page.evaluate("() => Firehose.ui.state().screen") != "collector":
                page.click("#fh-dash-btn")
                page.wait_for_timeout(150)
        NEEDS_PANES = ("query:", "grid", "raw", "fmt", "follow", "device:", "dev:", "row:", "tab:",
                       "help", "filter:", "build:", "drag:")

        # Every harness run is a fresh browser profile, so the first-run card
        # is always up and would sit over every subsequent step. Dismiss it
        # unless the run is specifically about it.
        if "welcome" not in steps:
            if not page.is_hidden("#fh-modal"):
                page.click("#fh-modal-close")
                page.wait_for_timeout(150)

        for s in steps:
            if s.startswith(NEEDS_PANES):
                collector()
            if s == "dash":
                if page.evaluate("() => Firehose.ui.state().screen") != "dash":
                    page.click("#fh-dash-btn")
            elif s == "collector":
                collector()
            elif s == "company":
                page.click("#fh-company-btn")
            elif s.startswith("range:"):
                page.select_option("#fh-dash-range", s[6:])
            elif s.startswith("search:"):
                page.fill("#fh-dash-search", s[7:])
                page.press("#fh-dash-search", "Enter")
            elif s.startswith("pill:"):
                offers = page.query_selector_all("#fh-dash button[data-dash-pill]")
                n = int(s[5:])
                if len(offers) > n:
                    offers[n].click()
                else:
                    msgs.append("no term at index %d (dashboard offers %d)" % (n, len(offers)))
            elif s.startswith("drill:"):
                hits = page.query_selector_all("#fh-dash [data-dash-query]")
                n = int(s[6:])
                if len(hits) > n:
                    hits[n].click()
                else:
                    msgs.append("no drill down at index %d (dashboard has %d)" % (n, len(hits)))
            elif s.startswith("drag:"):
                which, dx = s[5:].split(":", 1)
                box = page.locator("#fh-resize-%s" % which).bounding_box()
                x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
                page.mouse.move(x, y)
                page.mouse.down()
                page.mouse.move(x + int(dx) / 2, y, steps=4)
                page.mouse.move(x + int(dx), y, steps=4)
                page.mouse.up()
            elif s.startswith("query:"):
                page.fill("#fh-query", s[6:])
                page.click("#fh-run")
                page.wait_for_timeout(250)
            elif s == "grid":
                if page.inner_text("#fh-log-view") == "raw":
                    page.click("#fh-log-view")
            elif s == "raw":
                if page.inner_text("#fh-log-view") == "grid":
                    page.click("#fh-log-view")
            elif s == "fmt":
                page.click("#fh-log-format")
            elif s == "follow":
                page.click("#fh-log-follow")
            elif s.startswith("device:"):
                rows = page.query_selector_all("#fh-device-rows [data-device]")
                n = int(s[7:])
                if len(rows) > n:
                    rows[n].click()
                else:
                    msgs.append("no device at index %d (list has %d)" % (n, len(rows)))
            elif s.startswith("dev:"):
                sel = '#fh-device-rows [data-device="%s"]' % s[4:]
                if page.query_selector(sel):
                    page.click(sel)
                else:
                    msgs.append("device not visible in the rendered window: %s" % s[4:])
            elif s.startswith("row:"):
                rows = page.query_selector_all("#fh-log-rows [data-row]")
                n = int(s[4:])
                if len(rows) > n:
                    rows[n].click()
                else:
                    msgs.append("no collector row at index %d (window has %d)" % (n, len(rows)))
            elif s.startswith("tab:"):
                page.click('#fh-tabs [data-tab="%s"]' % s[4:])
            elif s == "help":
                page.click("#fh-help-btn")
            elif s == "menu":
                page.click("#fh-menu-btn")
            elif s.startswith("popout:"):
                page.click("#fh-menu-btn")
                page.wait_for_timeout(150)
                page.click('#fh-menu [data-popout="%s"]' % s[7:])
            elif s.startswith("sub:"):
                pop, act = s[4:].split("/", 1)
                if page.is_hidden("#fh-menu"):
                    page.click("#fh-menu-btn")
                    page.wait_for_timeout(150)
                if not page.query_selector('[data-popout="%s"].expanded' % pop):
                    page.click('#fh-menu [data-popout="%s"]' % pop)
                    page.wait_for_timeout(150)
                page.click('#fh-menu [data-popout-for="%s"] [data-act="%s"]' % (pop, act))
            elif s.startswith("act:"):
                page.click("#fh-menu-btn")
                page.wait_for_timeout(120)
                page.click('#fh-menu [data-act="%s"]' % s[4:])
            elif s == "welcome":
                pass                      # handled before the step loop
            elif s == "dark":
                page.evaluate("() => Firehose.menu.setTheme('dark')")
            elif s == "light":
                page.evaluate("() => Firehose.menu.setTheme('light')")
            elif s == "hivis":
                page.evaluate("() => Firehose.menu.toggleHiVis()")
            elif s == "narrow":
                page.set_viewport_size({"width": 700, "height": height})
                page.wait_for_timeout(200)
            elif s.startswith("filter:"):
                page.fill("#fh-device-search", s[7:])
            elif s.startswith("build:"):
                page.click("#fh-query-build" if s[6:] == "query" else "#fh-device-build")
            elif s.startswith(("bfield:", "bop:", "bval:", "bval2:", "bjoin:")):
                name, val = s.split(":", 1)
                ctl = {"bfield": "field", "bop": "op", "bval": "value",
                       "bval2": "value2", "bjoin": "join"}[name]
                sel = '#fh-builder [data-build-ctl="%s"]' % ctl
                if page.eval_on_selector(sel, "e => e.tagName") == "SELECT":
                    page.select_option(sel, val)
                else:
                    page.fill(sel, val)
            elif s in ("badd", "brun"):
                page.click('#fh-builder [data-build="%s"]' % ("add" if s == "badd" else "run"))
            elif s.startswith("wait:"):
                page.wait_for_timeout(int(s[5:]))
            else:
                msgs.append("unknown-step: %s" % s)
            page.wait_for_timeout(200)

        page.wait_for_timeout(250)
        pathlib.Path(out).parent.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(out))

        # A few facts worth printing beside the picture.
        try:
            info = page.evaluate("""() => {
              var S = Firehose.ui.state();
              if (!S || !S.w) return {error: 'no world'};
              var w = S.w;
              return {
                code: w.code, tier: w.tier.name, org: w.org.name,
                devices: w.devices.length, events: w.n,
                sites: w.sites.map(function (s) { return s.name + '/' + s.tzLabel; }),
                view: S.view, forceFmt: S.forceFmt, follow: S.follow,
                query: S.query,
                result: S.res ? (S.res.kind + ' ' + S.res.total + ' in ' + S.res.ms + 'ms') : 'none',
                theme: document.body.classList.contains('dark') ? 'dark' : 'light',
                modal: !document.getElementById('fh-modal').hidden,
                deviceFilter: S.deviceFilter, devicesShown: S.deviceList.length,
                builder: Firehose.builder.isOpen(), screen: S.screen, range: S.dashRange,
                panes: ['fh-device-pane', 'fh-log-pane', 'fh-side-pane'].map(function (id) {
                  return Math.round(document.getElementById(id).getBoundingClientRect().width); })
              };
            }""")
        except Exception as ex:  # noqa: BLE001
            info = {"error": str(ex)}
        browser.close()

    print("WROTE", out)
    print("world:", info)
    if msgs:
        print("---- console / page ----")
        for m in msgs:
            print(m)
    else:
        print("no console messages or page errors")
    return msgs


if __name__ == "__main__":
    argv = sys.argv[1:]
    code = "FH1-3400000AA"
    if argv and argv[0].upper().startswith("FH"):
        code = argv[0].upper()
        argv = argv[1:]
    run(code, argv)
