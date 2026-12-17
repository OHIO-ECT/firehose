"""
P1 to P6 end to end: the Cases mode in the real page.

Drives index.html in Chromium over file:// and works through all five
cases: turning the mode on from the menu (the code changes, the world does
not), a blank answer that costs nothing, a miss, queries counting toward par
(a repeat does not, a reveal chip does not), a right answer, Show me, three
misses revealing a case, the completion card, a refresh resuming the cases
and the panel, turning the mode off, an FHO- code carrying the mode, and the
panel lying over the panes on a narrow window. The answers and the engine's
agreement with them are t_cases.js's job; this checks the page.

Usage (from testing/, or with a path to it):
    /c/Python314/python cases.py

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


def st(pg):
    return pg.evaluate("""() => {
      var S = Firehose.ui.state(), c = S.cases;
      return {
        code: Firehose.app.current(), hash: location.hash.slice(1),
        fp: Firehose.model.fingerprint(S.w),
        on: !!c, btn: !document.getElementById('fh-cases-btn').hidden,
        open: !document.getElementById('fh-cases').hidden,
        bodyOpen: document.body.classList.contains('fh-cases-open'),
        margin: parseFloat(getComputedStyle(document.getElementById('fh-main')).marginRight) || 0,
        prog: c ? c.prog.map(function (p) { return p.st + ':' + p.q + ':' + p.miss; }) : null,
        answers: c ? c.list.map(function (x) { return x.answer; }) : null,
        msg: (document.querySelector('.fh-case-msg') || {}).textContent || '',
        marks: Array.prototype.map.call(document.querySelectorAll('.fh-case-mark'), function (m) { return m.textContent; }),
        done: !!document.querySelector('.fh-case-done'),
        box: document.getElementById('fh-query').value
      };
    }""")


def answer(pg, text):
    pg.fill("#fh-case-input", text)
    pg.press("#fh-case-input", "Enter")
    pg.wait_for_timeout(60)


def query(pg, text):
    pg.fill("#fh-query", text)
    pg.press("#fh-query", "Enter")
    pg.wait_for_timeout(60)


def menu_cases(pg):
    pg.click("#fh-menu-btn")
    pg.click('#fh-menu [data-act="cases"]')
    pill = pg.inner_text('#fh-menu [data-act="cases"] .drawer-toggle-state')
    pg.keyboard.press("Escape")
    return pill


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

        s0 = st(pg)
        ok("a code without the mode has no cases", not s0["on"] and not s0["btn"] and not s0["open"])

        # --- turning the mode on --------------------------------------------
        pill = menu_cases(pg)
        s1 = st(pg)
        ok("the menu pill reads On", pill == "On", pill)
        ok("the code changes only in its mode chars", s1["code"] != CODE and s1["code"][6:] == CODE[6:], s1["code"])
        ok("and the address bar follows", s1["hash"] == s1["code"])
        ok("the world is untouched", s1["fp"] == s0["fp"])
        ok("the Cases button and the panel appear", s1["on"] and s1["btn"] and s1["open"] and s1["bodyOpen"])
        ok("the panel takes its width off the panes", s1["margin"] > 300, s1["margin"])
        A = s1["answers"]
        ok("five cases", len(A) == 5, A)

        # --- case 1: a blank, a miss, queries, then right --------------------
        answer(pg, "   ")
        ok("a blank answer is not a miss", st(pg)["prog"][0] == "open:0:0", st(pg)["prog"][0])
        answer(pg, "not-a-device-01")
        s = st(pg)
        ok("a wrong answer is a miss", s["prog"][0] == "open:0:1", s["prog"][0])
        ok("and says how many tries are left", "2 tries left" in s["msg"], s["msg"])
        pg.click("#fh-dash-btn")
        query(pg, "severity<=err")
        query(pg, "severity<=err")
        query(pg, "app=sshd")
        ok("each new query counts toward the case, a repeat does not", st(pg)["prog"][0] == "open:2:1", st(pg)["prog"][0])
        answer(pg, A[0].upper())
        s = st(pg)
        ok("the right answer solves it, in any case", s["prog"][0].startswith("solved"), s["prog"][0])
        ok("and it is marked against par", s["marks"][:1] == ["+1 over par, 1 miss"], s["marks"])

        # --- case 2: right with no query -------------------------------------
        answer(pg, A[1])
        ok("an answer with no query is on par", st(pg)["marks"][1:2] == ["On par"], st(pg)["marks"])

        # --- case 3: Show me ---------------------------------------------------
        pg.click("[data-case-show]")
        s = st(pg)
        ok("Show me reveals the case", s["prog"][2].startswith("revealed"), s["prog"][2])
        ok("and it is marked Revealed", s["marks"][2:3] == ["Revealed"], s["marks"])
        chips = pg.locator("[data-case-run]")
        ok("finished cases carry the query that finds them", chips.count() == 3, chips.count())
        ref = chips.nth(2).get_attribute("data-case-run")
        chips.nth(2).click()
        pg.wait_for_timeout(100)
        s = st(pg)
        ok("the chip runs that query in the Collector", s["box"] == ref, (s["box"], ref))
        ok("and does not count toward the next case", s["prog"][3] == "open:0:0", s["prog"][3])

        # --- case 4: three misses ---------------------------------------------
        for _ in range(3):
            answer(pg, "00:01" if A[3] != "00:01" else "00:02")
        s = st(pg)
        ok("three misses reveal the case", s["prog"][3] == "revealed:0:3", s["prog"][3])
        ok("and say so", "third try" in s["msg"], s["msg"])

        # --- case 5 and the completion card ----------------------------------
        ok("no badges while a case is open", pg.locator(".fh-case-badges").count() == 0)
        ok("no hand-in report while a case is open", pg.locator("[data-case-report]").count() == 0)
        answer(pg, A[4])
        s = st(pg)
        ok("the last case solves", s["prog"][4].startswith("solved"), s["prog"][4])
        ok("the completion card appears", s["done"])
        card = pg.inner_text(".fh-case-done")
        ok("it reports the marks side by side", "3 of 5" in card and "Revealed" in card and "Misses" in card, card)
        ok("revealed cases earn no ladder", pg.locator("[data-case-next]").count() == 0)
        ok("the card shows the badges", pg.locator(".fh-case-badges").count() == 1, card[-300:])
        ok("Clean Run is not earned with a case revealed", "Clean Run" not in
           pg.inner_text(".fh-case-badges").split("Not this time")[0] if "Not this time" in pg.inner_text(".fh-case-badges") else True)
        ok("and the card says only solved cases count", "Only solved cases count" in card, card[-300:])

        # --- the hand-in report (P6) -------------------------------------------
        pg.click("[data-case-report]")
        pg.wait_for_timeout(150)
        ok("the card's last button opens the hand-in report", pg.inner_text("#fh-modal-title") == "Hand-in report")
        text = pg.input_value("#fh-report-text")
        code_now = st(pg)["code"]
        ok("it names the environment", "Environment : " + code_now in text, text[:200])
        ok("it carries the marks", "Solved      : 3 of 5" in text and "Revealed    : 2" in text, text[:500])
        ok("and the queries that counted", "1. severity<=err" in text and "2. app=sshd" in text, text[:1500])
        link = pg.locator("#fh-modal-body a[download]")
        ok("there is a download link", link.count() == 1)
        ok("named for the code", link.get_attribute("download") == "firehose-" + code_now + "-cases.txt",
           link.get_attribute("download"))
        with pg.expect_download() as dl:
            link.click()
        got = open(dl.value.path(), encoding="utf-8").read()
        ok("the download is the report, word for word", got == text, (len(got), len(text)))
        pg.click('[data-action="copy-report"]')
        pg.wait_for_timeout(200)
        said = pg.inner_text("#fh-report-status")
        sel = pg.evaluate("() => { var t = document.getElementById('fh-report-text');"
                          " return t.selectionEnd - t.selectionStart === t.value.length; }")
        ok("Copy copies, or leaves the whole text selected and says how", said == "Copied." or (sel and "Ctrl+C" in said),
           (said, sel))
        pg.click("#fh-modal-close")
        pg.wait_for_timeout(100)

        # --- a refresh resumes the cases --------------------------------------
        pg.wait_for_timeout(600)
        before = st(pg)
        pg.reload()
        ready(pg)
        body = pg.inner_text("#fh-modal-body")
        ok("the resume offer mentions the cases", "Cases: 5 of 5 done" in body, body[:300])
        pg.click('[data-action="resume-yes"]')
        pg.wait_for_timeout(200)
        after = st(pg)
        ok("Resume brings every case back", after["prog"] == before["prog"], (before["prog"], after["prog"]))
        ok("with the panel open", after["open"] and after["done"])

        # --- a closed panel stays closed --------------------------------------
        pg.click("[data-case-close]")
        pg.wait_for_timeout(600)
        pg.reload()
        ready(pg)
        pg.click('[data-action="resume-yes"]')
        pg.wait_for_timeout(200)
        s = st(pg)
        ok("a closed panel comes back closed", s["on"] and s["btn"] and not s["open"] and s["margin"] == 0, s)

        # --- turning the mode off ---------------------------------------------
        pill = menu_cases(pg)
        s = st(pg)
        ok("the pill reads Off", pill == "Off", pill)
        ok("the code goes back", s["code"] == CODE, s["code"])
        ok("the button and panel go", not s["on"] and not s["btn"] and not s["open"])

        # --- an FHO- code carries the mode ------------------------------------
        fho = pg.evaluate("() => Firehose.codes.encodeOptionsCode({ scaleIdx: 2, familyIdx: 0, faultCountIdx: 0,"
                          " transportIdx: 1, hints: false, assign: false, cases: true })")
        pg.evaluate("(c) => { location.hash = c; }", fho)
        pg.wait_for_function("() => Firehose.app.current() && Firehose.app.current() !== '%s'" % CODE)
        pg.wait_for_timeout(200)
        s = st(pg)
        ok("an FHO- code with Cases opens with cases", s["on"] and s["open"] and Firehose_cases(pg), (fho, s["code"]))

        # --- the ladder: five solved at Small climbs to Campus (P3) ----------
        def solve_all(code):
            pg.evaluate("(c) => { location.hash = c; }", code)
            pg.wait_for_function("(c) => Firehose.app.current() === c", arg=code)
            pg.wait_for_timeout(150)
            if not pg.is_hidden("#fh-modal"):
                pg.keyboard.press("Escape")
            for a in pg.evaluate("() => Firehose.ui.state().cases.list.map(function (c) { return c.answer; })"):
                answer(pg, a)

        small = pg.evaluate("() => Firehose.codes.mintCode({ scaleIdx: 1, familyIdx: 0, faultCountIdx: 0,"
                            " transportIdx: 1, hints: false, assign: false, cases: true }, 777)")
        solve_all(small)
        nxt = pg.locator("[data-case-next]")
        ok("five solved earn the next tier's code", nxt.count() == 1)
        earned = [t.strip() for t in pg.locator(".fh-case-badge.is-earned .fh-case-badge-name").all_inner_texts()]
        ok("five solved on par with no misses earn Clean Run", "Clean Run" in earned, earned)
        lead = pg.inner_text(".fh-case-ladder")
        ok("named as one tier up", "Campus tier" in lead, lead)
        code2 = nxt.get_attribute("data-case-next")
        pg.click("[data-case-report]")
        pg.wait_for_timeout(150)
        text = pg.input_value("#fh-report-text")
        ok("a full solve's report hands over the next code", "Next tier   : " + code2 + " (Campus tier)" in text,
           text[:600])
        blines = [x for x in text.split("\n") if x.startswith("Badges      :")]
        ok("and names Clean Run among the badges", blines and "Clean Run" in blines[0], blines)
        pg.click("#fh-modal-close")
        pg.wait_for_timeout(100)
        nxt.click()
        pg.wait_for_function("(c) => Firehose.app.current() === c", arg=code2)
        pg.wait_for_timeout(200)
        s = st(pg)
        ok("Open it opens the next tier", pg.evaluate("() => Firehose.ui.state().w.tier.name") == "Campus")
        ok("with Cases on and a fresh set", s["on"] and s["open"] and s["prog"] == ["open:0:0"] * 5, s["prog"])
        ok("and the code in the address bar", s["hash"] == code2)

        # --- at the top there is no tier above ---------------------------------
        topc = pg.evaluate("() => Firehose.codes.mintCode({ scaleIdx: 4, familyIdx: 0, faultCountIdx: 0,"
                           " transportIdx: 1, hints: false, assign: false, cases: true }, 778)")
        solve_all(topc)
        lead = pg.inner_text(".fh-case-ladder")
        ok("at Firehose tier the ladder goes on at the top", "no tier above Firehose" in lead, lead)
        code3 = pg.locator("[data-case-next]").get_attribute("data-case-next")
        ok("with another Firehose tier code", pg.evaluate("(c) => Firehose.codes.parseCode(c).scaleIdx", code3) == 4
           and code3 != topc, code3)

        # --- narrow: the panel lies over the panes ----------------------------
        pg.set_viewport_size({"width": 900, "height": 800})
        pg.wait_for_timeout(200)
        s = st(pg)
        ok("on a narrow window the panes keep their width", s["margin"] == 0, s["margin"])

        ok("no console errors", not errs, errs[:5])
        browser.close()
    print("\n".join(fails) if fails else "ALL PASS")
    return 1 if fails else 0


def Firehose_cases(pg):
    return pg.evaluate("() => Firehose.codes.parseCode(Firehose.app.current()).cases === true")


if __name__ == "__main__":
    sys.exit(main())
