"""
P7 end to end: the completion code and the faculty board in the real page.

Drives index.html in Chromium over file:// : a full set of cases solved at
Small tier, the Completion line taken from the hand-in report, then the
Faculty Board row under Share, a wrong passphrase refused, the right one
(any case, stray spaces) unlocking it, that line and a second student's
pasted in with a name each, a mistyped code and a line of prose, sorting by
one column and reversing it, closing and reopening with the paste kept, a
student's environment opened from the board, a refresh keeping the unlock and
forgetting the paste, and Clear Local Data locking it again. Reading codes
and sorting rows are t_board.js's job; the code itself is t_cases.js's.

Usage (from testing/, or with a path to it):
    /c/Python314/python board.py

Prints ALL PASS or the failures, and exits non-zero on a failure.
"""
import pathlib
import re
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


def modal_title(pg):
    return "" if pg.is_hidden("#fh-modal") else pg.inner_text("#fh-modal-title")


def pill(pg):
    pg.click("#fh-menu-btn")
    t = pg.inner_text('#fh-menu [data-act="board"] .drawer-toggle-state')
    pg.keyboard.press("Escape")
    return t


def board_rows(pg):
    return pg.eval_on_selector_all("#fh-board-out tbody tr .fh-board-name", "els => els.map(e => e.textContent)")


def main():
    base = APP.joinpath("index.html").as_uri()
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Exception:  # noqa: BLE001
            browser = p.chromium.launch(channel="msedge")
        ctx = browser.new_context(viewport={"width": 1500, "height": 900})
        pg = ctx.new_page()
        errs, answers, unexpected = [], [], []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)

        def on_dialog(d):
            if not answers:
                unexpected.append(d.type + ": " + d.message)
                d.dismiss()
                return
            a = answers.pop(0)
            if d.type == "prompt":
                d.accept(a)
            else:
                d.accept()
        pg.on("dialog", on_dialog)

        pg.goto(base + "#" + CODE)
        ready(pg)
        pg.keyboard.press("Escape")

        # --- a finished set and its completion code ---------------------------
        small = pg.evaluate("() => Firehose.codes.mintCode({ scaleIdx: 1, familyIdx: 0, faultCountIdx: 0,"
                            " transportIdx: 1, hints: false, assign: false, cases: true }, 777)")
        pg.evaluate("(c) => { location.hash = c; }", small)
        pg.wait_for_function("(c) => Firehose.app.current() === c", arg=small)
        pg.wait_for_timeout(150)
        for a in pg.evaluate("() => Firehose.ui.state().cases.list.map(function (c) { return c.answer; })"):
            pg.fill("#fh-case-input", a)
            pg.press("#fh-case-input", "Enter")
            pg.wait_for_timeout(40)
        pg.click("[data-case-report]")
        pg.wait_for_timeout(150)
        report = pg.input_value("#fh-report-text")
        m = re.search(r"^Completion  : (FHC-[0-9A-Z]{22})$", report, re.M)
        ok("the hand-in report carries a completion code", m is not None, report[:300])
        cc = m.group(1) if m else ""
        r = pg.evaluate("(c) => Firehose.cases.readCompletion(c)", cc)
        ok("which reads back as five solved on par", r and r.get("solved") == 5 and r.get("onPar") == 5
           and r.get("env") == small, r)
        pg.click("#fh-modal-close")
        messy = pg.evaluate("""() => {
          var S = Firehose.ui.state(), K = Firehose.cases;
          var p = S.cases.list.map(function () { return { st: 'solved', q: 2, miss: 1, qs: [] }; });
          p[3] = { st: 'revealed', q: 0, miss: 3, qs: [] };
          return K.completionCode(S.w, S.cases.list, p, K.badges(S.w, S.cases.list, p));
        }""")
        typo = cc[:12] + ("B" if cc[12] == "A" else "A") + cc[13:]

        # --- the row, and the passphrase --------------------------------------
        pg.click("#fh-menu-btn")
        rows = pg.eval_on_selector_all("#fh-menu > .drawer-item", "els => els.map(e => e.firstChild.textContent)")
        pg.keyboard.press("Escape")
        i = rows.index("Share This Environment") if "Share This Environment" in rows else -1
        ok("the Faculty Board row sits under Share This Environment", i >= 0 and rows[i + 1:i + 2] == ["Faculty Board"],
           rows)
        ok("locked to begin with", pill(pg) == "Locked")

        answers[:] = ["wrong", None]
        pg.click("#fh-menu-btn")
        pg.click('#fh-menu [data-act="board"]')
        pg.wait_for_timeout(200)
        ok("a wrong passphrase opens nothing", modal_title(pg) != "Faculty board", modal_title(pg))
        ok("and leaves it locked", pill(pg) == "Locked")

        answers[:] = ["  McClure "]
        pg.click("#fh-menu-btn")
        pg.click('#fh-menu [data-act="board"]')
        pg.wait_for_timeout(200)
        ok("the passphrase opens the board, in any case", modal_title(pg) == "Faculty board", modal_title(pg))

        # --- a paste, read as it is typed -------------------------------------
        pg.fill("#fh-board-input", "Sam Park\t" + messy + "\nJordan Lee " + cc + "\nnotes from Tuesday\nCasey " + typo)
        pg.wait_for_timeout(150)
        ok("a row a student, by name", board_rows(pg) == ["Jordan Lee", "Sam Park"], board_rows(pg))
        out = pg.inner_text("#fh-board-out")
        ok("the mistyped code is named", "Line 4 (Casey): the check characters do not match" in out, out[-500:])
        ok("and the prose counted as skipped", "1 line with no completion code was skipped: 3." in out, out[-300:])
        pg.click('[data-board-sort="misses"]')
        pg.wait_for_timeout(100)
        ok("Misses sorts fewest first", board_rows(pg) == ["Jordan Lee", "Sam Park"], board_rows(pg))
        pg.click('[data-board-sort="misses"]')
        pg.wait_for_timeout(100)
        ok("and a second press reverses it", board_rows(pg) == ["Sam Park", "Jordan Lee"], board_rows(pg))
        ok("the column says how it is sorted",
           pg.get_attribute('#fh-board-out th[aria-sort]', "aria-sort") == "descending")
        ok("the sort button keeps the focus",
           pg.evaluate("() => document.activeElement.getAttribute('data-board-sort')") == "misses")
        pg.click('[data-board-sort="solved"]')
        pg.wait_for_timeout(100)
        ok("Solved sorts most first", board_rows(pg) == ["Jordan Lee", "Sam Park"], board_rows(pg))

        # --- closed and reopened, the paste stays; no second prompt -------------
        pg.click("#fh-modal-close")
        pg.click("#fh-menu-btn")
        pg.click('#fh-menu [data-act="board"]')
        pg.wait_for_timeout(200)
        ok("reopened without asking again", modal_title(pg) == "Faculty board" and not unexpected, unexpected)
        ok("with the paste and the sort kept", board_rows(pg) == ["Jordan Lee", "Sam Park"]
           and "Jordan Lee" in pg.input_value("#fh-board-input"))
        pg.click("#fh-modal-close")
        ok("unlocked in the menu", pill(pg) == "Unlocked")

        # --- a student's environment, opened from the board ---------------------
        pg.evaluate("() => { location.hash = Firehose.codes.randomCode(); }")
        pg.wait_for_timeout(300)
        if modal_title(pg):
            pg.keyboard.press("Escape")
        pg.click("#fh-menu-btn")
        pg.click('#fh-menu [data-act="board"]')
        pg.wait_for_timeout(150)
        env = pg.get_attribute("#fh-board-out [data-board-open]", "data-board-open")
        pg.click("#fh-board-out [data-board-open]")
        pg.wait_for_timeout(400)
        if modal_title(pg) == "Pick up where you left off?":
            pg.click('[data-action="resume-yes"]')
            pg.wait_for_timeout(200)
        ok("Open takes the board to that environment", pg.evaluate("() => Firehose.app.current()") == env,
           (env, pg.evaluate("() => Firehose.app.current()")))
        ok("and puts the board away", modal_title(pg) != "Faculty board")

        # --- a refresh keeps the unlock and forgets the paste -------------------
        pg.reload()
        ready(pg)
        if modal_title(pg) == "Pick up where you left off?":
            pg.click('[data-action="resume-no"]')
            pg.wait_for_timeout(150)
        ok("a refresh keeps it unlocked", pill(pg) == "Unlocked")
        pg.click("#fh-menu-btn")
        pg.click('#fh-menu [data-act="board"]')
        pg.wait_for_timeout(150)
        ok("and forgets the paste", modal_title(pg) == "Faculty board" and pg.input_value("#fh-board-input") == "")
        ok("nothing pasted was stored", pg.evaluate(
            "() => Object.keys(localStorage).every(function (k) { return (localStorage.getItem(k) || '').indexOf('Jordan Lee') < 0; })"))
        pg.click("#fh-modal-close")

        # --- Clear Local Data locks it again -------------------------------------
        pg.click("#fh-menu-btn")
        pg.click('#fh-menu [data-popout="settings"]')
        pg.click('#fh-menu [data-act="clear"]')
        pg.wait_for_timeout(150)
        ok("Clear Local Data says the board is locked", "faculty board is locked" in pg.inner_text("#fh-modal-body"))
        pg.click("#fh-modal-close")
        ok("and locks it", pill(pg) == "Locked")

        ok("no unexpected dialogs", not unexpected, unexpected)
        ok("no page errors", not errs, errs)
        browser.close()

    print("FAILS:" if fails else "ALL PASS", *fails, sep="\n  ")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
