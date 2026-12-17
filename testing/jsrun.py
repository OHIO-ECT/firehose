#!/usr/bin/env python
"""
Firehose JS runner. Loads the shipped src/*.js files into a blank headless
page and evaluates an expression or a script file against them, so the tests
exercise the ACTUAL shipped code rather than a Python port of it.

Lives in the repo's testing/, beside the app (as ENE and Inflight keep their
suites), and loads the app it sits in, so a scratch copy tests itself.

Usage (from testing/, or with a path to it):
    /c/Python314/python jsrun.py -e "Firehose.codes.randomCode()"
    /c/Python314/python jsrun.py t_format.js

A suite named without a directory is looked for beside this file. A script
file is evaluated as a function body; whatever it returns is printed.
Console messages and page errors are always printed.

This works because src/app.js opens boot() with a DOM guard: the modules load
cleanly with no application shell present, so the generator and the query
engine can be driven directly with no page at all.
"""
import sys
import json
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
APP = HERE.parent

# Dependency order, same as index.html. Files that do not exist yet are
# skipped, so this harness is usable from the first file onward.
ORDER = [
    "rng.js", "names.js", "model.js", "codes.js",
    "eventindex.js", "query.js",
    "inventory.js", "baseline.js", "faults.js", "herrings.js",
    "transport.js", "world.js", "clock.js", "replay.js", "report.js",
    "fs.js", "shell.js",
    "render.js", "builder.js", "dash.js", "company.js", "cases.js", "board.js", "resume.js", "ui.js", "iz-about.js",
    "menu.js", "app.js",
]

try:
    from playwright.sync_api import sync_playwright
except Exception as e:  # noqa: BLE001
    print("PLAYWRIGHT-MISSING:", e)
    print("Install once with:  /c/Python314/python -m pip install playwright")
    print("then:               /c/Python314/python -m playwright install chromium")
    sys.exit(2)


def sources():
    out = []
    for name in ORDER:
        p = APP / "src" / name
        if p.exists():
            out.append((name, p.read_text(encoding="utf-8")))
    return out


def run(body, label):
    msgs = []
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Exception:  # noqa: BLE001
            # Playwright's own Chromium is not installed everywhere; the
            # system's Edge is the same engine.
            browser = p.chromium.launch(channel="msedge")
        page = browser.new_page()
        page.on("console", lambda m: msgs.append("console:%s %s" % (m.type, m.text)))
        page.on("pageerror", lambda e: msgs.append("pageerror: %s" % e))
        page.goto("about:blank")

        loaded = []
        for name, src in sources():
            try:
                page.add_script_tag(content=src)
                loaded.append(name)
            except Exception as ex:  # noqa: BLE001
                print("LOAD-FAILED %s: %s" % (name, ex))
                for m in msgs:
                    print(m)
                browser.close()
                sys.exit(1)
        print("loaded:", " ".join(loaded))

        try:
            result = page.evaluate("() => {\n" + body + "\n}")
        except Exception as ex:  # noqa: BLE001
            print("EVAL-FAILED:", ex)
            for m in msgs:
                print(m)
            browser.close()
            sys.exit(1)
        browser.close()

    print("---- %s ----" % label)
    if isinstance(result, str):
        print(result)
    else:
        print(json.dumps(result, indent=2, default=str))
    if msgs:
        print("---- console / page ----")
        for m in msgs:
            print(m)

    # A harness returning {fails: [...]} sets the exit code, so a sweep can
    # chain these without parsing the JSON back out.
    if isinstance(result, dict) and isinstance(result.get("fails"), list):
        return 1 if result["fails"] else 0
    return 0


if __name__ == "__main__":
    argv = sys.argv[1:]
    if not argv:
        print(__doc__)
        sys.exit(2)
    if argv[0] == "-e":
        sys.exit(run("return (" + " ".join(argv[1:]) + ");", "expr"))
    else:
        path = pathlib.Path(argv[0])
        if not path.exists() and (HERE / path.name).exists():
            path = HERE / path.name
        sys.exit(run(path.read_text(encoding="utf-8"), path.name))
