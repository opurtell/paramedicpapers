#!/usr/bin/env python3
"""App frame for the hand-written static pages.

Writes the dashboard's masthead, phone tab bar and desktop sidebar into
about.html, support.html, privacy.html, 404.html and stats.html, between
the PP-FRAME markers. Styles: css/static.css "app frame"; behaviour:
js/shell.js; icons: /icons.svg.

greg's build_static_pages.py page_shell() outputs the same markup for the
paper, topic, daily and episode pages. Change both together.

    python3 tools/frame.py          # rewrite the frames
    python3 tools/frame.py --check  # exit 1 if any page is out of date
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# (key, href, label, icon). Same order as the dashboard's tab bar.
TABS = [
    ("today", "/", "Today", "home"),
    ("papers", "/#feed", "Papers", "feed"),
    ("pd", "/#weekly", "PD", "weekly"),
    ("podcast", "/#podcast", "Podcast", "podcast"),
    ("saved", "/#saved", "Saved", "saved"),
]

# page -> (masthead label, current tab key or None, support page?)
PAGES = {
    "about.html": ("About", None, False),
    "support.html": ("Support", None, True),
    "privacy.html": ("Privacy", None, False),
    "404.html": ("Page not found", None, False),
    "stats.html": ("Site stats", None, False),
}


def icon(name):
    return f'<svg class="hi" aria-hidden="true"><use href="/icons.svg#hi-{name}"/></svg>'


def tab_links(current, indent):
    cur = ' aria-current="page"'
    return "\n".join(
        f'{indent}<a href="{href}"{cur if key == current else ""}>{icon(ic)}{label}</a>'
        for key, href, label, ic in TABS
    )


def top(label, current=None, support=False):
    """Sidebar + masthead. Goes straight after the skip link."""
    sup = ' aria-current="page"' if support else ""
    return f"""<aside class="pp-side" aria-label="Paramedic Papers">
  <a class="pp-side-head" href="/"><span class="pp-word">Paramedic Papers</span><span class="pp-kick">Prehospital research scan</span></a>
  <nav class="pp-side-nav" aria-label="App">
{tab_links(current, "    ")}
  </nav>
  <a class="pp-side-support" href="/support.html"{sup}>{icon("heart")}Support the site</a>
</aside>
<header class="pp-mast">
  <a class="pp-ib" href="/" data-pp-back aria-label="Back" title="Back">{icon("chev-left")}</a>
  <div class="pp-mast-t"><p class="pp-word">Paramedic Papers</p><p class="pp-kick">{label}</p></div>
  <div class="pp-mast-act">
    <a class="pp-ib pp-heart" href="/support.html"{sup} aria-label="Support Paramedic Papers" title="Support Paramedic Papers">{icon("heart")}</a>
    <button class="pp-ib" type="button" data-pp-theme aria-label="Switch to dark mode" title="Switch to dark mode" hidden>{icon("moon")}</button>
  </div>
</header>"""


def tabs(current=None):
    """Phone tab bar. Goes just before </body>, followed by js/shell.js."""
    return f"""<nav class="pp-tabs" aria-label="App">
{tab_links(current, "  ")}
</nav>
<script defer src="/js/shell.js?v=1"></script>"""


def block(name, html):
    return f"<!-- PP-FRAME:{name}:START -->\n{html}\n<!-- PP-FRAME:{name}:END -->"


def apply(text, label, current, support):
    for name, html in (("TOP", top(label, current, support)), ("TABS", tabs(current))):
        pat = re.compile(rf"<!-- PP-FRAME:{name}:START -->.*?<!-- PP-FRAME:{name}:END -->", re.S)
        if not pat.search(text):
            raise SystemExit(f"missing PP-FRAME:{name} markers")
        text = pat.sub(lambda m: block(name, html), text, count=1)
    return text


def main():
    check = "--check" in sys.argv
    stale = []
    for page, args in PAGES.items():
        path = ROOT / page
        old = path.read_text()
        new = apply(old, *args)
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
