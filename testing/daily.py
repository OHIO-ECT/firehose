"""
P5 end to end: Today's Environment in the real page.

Drives index.html in Chromium over file:// : the menu row under New
Environment opens today's code at the current settings, a second press says
it is already open rather than rebuilding it, the Share card names today's
environment or says this is it, turning Cases on keeps it today's, another
tier gives that tier's code for the same day, and a refresh offers to resume
the day's work. The code itself (a date, the settings, years of distinct
days) is t_world.js's job; this checks the page.

Usage (from testing/, or with a path to it):
    /c/Python314/python daily.py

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


def ev(pg, expr):
    return pg.evaluate("() => { var S = Firehose.ui.state(); return " + expr + "; }")


def current(pg):
    return ev(pg, "Firehose.app.current()")


def daily(pg):
    return ev(pg, "Firehose.codes.dailyCode()")


def menu(pg, act):
    pg.click("#fh-menu-btn")
    pg.click('#fh-menu [data-act="%s"]' % act)
    pg.wait_for_timeout(250)


def modal(pg):
    return {"open": not pg.is_hidden("#fh-modal"), "title": pg.inner_text("#fh-modal-title"),
            "body": pg.inner_text("#fh-modal-body")}


def share(pg):
    menu(pg, "share")
    line = pg.inner_text("#fh-modal-body [data-share-today]")
    pg.click("#fh-modal-close")
    pg.wait_for_timeout(100)
    return line


def query(pg, text):
    pg.fill("#fh-query", text)
    pg.press("#fh-query", "Enter")
    pg.wait_for_timeout(100)


def main():
    base = APP.joinpath("index.html").as_uri()
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Exception:  # noqa: BLE001
            browser = p.chromium.launch(channel="msedge")
        ctx = browser.new_context(viewport={"width": 1500, "height": 900})
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.goto(base + "#" + CODE)
        ready(pg)
        pg.keyboard.press("Escape")

        rows = pg.eval_on_selector_all("#fh-menu > .drawer-item",
                                       "els => els.map(e => e.firstChild.textContent)")
        ok("the row sits under New Environment", rows[:2] == ["New Environment", "Today's Environment"], rows)

        today = daily(pg)
        ok("today's code carries this environment's settings", today[4:6] == CODE[4:6], today)
        line = share(pg)
        ok("the Share card names today's environment", today in line and "at these settings" in line, line)

        # --- the row opens it ------------------------------------------------
        menu(pg, "daily")
        ok("the row opens today's environment", current(pg) == today, current(pg))
        ok("and the address bar follows", ev(pg, "location.hash.slice(1)") == today)
        ok("on the dashboard, with nothing to resume", ev(pg, "S.screen") == "dash" and not modal(pg)["open"],
           modal(pg))
        line = share(pg)
        ok("the Share card says this is it", line.startswith("This is today's environment"), line)

        # --- a second press does not rebuild ---------------------------------
        pg.click("#fh-dash-btn")
        query(pg, "app=sshd")
        pg.evaluate("() => { window.__w0 = Firehose.ui.state().w; }")
        menu(pg, "daily")
        m = modal(pg)
        ok("a second press says it is already open", m["open"] and m["title"] == "Today's environment"
           and "already" in m["body"], m)
        ok("and leaves the work where it is",
           ev(pg, "S.w === window.__w0") and ev(pg, "S.query") == "app=sshd" and ev(pg, "S.screen") == "collector")
        pg.click("#fh-modal-close")

        # --- a refresh offers to resume the day's work -----------------------
        pg.wait_for_timeout(700)
        pg.reload()
        ready(pg)
        m = modal(pg)
        ok("a refresh offers to resume today's environment", m["open"] and m["title"] == "Pick up where you left off?", m)
        if m["open"]:
            pg.click('[data-action="resume-yes"]')
            pg.wait_for_timeout(250)
        ok("and Resume brings the query back", current(pg) == today and ev(pg, "S.query") == "app=sshd",
           (current(pg), ev(pg, "S.query")))

        # --- Cases on keeps it today's ---------------------------------------
        menu(pg, "cases")
        pg.keyboard.press("Escape")
        pg.wait_for_timeout(100)
        cur = current(pg)
        ok("turning Cases on changes the code", cur != today and cur[6:] == today[6:], cur)
        ok("and it is still today's environment at the new settings", cur == daily(pg), (cur, daily(pg)))
        line = share(pg)
        ok("which the Share card says", line.startswith("This is today's environment"), line)

        # --- another environment, another tier -------------------------------
        menu(pg, "new")
        line = share(pg)
        ok("New leaves today's environment", current(pg) != daily(pg))
        ok("and the Share card names it", daily(pg) in line, line)
        pg.click("#fh-menu-btn")
        pg.click('#fh-menu [data-popout="scale"]')
        pg.click('#fh-menu [data-popout-for="scale"] [data-scale="1"]')
        pg.wait_for_timeout(300)
        other = daily(pg)
        ok("another tier is another code for the same day", other != cur and other[6:] == today[6:], (other, today))
        line = share(pg)
        ok("which the Share card names", other in line, line)
        menu(pg, "daily")
        ok("and the row opens it", current(pg) == other, current(pg))

        ok("no page errors", not errs, errs)
        browser.close()

    print("FAILS:" if fails else "ALL PASS", *fails, sep="\n  ")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
