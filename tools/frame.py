#!/usr/bin/env python3
"""App frame for the hand-written static pages.

Writes the dashboard's masthead, phone tab bar, desktop sidebar and footer into
about.html, support.html, privacy.html, 404.html, stats.html and inbox.html, between
the PP-FRAME markers. Styles: css/static.css "app frame"; behaviour:
js/shell.js; icons: /icons.svg.

The markup comes from tools/siteframe.py, the frame every site shares (greg's
build_static_pages.py and the Journal Club builder import the same file), with
this site's settings from /site.json. Change the frame there, not here.

    python3 tools/frame.py          # rewrite the frames
    python3 tools/frame.py --check  # exit 1 if any page is out of date
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import siteframe  # noqa: E402  (the frame every site shares)

SITE = json.loads((ROOT / "site.json").read_text())

# page -> (masthead label, current tab key or None, support page?)
PAGES = {
    "about.html": ("About", None, False),
    "support.html": ("Support", None, True),
    "privacy.html": ("Privacy", None, False),
    "404.html": ("Page not found", None, False),
    "stats.html": ("Site stats", None, False),
    "inbox.html": ("Inbox", None, False),
}


def top(label, current=None, support=False):
    """Sidebar + masthead. Goes straight after the skip link."""
    return siteframe.top(SITE, label, current, support_page=support)


def tabs(current=None):
    """Phone tab bar. Goes just before </body>, followed by js/shell.js."""
    return siteframe.phone_bar(SITE, current, v=1)


def foot(page):
    """Footer. Same links as greg's page_shell() and the app's footer."""
    return siteframe.foot(SITE, "/" + page)


def block(name, html):
    return f"<!-- PP-FRAME:{name}:START -->\n{html}\n<!-- PP-FRAME:{name}:END -->"


def apply(page, text, label, current, support):
    blocks = [("TOP", top(label, current, support)), ("TABS", tabs(current))]
    if page not in ("stats.html", "inbox.html"):  # owner-only pages keep their own data note
        blocks.append(("FOOT", foot(page)))
    for name, html in blocks:
        pat = re.compile(rf"<!-- PP-FRAME:{name}:START -->.*?<!-- PP-FRAME:{name}:END -->", re.S)
        if not pat.search(text):
            raise SystemExit(f"{page}: missing PP-FRAME:{name} markers")
        text = pat.sub(lambda m: block(name, html), text, count=1)
    return text


def main():
    check = "--check" in sys.argv
    stale = []
    for page, args in PAGES.items():
        path = ROOT / page
        old = path.read_text()
        new = apply(page, old, *args)
        if new != old:
            stale.append(page)
            if not check:
                path.write_text(new)
    if check:
        print("Out of date: " + (", ".join(stale) or "none"))
        sys.exit(1 if stale else 0)
    print("Updated: " + (", ".join(stale) or "none"))


if __name__ == "__main__":
    main()
