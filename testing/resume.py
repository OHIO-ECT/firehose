"""
U15 end to end: a refresh does not restart the work.

Drives the real index.html in Chromium, over file:// and then over HTTP
from a throwaway local server, does some work, reloads, and checks the
offer, Resume, Start fresh, two environments, Clear Local Data, a snapshot
from another world, and a Firefox user agent (whose reset clears the
preferences but must leave the snapshot to be offered).

Usage (from testing/, or with a path to it):
    /c/Python314/python resume.py

Prints ALL PASS or the failures, and exits non-zero on a failure. The pure
snapshot rules (elision, the gate, the cap) are in t_resume.js.
"""
import functools
import http.server
import pathlib
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
APP = HERE.parent
CODE = "FH1-6400C29CF"
OTHER = "FH1-6400C2AAA"
fails = []


def ok(name, cond, extra=""):
    if not cond:
        fails.append(name + (" :: " + str(extra) if extra else ""))


def ready(pg):
    pg.wait_for_function("() => Firehose.ui && Firehose.ui.state() && Firehose.ui.state().w")


def S(pg, expr):
    return pg.evaluate("() => { var S = Firehose.ui.state(); return " + expr + "; }")


def keys(pg):
    return pg.evaluate("() => Object.keys(localStorage).filter(function (k) "
                       "{ return k.indexOf('firehose.resume.') === 0; }).sort()")


def modal(pg):
    return pg.evaluate("() => ({ open: !document.getElementById('fh-modal').hidden, "
                       "title: document.getElementById('fh-modal-title').textContent, "
                       "close: !document.getElementById('fh-modal-close').hidden })")


def settle(pg):
    pg.wait_for_timeout(650)  # past the 400 ms save debounce


def work(pg):
    """The things a student does in the first few minutes."""
    pg.click("#fh-dash-btn")
    pg.fill("#fh-query", "severity<=err")
    pg.press("#fh-query", "Enter")
    pg.fill("#fh-query", "app=sshd")
    pg.press("#fh-query", "Enter")
    pg.fill("#fh-device-search", "role=core")
    pg.click("#fh-log-rows [data-row] >> nth=2")
    pg.click('[data-action="toggle-view"]')
    pg.click('#fh-tabs [data-tab="console"]')
    pg.focus("#fh-resize-dev")
    pg.keyboard.press("ArrowRight")
    pg.keyboard.press("ArrowRight")
    pg.evaluate("() => { var s = document.getElementById('fh-log-scroll'); s.scrollTop = 300; "
                "s.dispatchEvent(new Event('scroll')); }")
    settle(pg)
    return S(pg, "({ row: S.selectedRow, filter: S.deviceFilter, query: S.query, hist: S.history.slice(), "
                 "view: S.view, tab: S.tab, screen: S.screen, devPx: document.getElementById('fh-main')"
                 ".style.getPropertyValue('--fh-devices-px'), scroll: document.getElementById('fh-log-scroll').scrollTop })")


def flow(base, label, browser):
    tag = label + ": "
    ctx = browser.new_context(viewport={"width": 1500, "height": 950})
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.goto(base + "#" + CODE)
    ready(pg)
    pg.keyboard.press("Escape")  # the first-use welcome
    settle(pg)
    ok(tag + "a fresh environment saves nothing", keys(pg) == [], keys(pg))

    pg.reload(); ready(pg)
    ok(tag + "a refresh with no work offers nothing", not modal(pg)["open"], modal(pg))

    before = work(pg)
    ok(tag + "work is saved", keys(pg) == ["firehose.resume." + CODE], keys(pg))

    # The offer.
    pg.reload(); ready(pg)
    m = modal(pg)
    ok(tag + "a refresh offers to resume", m["open"] and m["title"] == "Pick up where you left off?", m)
    ok(tag + "the offer has no Close button", not m["close"])
    body = pg.inner_text("#fh-modal-body")
    ok(tag + "the offer names the last query", "app=sshd" in body, body[:200])
    ok(tag + "the offer counts the history", "2 queries in your history" in body, body[:300])
    pg.keyboard.press("Escape")
    pg.mouse.click(5, 940)
    ok(tag + "Escape and the backdrop leave the choice up", modal(pg)["open"])
    ok(tag + "nothing behind the offer was restored yet", S(pg, "S.screen") == "dash" and S(pg, "S.query") == "")
    settle(pg)
    ok(tag + "the snapshot is kept while the offer is up", keys(pg) == ["firehose.resume." + CODE])

    # Resume.
    pg.click('[data-action="resume-yes"]')
    pg.wait_for_timeout(200)
    after = S(pg, "({ row: S.selectedRow, filter: S.deviceFilter, query: S.query, hist: S.history.slice(), "
                  "view: S.view, tab: S.tab, screen: S.screen, devPx: document.getElementById('fh-main')"
                  ".style.getPropertyValue('--fh-devices-px'), scroll: document.getElementById('fh-log-scroll').scrollTop })")
    for f in ("row", "filter", "query", "hist", "view", "tab", "screen", "devPx"):
        ok(tag + "Resume brings back " + f, after[f] == before[f], "before=%r after=%r" % (before[f], after[f]))
    ok(tag + "Resume brings back the scroll", abs(after["scroll"] - before["scroll"]) <= 2, (before["scroll"], after["scroll"]))
    ok(tag + "the boxes read what they held",
       pg.input_value("#fh-query") == "app=sshd" and pg.input_value("#fh-device-search") == "role=core")
    ok(tag + "the query was run again, not restored", S(pg, "S.res && S.res.kind") == "rows")
    ok(tag + "the offer is gone", not modal(pg)["open"])

    # A draft typed but not run.
    pg.fill("#fh-query", "host=")
    settle(pg)
    pg.reload(); ready(pg)
    pg.click('[data-action="resume-yes"]')
    pg.wait_for_timeout(200)
    ok(tag + "an unsubmitted draft comes back in the box", pg.input_value("#fh-query") == "host=")
    ok(tag + "while the last run query is still the result", S(pg, "S.query") == "app=sshd")

    # Start fresh.
    pg.reload(); ready(pg)
    pg.click('[data-action="resume-no"]')
    pg.wait_for_timeout(200)
    ok(tag + "Start fresh leaves the environment at its start",
       S(pg, "S.screen") == "dash" and S(pg, "S.query") == "" and S(pg, "S.selectedRow") == -1)
    ok(tag + "Start fresh forgets the snapshot", keys(pg) == [], keys(pg))
    pg.reload(); ready(pg)
    ok(tag + "and the next refresh offers nothing", not modal(pg)["open"])

    # Two environments: leaving one keeps its place.
    work(pg)
    pg.fill("#fh-code", OTHER)
    pg.press("#fh-code", "Enter")
    ready(pg)
    ok(tag + "opening another code saves the one left", "firehose.resume." + CODE in keys(pg), keys(pg))
    ok(tag + "the new code opens fresh", not modal(pg)["open"] and S(pg, "S.query") == "")
    pg.fill("#fh-code", CODE)
    pg.press("#fh-code", "Enter")
    ready(pg)
    ok(tag + "coming back offers the first one", modal(pg)["open"])
    pg.click('[data-action="resume-yes"]')
    pg.wait_for_timeout(200)
    ok(tag + "and resumes it", S(pg, "S.query") == "app=sshd")

    # A snapshot from another world is refused and removed. Leaving the page
    # saves a good snapshot, so the bad one is written as the next page
    # starts, before the app reads it, exactly once.
    settle(pg)
    pg.evaluate("() => sessionStorage.setItem('fh-test-tamper', '1')")
    pg.add_init_script("if (sessionStorage.getItem('fh-test-tamper') === '1') { "
                       "sessionStorage.removeItem('fh-test-tamper'); "
                       "var k = 'firehose.resume.%s', s = JSON.parse(localStorage.getItem(k)); "
                       "s.fp = (s.fp + 1) >>> 0; localStorage.setItem(k, JSON.stringify(s)); }" % CODE)
    pg.reload(); ready(pg)
    ok(tag + "a snapshot from another world is not offered", not modal(pg)["open"])
    ok(tag + "and is deleted", keys(pg) == [], keys(pg))

    # Clear Local Data forgets everything and stops saving this environment.
    work(pg)
    pg.click("#fh-menu-btn")
    pg.click('[data-popout="settings"]')
    pg.click('[data-act="clear"]')
    settle(pg)
    ok(tag + "Clear Local Data removes the snapshots", keys(pg) == [], keys(pg))
    pg.keyboard.press("Escape")
    pg.keyboard.press("Escape")
    pg.fill("#fh-query", "host=x")
    pg.press("#fh-query", "Enter")
    settle(pg)
    ok(tag + "and this environment is not saved again", keys(pg) == [], keys(pg))
    pg.reload(); ready(pg)
    ok(tag + "so a refresh offers nothing", not modal(pg)["open"] or modal(pg)["title"] != "Pick up where you left off?")

    ok(tag + "no console errors", not errs, errs[:5])
    ctx.close()


def firefox(base, browser):
    """resetFFDefaults keys off the user agent, so a Chromium page that says
    Firefox runs the real reset."""
    tag = "firefox reset: "
    ctx = browser.new_context(viewport={"width": 1500, "height": 950},
                              user_agent="Mozilla/5.0 (Windows NT 10.0; rv:131.0) Gecko/20100101 Firefox/131.0")
    pg = ctx.new_page()
    pg.goto(base + "#" + CODE)
    ready(pg)
    pg.keyboard.press("Escape")
    pg.evaluate("() => Firehose.menu.setTheme('dark')")
    work(pg)
    pg.reload(); ready(pg)
    ok(tag + "the preferences are reset", pg.evaluate("() => localStorage.getItem('firehose.theme')") is None)
    m = modal(pg)
    ok(tag + "the snapshot survives and is offered", m["open"] and m["title"] == "Pick up where you left off?", m)
    ctx.close()


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


# Threaded: a browser holds a spare connection open, which would stall a
# server that answers one at a time. No address reuse, so a busy port is
# skipped rather than shared (Windows lets two servers bind one port).
class Server(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = False
    daemon_threads = True


def serve():
    handler = functools.partial(Quiet, directory=str(APP.parent))
    for port in range(18761, 18800):
        try:
            srv = Server(("127.0.0.1", port), handler)
        except OSError:
            continue
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return srv, "http://127.0.0.1:%d/%s/index.html" % (port, APP.name)
    raise SystemExit("no free port in 18761..18799")


def main():
    srv, http_base = serve()
    try:
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch()
            except Exception:  # noqa: BLE001
                browser = p.chromium.launch(channel="msedge")
            flow(APP.joinpath("index.html").as_uri(), "file", browser)
            flow(http_base, "http", browser)
            firefox(APP.joinpath("index.html").as_uri(), browser)
            browser.close()
    finally:
        srv.shutdown()
    print("\n".join(fails) if fails else "ALL PASS")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
