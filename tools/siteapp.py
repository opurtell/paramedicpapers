#!/usr/bin/env python3
"""Build another site's app page (index.html) from paramedicpapers.com's.

One front end for every site (Dec 2026): the dashboard's index.html is the
template. It carries marker comments that change nothing on
paramedicpapers.com:

  <!--F:name--> ... <!--/F:name-->   dropped on a site without features.name
  <!--T:key--> ... <!--/T-->         text, replaced by the site's value
  <!--H:key--> ... <!--/H-->         HTML, replaced by the site's value
  <!--IFNOT:name:<markup>:IFNOT-->   markup shown only on a site WITHOUT
                                     features.name (a comment here)
  <!--NAV:SIDE--> / <!--NAV:PHONE-->  sidebar and tab-bar buttons, rebuilt
                                     from the site's tabs (siteframe.tabs)

render() also swaps in the site's <head>, empties the nightly SEO blocks
(paramedicpapers.com content), drops inline scripts (other sites' CSP allows
none) and adds the site's settings as <script id="site-config">, which
js/app.js reads. The Journal Club builder on greg calls it.

    python3 tools/siteapp.py --check   # markers balanced, PP renders cleanly
"""
import json
import re
import sys
from html import escape
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import siteframe  # noqa: E402

# Text keys every other site must give (site.json or the builder's extras).
TEXT_KEYS = ("name", "kicker", "intro_head", "intro_text", "saved_empty", "tagline", "about_title")
HTML_KEYS = ("about_body",)
# siteframe tab key -> the app's view name (data-tab)
VIEW = {"today": "home", "papers": "feed", "pd": "weekly", "podcast": "podcast", "cpd": "cpd", "saved": "saved"}
PILLS = {
    "feed": '<span class="nav-pill" id="nav-count-feed"></span>',
    "saved": '<span class="nav-pill nav-pill-warm" id="nav-count-saved" hidden></span>',
    "cpd": '<span class="nav-pill" id="nav-cpd-hours" hidden></span>',
}
IFNOT_RE = re.compile(r"<!--IFNOT:(\w+):(.*?):IFNOT-->", re.S)
F_RE = re.compile(r"<!--F:(\w+)-->(.*?)<!--/F:\1-->", re.S)
T_RE = re.compile(r"<!--T:(\w+)-->(.*?)<!--/T-->", re.S)
H_RE = re.compile(r"<!--H:(\w+)-->(.*?)<!--/H-->", re.S)
NAV_RE = re.compile(r"<!--NAV:(SIDE|PHONE)-->(.*?)<!--/NAV:\1-->", re.S)
SEO_RE = re.compile(r"(<!-- SEO:(\w+):START -->).*?(<!-- SEO:\2:END -->)", re.S)
INLINE_RE = re.compile(r"[ \t]*<script(?![^>]*\bsrc=)(?![^>]*type=\"application/(?:ld\+)?json\")"
                       r"(?![^>]*type=\"speculationrules\")[^>]*>.*?</script>\n?", re.S)
HEAD_RE = re.compile(r"<head>.*?</head>", re.S)


def ico(name):
    return f'<svg class="hi ico" aria-hidden="true"><use href="#hi-{name}"/></svg>'


def nav_side(site):
    out = []
    for key, _href, label, icon in siteframe.tabs(site):
        v = VIEW[key]
        cur = ' aria-current="page"' if v == "home" else ""
        out.append(f'      <button class="nav-item" data-tab="{v}" type="button"{cur}>{ico(icon)}{label}{PILLS.get(v, "")}</button>')
    for _key, href, label in site.get("frame", {}).get("side_links", []):
        about = ' data-about aria-haspopup="dialog"' if href == "/about.html" else ""
        out.append(f'      <a class="nav-item nav-item-sub" href="{href}"{about}>{escape(label, quote=False)}</a>')
    return "\n".join(out) + "\n"


def nav_phone(site):
    out = []
    for key, _href, label, icon in siteframe.phone_tabs(site):
        v = VIEW.get(key, key)
        cur = ' aria-current="page"' if v == "home" else ""
        more = ' aria-haspopup="dialog"' if v == "more" else ""
        out.append(f'    <button class="tab" data-tab="{v}" type="button"{cur}{more}>{ico(icon)}{label}</button>')
    return "\n".join(out) + "\n"


def check_balanced(html):
    """Every opening marker has its closing one, nothing left over."""
    errors = []
    rest = html
    for rx in (F_RE, T_RE, H_RE, NAV_RE, IFNOT_RE):
        rest = rx.sub("", rest)
    for left in re.findall(r"<!--/?(?:F|T|H|NAV):?\w*-->", rest):
        errors.append(f"unbalanced marker {left}")
    return errors


def render(html, site, head, extra=None):
    """html: the dashboard's index.html. site: the site's settings (features,
    frame.side_links, wording). head: the full <head>...</head> to use.
    extra: wording not in site.json (e.g. about_body, tagline)."""
    words = {**site, **(extra or {})}
    feats = site.get("features", {})
    missing = [k for k in TEXT_KEYS + HTML_KEYS if not words.get(k)]
    if missing:
        raise ValueError("site settings lack: " + ", ".join(missing))
    errors = check_balanced(html)
    if errors:
        raise ValueError("; ".join(errors))

    out = HEAD_RE.sub(lambda m: head.strip(), html, count=1)
    while True:  # innermost first, so nesting works
        new = F_RE.sub(lambda m: m.group(2) if feats.get(m.group(1)) else "", out)
        if new == out:
            break
        out = new
    out = IFNOT_RE.sub(lambda m: "" if feats.get(m.group(1)) else m.group(2), out)
    out = T_RE.sub(lambda m: escape(str(words[m.group(1)]), quote=False), out)
    out = H_RE.sub(lambda m: str(words[m.group(1)]), out)
    out = NAV_RE.sub(lambda m: nav_side(site) if m.group(1) == "SIDE" else nav_phone(site), out)
    logo = site.get("logo")
    out = out.replace("<!--LOGO-->", f'\n      <img class="site-logo" src="{escape(logo)}" alt="" width="40" height="40">'
                      if logo else "", 1)
    out = out.replace("<body>", f'<body data-site-name="{escape(site["name"])}">', 1)
    out = out.replace('<nav class="tabbar"', f'<nav class="tabbar{siteframe.tabs_class(site)}"', 1)
    out = SEO_RE.sub(lambda m: m.group(1) + m.group(3), out)
    # Notes for paramedicpapers.com editors mean nothing on other sites.
    out = re.sub(r"[ \t]*<!--(?! SEO:)(?!\[)(?!/?email_off).*?-->\n?", "", out, flags=re.S)
    out = INLINE_RE.sub("", out)
    config = {k: site[k] for k in ("slug", "name", "short_name", "domain", "brand", "scan_due", "features")
              if k in site}
    blob = json.dumps(config, ensure_ascii=False).replace("</", "<\\/")
    tag = '  <script defer src="js/safe-html.js'
    if tag not in out:
        raise ValueError("no safe-html.js script tag to put site-config before")
    out = out.replace(tag, f'  <script type="application/json" id="site-config">{blob}</script>\n{tag}', 1)
    return out


def main():
    root = Path(__file__).resolve().parent.parent
    html = (root / "index.html").read_text()
    errors = check_balanced(html)
    pp = json.loads((root / "site.json").read_text())
    # Paramedic Papers through the renderer: every marker must resolve.
    try:
        render(html, pp, "<head></head>", {k: "x" for k in TEXT_KEYS + HTML_KEYS})
    except ValueError as e:
        errors.append(str(e))
    if "--check" in sys.argv:
        print("Markers: " + ("; ".join(errors) if errors else "ok"))
        sys.exit(1 if errors else 0)
    print(__doc__)


if __name__ == "__main__":
    main()
