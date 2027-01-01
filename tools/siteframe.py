"""The page frame every site shares: masthead, desktop sidebar, phone tab bar
and footer around each static page (one front end for all sites, Dec 2026).

One copy, used by:
  - tools/frame.py here (paramedicpapers.com's hand-written pages)
  - greg's build_static_pages.py (paramedicpapers.com paper, topic, daily and
    episode pages; imports this file from its dashboard clone)
  - the Journal Club builder on greg (~/papers-sites/site/pages.py; imports this
    file from ~/papers-sites/core, a checkout of this repo)

Each site describes itself with a site.json-shaped dict (paramedicpapers.com:
/site.json here; Journal Club: sites/<slug>/site.json on greg). The frame reads:
  name, kicker                      masthead and sidebar wording
  logo                              optional: logo image above the sidebar name
  features.pd / .podcast / .cpd     which tabs the site has
  features.support                  Support link in sidebar, heart in masthead
  frame.side_links                  extra sidebar links under the tabs
  frame.cpd_tab                     false: no CPD tab on static pages even
                                    with features.cpd (paramedicpapers.com shows
                                    it in the app only once signed in)
  instagram                         footer link, if set
  foot_note                         footer disclaimer (else built from
                                    guidelines_plain)
Styles: css/static.css "app frame" (body.pp-shell). Behaviour: js/shell.js.
Icons: /icons.svg. Python 3.11, standard library only.
"""
from html import escape


def esc(s):
    """For attribute values."""
    return escape(str(s), quote=True)


def text(s):
    """For element text (keeps apostrophes readable in the source)."""
    return escape(str(s), quote=False)


def icon(name):
    return f'<svg class="hi" aria-hidden="true"><use href="/icons.svg#hi-{name}"/></svg>'


def tabs(site):
    """[(key, href, label, icon)] in the app's tab order."""
    f = site.get("features", {})
    t = [("today", "/", "Today", "home"), ("papers", "/#feed", "Papers", "feed")]
    if f.get("pd"):
        t.append(("pd", "/#weekly", "PD", "weekly"))
    if f.get("podcast"):
        t.append(("podcast", "/#podcast", "Podcast", "podcast"))
    if f.get("cpd") and site.get("frame", {}).get("cpd_tab", True):
        t.append(("cpd", "/#cpd", "CPD", "cpd"))
    t.append(("saved", "/#saved", "Saved", "saved"))
    return t


def phone_tabs(site):
    """Phone bar: up to four tabs, then More (opens the app's menu)."""
    return tabs(site)[:4] + [("more", "/#more", "More", "menu")]


def tabs_class(site):
    """static.css lays out five phone tabs; other counts need a class."""
    n = len(phone_tabs(site))
    return "" if n == 5 else f" tabs-{n}"


def _links(items, current, indent):
    cur = ' aria-current="page"'
    return [f'{indent}<a href="{href}"{cur if key == current else ""}>{icon(ic)}{label}</a>'
            for key, href, label, ic in items]


def top(site, label, current=None, sub=None, support_page=False):
    """Sidebar + masthead; goes straight after the skip link.
    current: tab key to light; sub: frame.side_links key to light."""
    name, name_t = esc(site["name"]), text(site["name"])
    f = site.get("features", {})
    nav = _links(tabs(site), current, "    ")
    for key, href, lab in site.get("frame", {}).get("side_links", []):
        cur = ' aria-current="page"' if key == sub else ""
        nav.append(f'    <a class="pp-side-sub" href="{href}"{cur}>{text(lab)}</a>')
    sup = ' aria-current="page"' if support_page else ""
    side_support = heart = ""
    if f.get("support"):
        side_support = f'\n  <a class="pp-side-support" href="/support.html"{sup}>{icon("heart")}Support the site</a>'
        heart = (f'\n    <a class="pp-ib pp-heart" href="/support.html"{sup} aria-label="Support {name}" '
                 f'title="Support {name}">{icon("heart")}</a>')
    logo = site.get("logo")
    mark = f'<img class="pp-logo" src="{esc(logo)}" alt="" width="40" height="40">' if logo else ""
    nl = "\n"
    return f"""<aside class="pp-side" aria-label="{name}">
  <a class="pp-side-head" href="/">{mark}<span class="pp-word">{name_t}</span><span class="pp-kick">{text(site["kicker"])}</span></a>
  <nav class="pp-side-nav" aria-label="App">
{nl.join(nav)}
  </nav>{side_support}
</aside>
<header class="pp-mast">
  <a class="pp-ib" href="/" data-pp-back aria-label="Back" title="Back">{icon("chev-left")}</a>
  <div class="pp-mast-t"><p class="pp-word">{name_t}</p><p class="pp-kick">{text(label)}</p></div>
  <div class="pp-mast-act">{heart}
    <button class="pp-ib" type="button" data-pp-theme aria-label="Switch to dark mode" title="Switch to dark mode" hidden>{icon("moon")}</button>
  </div>
</header>"""


def phone_bar(site, current=None, v=1):
    """Phone tab bar; goes just before </body>, followed by js/shell.js."""
    nl = "\n"
    return f"""<nav class="pp-tabs{tabs_class(site)}" aria-label="App">
{nl.join(_links(phone_tabs(site), current, "  "))}
</nav>
<script defer src="/js/shell.js?v={v}"></script>"""


def foot_links(site):
    f = site.get("features", {})
    out = [("/topics/", "Papers by topic"), ("/daily/", "Daily scans")]
    if f.get("podcast"):
        out.append(("/episodes/", "Podcast episodes"))
    out.append(("/about.html", "About"))
    if f.get("support"):
        out.append(("/support.html", "Support"))
    out.append(("/privacy.html", "Privacy"))
    if f.get("podcast"):
        out.append(("/feed.xml", "Podcast RSS"))
    return out


def foot_note(site):
    if site.get("foot_note"):
        return text(site["foot_note"])
    return ("Summaries are written with AI assistance from each paper's abstract. Not clinical advice: "
            f"follow {text(site['guidelines_plain'])}, and check the original paper.")


def foot(site, current_href=None):
    """Footer, the same on every page of a site."""
    cur = ' aria-current="page"'
    lines = [f'    <a href="{href}"{cur if href == current_href else ""}>{label}</a>'
             for href, label in foot_links(site)]
    if site.get("instagram"):
        lines.append(f'    <a href="{esc(site["instagram"])}" rel="noopener">Instagram</a>')
    nl = "\n"
    return f"""<footer class="sp-foot">
  <div class="sp-foot-in">
{nl.join(lines)}
    <p class="note">{foot_note(site)}</p>
  </div>
</footer>"""
