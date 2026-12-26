/* ============================================================
   Paramedic Papers — app logic (mobile news-app redesign)
   Reads the same data/papers.json schema as the previous build.

   One front end for every site (Dec 2026): the Journal Club sites
   (physio., nursing.journalclub.au, ...) run this same file. Their
   build adds <script type="application/json" id="site-config"> with
   the site's settings; without it this is paramedicpapers.com with
   every feature on. Feature parts check on('podcast') etc., and every
   view or panel the page leaves out is skipped.
   ============================================================ */

(function () {
  'use strict';

  /* All markup goes in through js/safe-html.js (Trusted Types policy). */
  var setHTML = window.ppSetHTML;

  var SITE = (function () {
    var pp = {
      name: 'Paramedic Papers', scan_due: '~5:30 am',
      features: { pd: true, podcast: true, support: true, signup: true, posts: true, offline: true, cpd: true }
    };
    var el = document.getElementById('site-config');
    if (!el) return pp;
    try {
      var s = JSON.parse(el.textContent);
      s.features = s.features || {};
      return s;
    } catch (e) { return pp; }
  })();
  function on(feature) { return !!SITE.features[feature]; }

  var SAVED_KEY = 'pp:saved';
  var POS_KEY = 'pp:pos';    /* episode date -> seconds listened */
  var RATE_KEY = 'pp:rate';
  var RATES = [1, 1.25, 1.5];

  /* Matches the desktop layer in css/style.css. Above it the sidebar takes
     over navigation, search lives in the header and the Feed gains two
     extra filters; below it the mobile layout is untouched. */
  var DESKTOP = window.matchMedia('(min-width: 60em)');
  function isWide() { return DESKTOP.matches; }

  var state = {
    data: null,
    tab: 'home',
    query: '',
    sort: 'newest',
    pinned: [],
    highRelOnly: false,
    savedOnly: false,
    topic: '',
    feedLimit: 0,
    episodes: [],
    episodesLoaded: false,  /* the Home strip shows a placeholder until then */
    brief: null,
    playDate: null,
    rate: loadRate(),
    positions: loadJSON(POS_KEY),
    saved: loadSaved()
  };

  var $ = function (id) { return document.getElementById(id); };

  /* The CPD tracker (js/cpd.js) was behind /#cpd-beta until it launched
     (cpd/plan phase 4, Oct 2026). Old beta links land on the CPD tab. */
  if (location.hash === '#cpd-beta') {
    try { history.replaceState(null, '', location.pathname + location.search + '#cpd'); } catch (e) {}
  }
  try { localStorage.removeItem('pp:cpd-beta'); } catch (e) {}

  /* Hooks js/cpd.js fills in; app.js calls them if present. */
  var hooks = {
    openMenu: null, menuItems: null, kicker: null, onShow: null, onRender: [], paperAct: null, logPaper: null,
    /* Other podcasts for CPD (phase 5): js/podcasts.js browses, js/cpd.js logs. */
    podcastsKicker: null, logEpisode: null, episodeAct: null, podcastLogged: null, podcastStats: null, openAdd: null,
    /* Saved papers that follow an account (cpd/plan phase 6): js/cpd.js syncs. */
    savedChanged: null, savedStatus: null,
    /* Install app availability changed (js/cpd.js re-renders the More menu). */
    installChanged: null
  };

  /* The small surface js/cpd.js uses, so it doesn't reach into this file. */
  window.PP = {
    state: state,
    /* This site's settings (site-config; none = Paramedic Papers). */
    site: SITE,
    setTab: function (t, silent) { setTab(t, silent); },
    esc: function (s) { return esc(s); },
    ico: function (n, c) { return ico(n, c); },
    isWide: isWide,
    savedCount: function () { return savedPapers().length; },
    savedIds: function () { return Object.keys(state.saved); },
    setSaved: function (ids) { setSaved(ids); },
    renderSavedStatus: function () { renderSavedStatus(); },
    paperById: function (id) { return paperById(id); },
    ensureArchive: function () { return ensureArchive(); },
    hasData: function () { return !!state.data; },
    renderPapers: function () { renderPaperLists(); },
    hooks: hooks,
    renderKicker: function () { renderKicker(); },
    announce: function (t) { announce(t); },
    canInstall: function () { return canInstall(); },
    install: function (btn) { return runInstall(btn); }
  };

  /* Older Journal Club builds' CPD script looked for window.JC. Remove
     once every site serves the shared js/cpd.js (phase 4, Dec 2026). */
  window.JC = window.PP;

  document.addEventListener('DOMContentLoaded', init);

  async function init() {
    enableMoreTab();
    openMoreFromHash();
    if (on('signup')) showSignupResult();
    if (on('support')) countVisit();
    renderIntro();
    bindSkipLink();
    lightDismissFallback();
    if (on('support')) bindSupportModal();
    bindFoldSync();
    bindTabs();
    bindHome();
    bindFeed();
    if (on('podcast')) bindPodcast();
    bindSaved();
    bindMenu();
    $('btn-refresh').addEventListener('click', refresh);
    bindTheme();
    bindInstall();
    $('btn-back').addEventListener('click', function () { setTab(PARENT[state.tab] || 'home'); });
    window.addEventListener('hashchange', function () {
      if (paperFromHash()) { openPaperLink(); return; }
      if (on('posts') && postFromHash()) { openPostLink(); return; }
      if (on('podcast') && episodeFromHash()) { openEpisodeLink(); return; }
      setTab(tabFromHash(), true);
    });
    DESKTOP.addEventListener('change', syncLayout);
    syncLayout();
    if (on('offline')) registerOffline();

    /* Episodes and the PD brief don't depend on papers.json, so ask for all
       three at once rather than one after another. */
    var episodesReq = on('podcast') ? loadEpisodes() : Promise.reject(new Error('no podcast on this site'));
    var briefReq = on('pd') ? loadBrief() : Promise.reject(new Error('no PD brief on this site'));
    episodesReq.catch(function () {});  /* handled below; no unhandled-rejection noise */
    briefReq.catch(function () {});

    try {
      state.data = await loadData(false);
    } catch (err) {
      console.error(err);
      if ($('podcast-strip')) $('podcast-strip').hidden = true;
      setHTML($('feed-list'), '<p class="empty">' + (navigator.onLine === false
        ? 'You\u2019re offline and no papers are saved on this device yet. Open the site once with signal and they\u2019ll be kept for next time.'
        : 'Unable to load research data. Please try again later.') + '</p>');
      return;
    }
    markSeen();
    /* Opening on Today (the usual case): draw what's on screen, let the
       browser paint, then draw the other tabs (break-up-long-tasks). Any
       other starting view is drawn in one go so it never flashes Today. */
    if (tabFromHash() === 'home' && !paperFromHash() && !(on('posts') && postFromHash())) {
      renderFirstView();
      await yieldToMain();
      renderOtherViews();
    } else {
      renderAll();
    }
    renderOffline();
    if (savedPapers().length < Object.keys(state.saved).length) withArchive();
    if (paperFromHash()) openPaperLink();
    else if (on('posts') && postFromHash()) openPostLink();
    else setTab(tabFromHash(), true);

    /* Podcast episodes are independent of papers.json — a missing or failed
       episodes.json must never break the paper dashboard. */
    episodesReq.then(function (eps) {
      state.episodes = eps;
      state.episodesLoaded = true;
      renderPodcastStrip();
      renderEpisodes();
      renderPaperLists();
      if (episodeFromHash()) openEpisodeLink();
    }).catch(function (err) {
      if (on('podcast')) console.warn('No podcast episodes:', err && err.message);
      state.episodesLoaded = true;
      renderPodcastStrip();  /* hides the strip */
    });

    /* The PD brief is optional too: no file, no card. */
    briefReq.then(function (b) {
      state.brief = b;
      renderBrief();
    }).catch(function (err) {
      if (on('pd')) console.warn('No PD brief:', err && err.message);
      renderBrief();
    }).then(renderPdPrompt);
  }

  async function loadData(bust) {
    /* Always cache-bust: GitHub Pages caches for ~10 min, and the fun
       fact / TLDR change with each push. The query string forces a fresh
       fetch on every page load and manual refresh. */
    var url = 'data/papers.json?t=' + Date.now();
    var resp = await fetch(url, { cache: 'no-cache' });
    if (!resp.ok) throw new Error('Failed to load papers.json');
    return resp.json();
  }

  async function loadBrief() {
    var resp = await fetch('data/pd-brief.json?t=' + Date.now(), { cache: 'no-cache' });
    if (!resp.ok) throw new Error('pd-brief.json ' + resp.status);
    return resp.json();
  }

  /* ── theme: follow the device unless the reader picks Light or Dark ──
     Two-state toggle over three states (modern-web-guidance
     dark-mode-toggle): pp:theme holds 'light' or 'dark' only when the pick
     differed from the device setting at the time. Picking the device's own
     setting clears it, so the site follows the device again. A saved pick is
     kept even if the device later switches to match it. */
  var THEME_KEY = 'pp:theme';
  var THEME_BAR = { light: '#FBFAF8', dark: '#121417' };
  var DEVICE_DARK = window.matchMedia('(prefers-color-scheme: dark)');

  function savedTheme() {
    try {
      var t = localStorage.getItem(THEME_KEY);
      return t === 'light' || t === 'dark' ? t : null;
    } catch (e) { return null; }
  }
  function deviceTheme() { return DEVICE_DARK.matches ? 'dark' : 'light'; }
  /* The theme on screen right now: the reader's pick, else the device's. */
  function shownTheme() {
    return document.documentElement.getAttribute('data-theme') || deviceTheme();
  }

  function bindTheme() {
    applyTheme(savedTheme());
    $('btn-theme').addEventListener('click', function () {
      var want = shownTheme() === 'dark' ? 'light' : 'dark';
      var pick = want === deviceTheme() ? null : want;
      try {
        if (pick) localStorage.setItem(THEME_KEY, pick);
        else localStorage.removeItem(THEME_KEY);
      } catch (e) {}
      applyTheme(pick);   // applies even if storage is blocked
    });
    /* Device switched light/dark: only the button needs updating (CSS
       already follows), unless a pick is set, which stays. */
    DEVICE_DARK.addEventListener('change', function () {
      applyTheme(document.documentElement.getAttribute('data-theme'));
    });
    /* Picked in another tab. */
    window.addEventListener('storage', function (e) {
      if (e.key === THEME_KEY || e.key === null) applyTheme(savedTheme());
    });
  }

  function applyTheme(pick) {
    var root = document.documentElement;
    if (pick) root.setAttribute('data-theme', pick);
    else root.removeAttribute('data-theme');
    var scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.content = pick || 'light dark';
    Array.prototype.forEach.call(document.querySelectorAll('meta[name="theme-color"]'), function (m) {
      m.content = THEME_BAR[pick || (/dark/.test(m.media) ? 'dark' : 'light')];
    });
    var dark = shownTheme() === 'dark';
    var label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    var btn = $('btn-theme');
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.querySelector('use').setAttribute('href', dark ? '#hi-sun' : '#hi-moon');
  }

  async function refresh() {
    var btn = $('btn-refresh');
    btn.disabled = true; btn.classList.add('spinning');
    try {
      var hadArchive = state.archiveLoaded;
      state.data = await loadData(true);
      state.archiveLoaded = false;
      archivePromise = null;
      renderAll();
      renderOffline();
      if (hadArchive) withArchive();
      if (on('podcast')) loadEpisodes().then(function (eps) {
        state.episodes = eps;
        state.episodesLoaded = true;
        renderPodcastStrip();
        renderEpisodes();
        renderPaperLists();
      }).catch(function () {});
      if (on('pd')) loadBrief().then(function (b) { state.brief = b; renderBrief(); }).catch(function () {});
    } catch (err) {
      console.error('Refresh failed:', err);
    } finally {
      btn.disabled = false; btn.classList.remove('spinning');
    }
  }

  /* ── navigation ─────────────────────────────────────── */

  var TABS = ['home', 'feed', 'weekly', 'podcast', 'saved'];
  /* Sub-views: full pages that belong to a tab. The tab stays highlighted
     and the header shows a back button to it. */
  var PARENT = { brief: 'weekly', quiz: 'weekly', podcasts: 'podcast' };
  var VIEWS = TABS.concat(Object.keys(PARENT), ['cpd', 'account'])
    .filter(function (t) { return !!$('page-' + t); });
  var TITLES = { home: SITE.name, feed: 'Papers', weekly: 'PD', podcast: 'Podcast', saved: 'Saved', brief: 'PD brief', quiz: 'PD quiz', podcasts: 'Podcasts for CPD', cpd: 'CPD', account: 'Account' };
  /* On desktop the sidebar carries the wordmark, so the content header
     names the view instead of the app. */
  var TITLES_WIDE = { home: 'Today', feed: 'Papers', weekly: 'PD', podcast: 'Podcast', saved: 'Saved papers', brief: 'PD brief', quiz: 'PD quiz', podcasts: 'Podcasts for CPD', cpd: 'CPD tracker', account: 'Account' };

  /* The 5th mobile tab becomes "More", which opens the menu sheet
     (js/cpd.js); the sidebar gains CPD and the account chip. Done here
     rather than in the HTML so the site keeps a Saved tab if cpd.js
     fails to load. */
  function enableMoreTab() {
    if (on('cpd')) document.querySelectorAll('[data-cpd]').forEach(function (el) { el.hidden = false; });
    /* A site whose tab bar already ends in More (built by tools/siteapp.py) keeps its Saved tab. */
    if (document.querySelector('.tabbar [data-tab="more"]')) return;
    var tab = document.querySelector('.tabbar [data-tab="saved"]');
    tab.setAttribute('data-tab', 'more');
    tab.setAttribute('aria-haspopup', 'dialog');
    setHTML(tab, ico('menu', 'ico') + 'More');
  }

  /* The More menu for a site whose CPD script doesn't draw one (js/cpd.js
     draws its own through hooks.openMenu). Rows a CPD script adds come
     from hooks.menuItems. Same sheet and row markup as js/cpd.js. */
  function menuRow(attrs, icon, title, sub, current) {
    var tag = attrs.href ? 'a' : 'button';
    return '<' + tag + ' class="menu-item"' + (attrs.href ? ' href="' + esc(attrs.href) + '"' : ' type="button"') +
      (attrs.go ? ' data-go="' + esc(attrs.go) + '"' : '') + (attrs.about ? ' data-about' : '') +
      (attrs.install ? ' data-install' : '') + (current ? ' aria-current="page"' : '') + '>' +
      '<span class="menu-ico">' + ico(icon) + '</span>' +
      '<span class="menu-text"><span class="menu-title">' + esc(title) + '</span>' +
      (sub ? '<span class="menu-sub">' + esc(sub) + '</span>' : '') + '</span>' +
      (attrs.install ? '' : ico('chev-right', 'menu-chev')) + '</' + tag + '>';
  }
  function openMenu() {
    var el = $('sheet');
    var saved = savedPapers().length;
    var rows = (hooks.menuItems ? hooks.menuItems() : []).map(function (r) {
      return menuRow({ go: r.tab, href: r.href }, r.icon, r.title, r.sub, state.tab === r.tab);
    });
    if (!document.querySelector('.tabbar [data-tab="saved"]')) {
      rows.push(menuRow({ go: 'saved' }, 'saved', 'Saved', saved ? saved + ' paper' + (saved === 1 ? '' : 's') : 'Papers you keep for later', state.tab === 'saved'));
    }
    rows = rows.concat([
      menuRow({ href: '/topics/' }, 'feed', 'Papers by topic', 'Every paper, grouped by area of practice'),
      menuRow({ href: '/daily/' }, 'calendar', 'Daily scans', 'Each morning\u2019s papers, day by day'),
      menuRow({ about: 1 }, 'info', 'About', 'How papers are found and summarised')
    ]);
    if (canInstall()) rows.push(menuRow({ install: 1 }, 'download', 'Install app', 'Open it from your home screen, like any app'));
    setHTML(el, '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<h2 class="sr-only" id="sheet-title">More</h2>' +
      '<nav class="menu-list" aria-label="More">' + rows.join('') + '</nav>' +
      '<a class="menu-foot" href="/privacy.html">Privacy</a>');
    el.className = 'sheet sheet-menu';
    if (!el.open) el.showModal();
    el.scrollTop = 0;
    el.querySelectorAll('[data-go]').forEach(function (b) {
      b.addEventListener('click', function () { el.close(); setTab(b.getAttribute('data-go')); });
    });
    el.querySelectorAll('[data-about]').forEach(function (b) {
      b.addEventListener('click', function () { el.close(); var d = $('about-modal'); if (d && !d.open) d.showModal(); });
    });
    var inst = el.querySelector('[data-install]');
    if (inst) inst.addEventListener('click', function () { runInstall(inst); el.close(); });
  }
  function bindMenu() {
    var el = $('sheet');
    if (!el) return;
    /* A tap on the backdrop closes it (closedby="any" does this natively
       where supported). js/cpd.js handles its own sheets. */
    el.addEventListener('click', function (e) { if (e.target === el && !hooks.openMenu) el.close(); });
  }

  /* Shareable paper links: #paper=<encoded id> opens the feed with that
     paper pinned at the top. */
  function paperFromHash() {
    var m = /^#paper=(.+)$/.exec(location.hash || '');
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return ''; }
  }

  function openPaperLink() {
    var id = paperFromHash();
    if (id && !paperById(id) && archivePending()) {
      /* An older paper: it's in the archive file (review BC4). */
      ensureArchive().then(function () { if (paperFromHash() === id) openPaperLink(); });
      return;
    }
    if (!id || !paperById(id)) { setTab('feed', true); return; }
    state.pinned = [id];
    state.pinnedFrom = 'link';
    state.query = '';
    $('search-input').value = '';
    resetFeed();
    setTab('feed', true);
  }

  /* Instagram post links from the link page: #post=YYYY-MM-DD opens the
     feed with that day's carousel papers pinned at the top. The ids come
     from the post's `papers` in data/instagram.json, else from that date's
     episode (the carousel is built from its papers[]). Reels use
     #post=YYYY-MM-DD-reel (the entry's `key`), so a reel and a carousel on
     the same day stay separate; a reel never falls back to the episode. */
  function postFromHash() {
    var m = /^#post=(\d{4}-\d{2}-\d{2}(?:-reel)?)$/.exec(location.hash || '');
    return m ? m[1] : '';
  }

  async function postPaperIds(key) {
    var date = key.slice(0, 10), isReel = key.length > 10;
    try {
      var resp = await fetch('data/instagram.json', { cache: 'no-cache' });
      var post = resp.ok ? ((await resp.json()).posts || []).filter(function (p) { return (p.key || p.date) === key; })[0] : null;
      if (post && post.papers && post.papers.length) return post.papers;
    } catch (e) { /* fall back to the episode */ }
    if (isReel) return [];
    var eps = state.episodes.length ? state.episodes : await loadEpisodes().catch(function () { return []; });
    var ep = eps.filter(function (e) { return e.date === date; })[0];
    return ep && ep.papers ? ep.papers.map(function (p) { return p.id; }) : [];
  }

  async function openPostLink() {
    var key = postFromHash();
    var all = await postPaperIds(key);
    if (all.some(function (id) { return !paperById(id); })) await ensureArchive();
    var ids = all.filter(paperById);
    if (key !== postFromHash()) return;  /* hash moved on while loading */
    if (!ids.length) { setTab('feed', true); return; }
    state.pinned = ids;
    state.pinnedFrom = key.length > 10 ? 'reel' : 'post';
    state.pinnedDate = key.slice(0, 10);
    state.query = '';
    $('search-input').value = '';
    resetFeed();
    setTab('feed', true);
  }

  /* Episode links from the RSS show notes: #episode=YYYY-MM-DD opens the
     Podcast tab with that episode's notes expanded. */
  function episodeFromHash() {
    var m = /^#episode=(\d{4}-\d{2}-\d{2})$/.exec(location.hash || '');
    return m ? m[1] : '';
  }

  function openEpisodeLink() {
    var date = episodeFromHash();
    setTab('podcast', true);
    var row = document.querySelector('.ep-row[data-ep="' + date + '"]');
    if (!row) return;  /* episodes not loaded yet — init calls this again */
    toggleNotes(row, true);
    row.scrollIntoView({ block: 'start' });
  }

  /* Shared links point at the paper's static page (built nightly by the
     pipeline's build_static_pages.py), which has its own link preview and
     can be found by search engines. The key MUST match paper_key() there:
     the PMID, else "doi-" + the DOI, else "id-" + the id, lowercased with
     every run of other characters turned into one "-". */
  function slugPart(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }
  function paperKey(p) {
    if (/^\d+$/.test(p.pmid || '')) return p.pmid;
    if (p.doi) return 'doi-' + slugPart(p.doi);
    return 'id-' + slugPart(p.id);
  }
  function paperLink(id) {
    var p = paperById(id);
    if (!p) return location.origin + location.pathname + '#paper=' + encodeURIComponent(id);
    return location.origin + '/papers/' + paperKey(p) + '/';
  }

  /* The static pages' phone tab bar links its 5th tab, More, to "/#more":
     open Today with the More menu up. js/cpd.js registers the menu after
     this init starts, so wait a tick. */
  function openMoreFromHash() {
    if (location.hash !== '#more') return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    setTimeout(function () { setTab('more'); }, 0);
  }

  /* "#account?login=failed&reason=…" → "account", "#quiz=2026-10-14" →
     "quiz" (js/cpd.js reads the rest). */
  function tabFromHash() {
    var h = (location.hash || '').replace('#', '').split('?')[0].split('=')[0];
    return VIEWS.indexOf(h) !== -1 ? h : 'home';
  }

  /* Binds both the mobile tab bar and the desktop sidebar nav. */
  /* Skip link: move focus to <main> without changing the hash, because the
     hashchange handler would read "#main" as a route and jump to Today.
     Without JS the plain #main link still works. */
  function bindSkipLink() {
    var link = document.querySelector('.skip-link');
    if (!link) return;
    link.addEventListener('click', function (e) {
      e.preventDefault();
      var main = $('main');
      main.setAttribute('tabindex', '-1');
      main.focus();
      main.addEventListener('blur', function () { main.removeAttribute('tabindex'); }, { once: true });
    });
  }

  /* Collapsed blocks (TLDRs, fun fact, episode notes, paper details) use
     hidden="until-found", so the browser's find-in-page can still reach
     them and opens them on a match. Browsers without it (Safari for now)
     treat the value as plain hidden, which is today's behaviour. */
  function fold(el, closed) { el.hidden = closed ? 'until-found' : false; }

  /* Find-in-page opened a collapsed block: bring its toggle in step. */
  function bindFoldSync() {
    document.addEventListener('beforematch', function (e) {
      var t = e.target;
      if (t.classList.contains('ep-notes')) toggleNotes(t.closest('.ep-row'), true);
      else if (t.classList.contains('facts-wrap')) {
        var card = t.closest('article');
        if (card && !card.classList.contains('is-expanded')) toggleCard(card);
      }
      /* Home panels sync through collapser(). */
    });
  }

  function bindTabs() {
    document.querySelectorAll('[data-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () { setTab(btn.getAttribute('data-tab')); });
    });
  }

  function setTab(tab, silent) {
    if (tab === 'more') {
      if (hooks.openMenu) { hooks.openMenu(); return; }
      if ($('sheet')) { openMenu(); return; }  /* site without cpd.js */
      tab = 'saved';  /* cpd.js didn't load: More falls back to Saved */
    }
    if (VIEWS.indexOf(tab) === -1) tab = 'home';
    state.tab = tab;
    VIEWS.forEach(function (t) { $('page-' + t).hidden = (t !== tab); });
    var navTab = PARENT[tab] || tab;
    /* Views not in the phone tab bar live in the More menu: light More. */
    var inMenu = !document.querySelector('.tabbar [data-tab="' + navTab + '"]');
    document.querySelectorAll('[data-tab]').forEach(function (btn) {
      var t = btn.getAttribute('data-tab');
      if (t === navTab || (t === 'more' && inMenu)) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    $('btn-back').hidden = !PARENT[tab];
    $('page-title').textContent = (isWide() ? TITLES_WIDE : TITLES)[tab];
    renderKicker();
    if (!silent) location.hash = tab;
    window.scrollTo(0, 0);
    if (tab === 'brief') scrollToBriefSection();
    if (hooks.onShow) hooks.onShow(tab);
  }

  /* ── desktop / mobile layout swap ───────────────────── */

  /* The search box and the updated-stamp + refresh pair live in different
     places per breakpoint. Rather than duplicating them (and their ids),
     the same nodes are re-parented when the breakpoint flips. */
  function syncLayout() {
    var wide = isWide();
    var search = document.querySelector('.search-wrap');
    var acts = document.querySelector('.masthead-actions');
    var row = $('masthead-row');
    var feed = $('page-feed');

    if (wide) {
      $('sidebar-foot').appendChild(acts);
      row.appendChild(search);
    } else {
      // Below the newsletter banner, which stays first on the feed page.
      var banner = feed.querySelector('.newsletter-banner');
      feed.insertBefore(search, banner ? banner.nextSibling : feed.firstChild);
      row.appendChild(acts);
    }
    applyPanelDefaults();
    $('page-title').textContent = (wide ? TITLES_WIDE : TITLES)[state.tab];
    if (state.data) renderToday();
  }

  /* TLDR panels start expanded on desktop (the rail has the room) and
     collapsed on mobile. The fun-fact panel follows the same rule — expanded
     on desktop, collapsed with a Read-more toggle on mobile. The +/− toggles
     stay live either way. */
  function applyPanelDefaults() {
    var wide = isWide();
    [['daily-tldr-toggle', 'daily-tldr-body'],
     ['weekly-tldr-toggle-home', 'weekly-tldr-body-home']].forEach(function (pair) {
      var btn = $(pair[0]), body = $(pair[1]);
      if (!btn || !body) return;
      fold(body, !wide);
      setHTML(btn, ico(wide ? 'minus' : 'plus'));
      btn.setAttribute('aria-expanded', String(wide));
    });

    var factBody = $('fun-fact-body'), factToggle = $('fun-fact-toggle');
    if (!factBody) return;
    var hasMore = !!factBody.textContent;
    if (hasMore) fold(factBody, !wide); else factBody.hidden = true;
    factToggle.hidden = !hasMore || wide;
    factToggle.textContent = 'Read more';
    factToggle.setAttribute('aria-expanded', 'false');
  }

  /* ── rendering ──────────────────────────────────────── */

  function renderAll() {
    renderFirstView();
    renderOtherViews();
  }

  /* Today, the header and the sidebar: what the first screen shows. */
  function renderFirstView() {
    renderUpdated();
    renderKicker();
    renderFunFact();
    renderDailyTldr();
    renderWeeklyTldr();
    renderToday();
    renderPodcastStrip();
    renderSidebar();
    applyPanelDefaults();
  }

  /* The other tabs. renderFeed is the slowest step (every paper ever
     logged is filtered and grouped), so on first load it runs after a
     yield, once Today has painted. */
  function renderOtherViews() {
    renderTopicFilter();
    renderFeed();
    renderWeeklyPicks();
    renderSaved();
    renderEpisodes();
  }

  /* Give the browser a turn to paint and handle input. scheduler.yield()
     resumes ahead of other queued work; setTimeout is the fallback
     (Safari). */
  function yieldToMain() {
    if (window.scheduler && typeof scheduler.yield === 'function') return scheduler.yield();
    return new Promise(function (resolve) { setTimeout(resolve, 0); });
  }

  /* Sidebar count pills and the scan-window block. The week count is taken
     relative to the newest scan rather than today, so the numbers stay
     meaningful when a scan has not run for a day or two. */
  function renderSidebar() {
    hooks.onRender.forEach(function (fn) { fn(); });
    var days = state.data.dailyUpdates || [];
    var savedCount = savedPapers().length;

    $('nav-count-feed').textContent = totalPapers();
    $('nav-count-saved').textContent = savedCount;
    $('nav-count-saved').hidden = savedCount === 0;

    var todayCount = days.length && isToday(days[0].date) ? (days[0].papers || []).length : 0;
    $('scan-today').textContent = todayCount + ' new';
    $('scan-week').textContent = weekPaperCount(days);
    $('scan-total').textContent = days.length;
  }

  function weekPaperCount(days) {
    if (!days.length) return 0;
    var newest = new Date(days[0].date + 'T00:00:00');
    var cutoff = new Date(newest.getTime() - 6 * 86400000);
    return days.reduce(function (n, d) {
      return new Date(d.date + 'T00:00:00') >= cutoff ? n + (d.papers || []).length : n;
    }, 0);
  }

  function renderUpdated() {
    if (!state.data.lastUpdated) return;
    $('last-updated').textContent = 'Upd ' + shortDate(new Date(state.data.lastUpdated));
  }

  function renderKicker() {
    var d = state.data;
    var text = '';
    if (!d) { $('page-kicker').textContent = 'Loading…'; return; }
    if (state.tab === 'home') {
      text = longDate(new Date());
    } else if (state.tab === 'feed') {
      text = totalPapers() + ' papers · ' + totalScans() + ' scans';
      var fresh = newCount();
      if (fresh) text += ' · ' + fresh + ' new';
    } else if (state.tab === 'weekly') {
      text = longDate(new Date());
    } else if (state.tab === 'brief') {
      text = state.brief ? state.brief.span : 'The email, online';
    } else if (state.tab === 'podcast') {
      text = state.episodes.length ? state.episodes.length + ' episodes' : 'Daily audio roundup';
    } else if (state.tab === 'podcasts') {
      text = hooks.podcastsKicker ? hooks.podcastsKicker() : 'Log them as CPD';
    } else if (hooks.kicker && (state.tab === 'cpd' || state.tab === 'account' || state.tab === 'quiz')) {
      text = hooks.kicker(state.tab);
    } else {
      text = savedPapers().length + ' papers kept';
    }
    $('page-kicker').textContent = text;
  }

  /* Fun fact — prefer the server-picked daily fact (funFact), which changes
     with each dashboard push. Fall back to client-side day-of-year rotation
     for older cached data that lacks the field. */
  function renderFunFact() {
    if (!$('fun-fact-panel')) return;
    var facts = state.data.funFacts || [];
    if (!facts.length && !state.data.funFact) { $('fun-fact-panel').hidden = true; return; }
    var fact;
    if (state.data.funFact && state.data.funFact.fact) {
      fact = state.data.funFact;
    } else {
      var now = new Date();
      var dayOfYear = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
      fact = facts[dayOfYear % facts.length];
    }
    var text = fact.fact || '';
    var split = sentenceEnd(text);
    var head = split > 40 ? text.slice(0, split + 1) : text;
    var rest = split > 40 ? text.slice(split + 1).trim() : '';

    $('fun-fact-headline').textContent = head;
    $('fun-fact-body').textContent = rest;
    $('fun-fact-toggle').hidden = !rest;
    /* Still collapsed: let find-in-page reach the rest of the fact. */
    if (rest && $('fun-fact-body').hidden) fold($('fun-fact-body'), true);
  }

  /* Index of the full stop ending the first sentence, or -1. Skips
     abbreviations ("e.g.", "vs.", "Dr.") and full stops not followed by a
     capital, so the headline isn't cut mid-sentence. */
  var ABBREVS = /(?:\b(?:e\.g|i\.e|vs|etc|approx|Dr|Mr|Mrs|Ms|St|No|Fig|cf|al)|\b[A-Z])$/;
  function sentenceEnd(text) {
    var re = /\.\s+(?=["'‘“(]?[A-Z0-9])/g, m;
    while ((m = re.exec(text))) {
      if (!ABBREVS.test(text.slice(0, m.index))) return m.index;
    }
    return -1;
  }

  /* Daily TLDR — lead is the first summary line, expanded bullets are
     tldr.highlights, each linking to its paper card via highlight.id. */
  function renderDailyTldr() {
    var t = state.data.tldr;
    /* The TLDR is from the latest scan, which on a quiet day (or before the
       morning run) is not today's — say which day it covers. */
    $('daily-tldr-kicker').textContent = (t && t.date && !isToday(t.date))
      ? 'Latest TLDR · ' + dayLabel(t.date) : "Today's TLDR";
    if (!t || !t.summary) {
      $('daily-tldr-lead').textContent = 'TLDR not yet available for today.';
      $('daily-tldr-body').replaceChildren();
      $('daily-tldr-toggle').hidden = true;
      return;
    }
    var lines = bulletLines(t.summary);
    /* The nightly build already put this text in the HTML. Rewriting the
       same words makes the browser count a new largest paint, after app.js
       has loaded, so only write it when it differs. */
    var lead = $('daily-tldr-lead');
    if (lead.textContent.trim() !== (lines[0] || '')) lead.textContent = lines[0] || '';

    /* Use highlights (structured, with paper ids) as the expanded bullets.
       Each highlight's note is the bullet text and its id links to the paper.
       If no highlights exist, fall back to plain summary lines. */
    var items;
    if (t.highlights && t.highlights.length) {
      items = t.highlights.map(function (h) {
        return { text: h.note || h.title, ref: h.id, title: h.title };
      });
    } else {
      items = lines.slice(1).map(function (l) { return { text: l, ref: null }; });
    }
    setHTML($('daily-tldr-body'), bulletsHTML(items, false));
    bindBulletLinks($('daily-tldr-body'));
  }

  function renderWeeklyTldr() {
    var w = state.data.weeklyTldr;
    var lead = 'Weekly digest not yet available.';
    var items = [];
    if (w && w.summary) {
      var lines = bulletLines(w.summary);
      lead = lines[0] || '';
      /* Prefer explicit ids from weeklyTldr.highlights; only fall back to the
         title-word heuristic when the backend has not supplied that field. */
      var byText = weeklyRefIndex(w.highlights);
      items = lines.slice(1).map(function (l) {
        return { text: l, ref: byText ? (byText[normText(l)] || null) : refForText(l) };
      });
    }
    ['', '-home'].forEach(function (sfx) {
      var leadEl = $('weekly-tldr-lead' + sfx);
      var bodyEl = $('weekly-tldr-body' + sfx);
      if (!leadEl) return;
      leadEl.textContent = lead;
      setHTML(bodyEl, bulletsHTML(items, true));
      bindBulletLinks(bodyEl);
    });
  }

  /* Build a bullet-text -> paper-id lookup from weeklyTldr.highlights.
     Returns null when the field is absent/empty so callers keep the heuristic;
     an entry whose id matches no paper is dropped, leaving that bullet plain. */
  function weeklyRefIndex(highlights) {
    if (!highlights || !highlights.length) return null;
    var index = {};
    highlights.forEach(function (h) {
      if (!h || !h.text || !h.id) return;
      if (!paperById(h.id)) return;
      index[normText(h.text)] = h.id;
    });
    return index;
  }

  /* Bullets are read off weeklyTldr.summary and ids off weeklyTldr.highlights;
     normalising both sides keeps them matched despite bullet-marker/space drift. */
  function normText(text) {
    return String(text == null ? '' : text)
      .replace(/^[•\-]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /* Match a weekly bullet to a paper by longest shared title token run.
     Returns a paper id or null — bullets without a match render unlinked.
     Fallback only: used when weeklyTldr.highlights is absent. */
  function refForText(text) {
    var lower = text.toLowerCase();
    var best = null, bestScore = 0;
    allPapers().forEach(function (p) {
      var words = (p.title || '').toLowerCase().split(/\W+/).filter(function (w) { return w.length > 5; });
      var score = words.filter(function (w) { return lower.indexOf(w) !== -1; }).length;
      if (score > bestScore) { bestScore = score; best = p; }
    });
    return bestScore >= 2 && best ? best.id : null;
  }

  function bulletsHTML(items, weekly) {
    return items.map(function (it) {
      var link = '';
      if (it.ref) {
        var p = paperById(it.ref);
        if (p) {
          link = '<button class="bullet-link" data-ref="' + esc(it.ref) + '">' +
            esc(p.journal || 'View study') + ico('arrow') + '</button>';
        }
      }
      return '<div class="bullet' + (weekly ? ' is-weekly' : '') + '">' +
        '<span class="dot"></span>' +
        '<span class="bullet-body">' +
          '<span class="bullet-text">' +
            /* The paper's short title in bold, then the note (Oscar, 26 Dec 2026). */
            (it.title && it.title !== it.text ? '<b>' + esc(it.title) + '.</b> ' : '') +
            esc(it.text) + '</span>' + link +
        '</span></div>';
    }).join('');
  }

  function bindBulletLinks(root) {
    root.querySelectorAll('.bullet-link').forEach(function (el) {
      el.addEventListener('click', function () {
        state.pinned = [el.getAttribute('data-ref')];
        state.pinnedFrom = 'tldr';
        state.query = '';
        $('search-input').value = '';
        resetFeed();
        setTab('feed');
      });
    });
  }

  function renderToday() {
    var day = (state.data.dailyUpdates || [])[0];
    var papers = day ? day.papers : [];
    var fresh = day && isToday(day.date);
    $('today-head').textContent = fresh || !day ? "Today's newest" : 'Latest papers';
    if (fresh || !day) {
      /* The desktop section head carries the scan date alongside the count. */
      $('today-count').textContent = papers.length + ' new today' +
        (isWide() && day ? ' · ' + dayLabel(day.date).replace('Today · ', '') : '');
      return renderTodayList(papers);
    }
    /* Nothing from today: either today's scan found none, or it hasn't run
       yet (daily at 05:00 Canberra, on the site by ~05:30). Today's push
       stamps tldr.date and lastUpdatedDate even when it finds nothing. */
    var t = state.data.tldr || {};
    var scanned = isToday(t.date) || isToday(state.data.lastUpdatedDate);
    var found = papers.length + ' found ' + (isYesterday(day.date) ? 'yesterday, ' : '') + dayLabel(day.date);
    var status = scanned ? "today's scan found none new"
      : sydneyHour() < 7 ? "today's scan due " + (SITE.scan_due || 'soon') : "today's scan hasn't run yet";
    $('today-count').textContent = found + ' · ' + status;
    renderTodayList(papers);
  }

  function renderTodayList(papers) {
    setHTML($('today-list'), highFirst(papers).map(function (p) {
      return '<article class="today-item" data-today-id="' + esc(p.id) + '">' +
        cardInnerHTML(p) + '</article>';
    }).join(''));
    bindActs($('today-list'));
  }

  /* Topic filter: only topics present in the data (structured triage
     fields exist from 2 Oct 2026; older papers have none). Hidden until
     there are at least two topics to choose between. */
  function renderTopicFilter() {
    var counts = {};
    allPapers().forEach(function (p) { if (p.topic) counts[p.topic] = (counts[p.topic] || 0) + 1; });
    /* Until the archive is loaded, its per-topic counts come from the
       main file's archive summary, so the totals are right from the start. */
    var arc = archivePending() ? archiveInfo().topics || {} : {};
    Object.keys(arc).forEach(function (t) { counts[t] = (counts[t] || 0) + arc[t]; });
    var topics = Object.keys(counts).sort();
    var sel = $('topic-filter');
    sel.hidden = topics.length < 2;
    setHTML(sel, '<option value="">All topics</option>' + topics.map(function (t) {
      return '<option value="' + esc(t) + '"' + (t === state.topic ? ' selected' : '') + '>' +
        esc(t) + ' (' + counts[t] + ')</option>';
    }).join(''));
    sel.classList.toggle('is-on', !!state.topic);
  }

  function renderFeed() {
    var term = state.query.trim().toLowerCase();
    var list = allPapers().filter(function (p) {
      if (term && !matches(p, term)) return false;
      if (state.highRelOnly && relLevel(p.relevance) !== 'High') return false;
      if (state.savedOnly && !isSaved(p.id)) return false;
      if (state.topic && p.topic !== state.topic) return false;
      return true;
    });
    $('result-count').textContent = list.length + ' result' + (list.length === 1 ? '' : 's');

    /* pinned cards, if a TLDR bullet, shared link or Instagram post sent us here */
    var pins = state.pinned.map(paperById).filter(Boolean);
    var pinLabel = state.pinnedFrom === 'link' ? 'Shared paper'
      : state.pinnedFrom === 'post' ? 'From Instagram · ' + dayLabel(state.pinnedDate)
      : state.pinnedFrom === 'reel' ? 'From our Instagram reel · ' + dayLabel(state.pinnedDate)
      : 'From the TLDR';
    setHTML($('pinned-slot'), pins.length ? (
      '<div class="pin-head"><span class="label">' + esc(pinLabel) +
        '</span><span class="rule"></span>' +
      '<button class="act" id="clear-pin" type="button">Clear</button></div>' +
      pins.map(function (p) { return '<article class="paper-card is-pinned">' + cardInnerHTML(p) + '</article>'; }).join('')
    ) : '');
    if (pins.length) {
      $('clear-pin').addEventListener('click', function () { state.pinned = []; renderFeed(); });
      bindActs($('pinned-slot'));
    }

    var body = list.filter(function (p) { return pins.indexOf(p) === -1; });

    /* The whole filtered list, as day heads and cards in display order.
       Search and filters above run over every paper; only drawing is paged. */
    var items = [];
    if (state.sort === 'relevance') {
      var ranked = highFirst(body);
      if (ranked.length) items.push({ head: dayHeadHTML('Ranked by relevance', ranked.length) });
      ranked.forEach(function (p) { items.push({ paper: p }); });
    } else {
      /* Each day's papers High relevance first (review BC2). */
      (state.data.dailyUpdates || []).forEach(function (day) {
        var ps = body.filter(function (p) { return day.papers.indexOf(p) !== -1; });
        if (!ps.length) return;
        items.push({ head: dayHeadHTML(dayLabel(day.date), ps.length) });
        highFirst(ps).forEach(function (p) { items.push({ paper: p }); });
      });
    }
    state.feedItems = items;
    state.feedDrawn = 0;
    state.feedTotal = body.length;

    $('feed-list').replaceChildren();
    $('feed-empty').hidden = !!(items.length || pins.length);
    drawFeedPage(Math.max(state.feedLimit || 0, FEED_PAGE));
  }

  /* Paged feed (review BC3): the feed holds every paper ever logged, so it
     draws FEED_PAGE cards and adds the next lot as the reader nears the
     end (or taps the button, which also works without IntersectionObserver).
     state.feedLimit survives a re-render (e.g. after Save) so the list
     doesn't jump back; changing search, sort or a filter resets it. */
  var FEED_PAGE = 30;
  var feedObserver = null;

  function drawFeedPage(upTo) {
    var items = state.feedItems || [];
    var list = $('feed-list');
    var cards = 0;
    var html = '';
    var i = state.feedDrawn;
    /* Count the cards already drawn so upTo is a total, not an increment. */
    for (var k = 0; k < i; k++) if (items[k].paper) cards++;
    for (; i < items.length; i++) {
      if (items[i].paper) {
        if (cards >= upTo) break;
        cards++;
        html += cardHTML(items[i].paper);
      } else {
        html += items[i].head;
      }
    }
    /* Don't leave a day head dangling at the bottom with no cards under it. */
    if (i < items.length && i > state.feedDrawn && !items[i - 1].paper) {
      html = html.slice(0, html.length - items[i - 1].head.length);
      i--;
    }
    state.feedDrawn = i;
    state.feedLimit = cards;

    var old = $('feed-more');
    if (old) old.remove();
    if (html) {
      var tmp = document.createElement('div');
      setHTML(tmp, html);
      var frag = document.createDocumentFragment();
      while (tmp.firstChild) frag.appendChild(tmp.firstChild);
      /* Bind only the new nodes, so earlier cards don't get double handlers. */
      var added = Array.prototype.slice.call(frag.childNodes);
      list.appendChild(frag);
      added.forEach(function (n) { if (n.nodeType === 1) bindActs(n); });
    }

    var left = state.feedTotal - cards;
    var older = left > 0 ? 0 : archivePending() ? archiveInfo().papers || 0 : 0;
    if (left > 0 || older) {
      var more = document.createElement('button');
      more.className = 'wide-btn feed-more';
      more.id = 'feed-more';
      more.type = 'button';
      if (left > 0) {
        more.textContent = 'Show ' + Math.min(left, FEED_PAGE) + ' more · ' + left + ' left';
        feedMore = function () { drawFeedPage(state.feedLimit + FEED_PAGE); };
      } else {
        /* End of the recent papers: the rest are in the archive file. */
        more.textContent = 'Show older papers · ' + older + ' more';
        feedMore = function () {
          more.disabled = true;
          more.textContent = 'Loading older papers\u2026';
          ensureArchive().then(function (ok) {
            if (ok) { var keep = state.feedLimit; renderAfterArchive(); drawFeedPage(keep + FEED_PAGE); }
            else { more.disabled = false; more.textContent = 'Couldn\u2019t load older papers \u00b7 try again'; }
          });
        };
      }
      more.addEventListener('click', function () { feedMore(); });
      list.appendChild(more);
      if (left > 0) watchFeedEnd(more);
      else if (feedObserver) feedObserver.disconnect();
    } else if (feedObserver) {
      feedObserver.disconnect();
    }
  }
  var feedMore = function () {};

  function watchFeedEnd(el) {
    if (!('IntersectionObserver' in window)) return;
    if (!feedObserver) {
      feedObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting && state.tab === 'feed') feedMore();
        });
      }, { rootMargin: '600px 0px' });
    }
    feedObserver.disconnect();
    feedObserver.observe(el);
  }

  /* A new search, sort, filter or pin starts the feed from its first page.
     Search and filters cover every paper, so any of them pulls in the
     archive (review BC4); the plain newest-first feed doesn't need it until
     the reader scrolls past the recent papers. */
  function resetFeed() {
    state.feedLimit = 0;
    renderFeed();
    if (state.query.trim() || state.topic || state.highRelOnly || state.savedOnly || state.sort !== 'newest') withArchive();
  }

  /* Stable sort: High, then Med, then Low; the scan's own order within each. */
  function highFirst(papers) {
    return papers.map(function (p, i) { return { p: p, i: i, r: relRank(p.relevance) }; })
      .sort(function (a, b) { return (b.r - a.r) || (a.i - b.i); })
      .map(function (x) { return x.p; });
  }

  /* ── PD brief (the newsletter, online) ──────────────── */

  /* PD-tab brief block + the #brief view, from data/pd-brief.json: the
     latest issue as sent, with each paper's fields copied in so this view
     doesn't depend on papers.json. Paper links open the paper in the feed. */
  var LESSONS_SHOWN = 3;  /* on the PD tab; the rest sit behind "Show all" */

  function renderBrief() {
    if (!$('brief-card')) return;
    var b = state.brief;
    $('brief-card').hidden = !b;
    if (state.tab === 'brief') renderKicker();
    if (!b) {
      setHTML($('brief-body'), '<p class="empty">The PD brief isn’t available right now. ' +
        '<a href="https://join.paramedicpapers.com">Get it by email</a>.</p>');
      return;
    }
    var s = b.synthesis;

    var byId = {};
    b.papers.forEach(function (p) { byId[p.id] = p; });
    function refs(ids) {
      return (ids || []).filter(function (id) { return byId[id]; }).map(function (id) {
        return '<a class="brief-ref" href="#paper=' + encodeURIComponent(id) + '">' + esc(byId[id].title) + '</a>';
      }).join('<span class="brief-sep"> · </span>');
    }

    renderBriefBlock(b, s, refs);

    var out = '<header class="brief-head">' +
      '<p class="panel-kicker panel-kicker-accent">Paramedic Papers · PD brief</p>' +
      '<h2 class="brief-title">' + esc(b.span) + '</h2>' +
      '<p class="brief-sub">' + b.papers.length + ' papers this period · next issue ' + esc(dayLabel(b.next)) + '</p>' +
      (s ? '<p class="brief-intro">' + esc(s.intro) + '</p>' : '') +
      '</header>';

    if (s) {
      out += '<section class="brief-sec"><h3>Lessons learnt</h3><ol class="brief-lessons">' +
        s.lessons.map(function (x) {
          return '<li><p>' + esc(x.text) + '</p><p class="brief-refs">' + refs(x.ids) + '</p></li>';
        }).join('') + '</ol></section>';

      out += '<section class="brief-sec"><h3>Worth a deeper look</h3>' +
        s.deep_dives.map(function (d, i) {
          return '<article class="brief-dive" id="brief-dive-' + (i + 1) + '" tabindex="-1">' +
            '<h4>' + esc(d.topic) + '</h4>' +
            '<p>' + esc(d.why) + '</p>' +
            '<p class="brief-refs"><span class="brief-label">Read</span> ' + refs(d.ids) + '</p>' +
            '<p class="brief-label">Questions to explore</p>' +
            '<ul>' + d.questions.map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ul>' +
            '<p class="brief-label">Ideas for your PD time</p><p>' + esc(d.ideas) + '</p>' +
            '</article>';
        }).join('') + '</section>';

      out += '<section class="brief-sec"><h3>Crew discussion</h3>' +
        '<p class="brief-discuss">' + esc(s.discussion) + '</p></section>';
    }

    var BL = ['Practice-changing', 'Supports current practice', 'Hypothesis-generating', 'Context only'];
    var groups = {};
    b.papers.slice().sort(function (a, c) {
      var ia = BL.indexOf(a.bottomLine), ic = BL.indexOf(c.bottomLine);
      return (ia < 0 ? 9 : ia) - (ic < 0 ? 9 : ic);
    }).forEach(function (p) { (groups[p.topic] = groups[p.topic] || []).push(p); });
    /* The paper list is long (~50 papers), so it waits behind a button. */
    out += '<section class="brief-sec"><h3>All papers this period</h3>' +
      '<button class="btn brief-all-btn" id="brief-all-btn" type="button" aria-expanded="false" aria-controls="brief-all">' +
        'Show all ' + b.papers.length + ' papers</button>' +
      '<div id="brief-all" hidden>' +
      Object.keys(groups).sort().map(function (topic) {
        return '<h4 class="brief-topic">' + esc(topic) + '</h4>' + groups[topic].map(function (p) {
          var meta = [p.journal, p.design, p.n].filter(Boolean).join(' · ');
          var bl = p.bottomLine ? '<span class="tag tag-bl bl-' + esc(p.bottomLine.split(' ')[0].toLowerCase()) + '">' + esc(p.bottomLine) + '</span>' : '';
          var links = '';
          if (p.pmid) links += '<a class="act" href="https://pubmed.ncbi.nlm.nih.gov/' + encodeURIComponent(p.pmid) + '/" target="_blank" rel="noopener">PubMed' + ico('arrow') + '</a>';
          if (p.doi) links += '<a class="act" href="https://doi.org/' + encodeURIComponent(p.doi) + '" target="_blank" rel="noopener">DOI' + ico('arrow') + '</a>';
          return '<div class="brief-paper">' +
            '<a class="brief-paper-title" href="#paper=' + encodeURIComponent(p.id) + '">' + esc(p.title) +
              ' <span class="brief-go">' + ico('feed') + 'Feed</span></a>' +
            '<p class="brief-meta">' + esc(meta) + '</p>' +
            (bl ? '<div>' + bl + '</div>' : '') +
            '<p class="brief-finding">' + esc(p.finding) + '</p>' +
            (links ? '<p class="brief-links">' + links + '</p>' : '') + '</div>';
        }).join('');
      }).join('') + '</div></section>';

    out += '<a class="newsletter-banner" href="https://join.paramedicpapers.com">' +
      '<span><b>Get the next one by email</b> — the free PD brief, every week on a day you choose.</span>' +
      '<span class="newsletter-cta">Sign up ' + ico('arrow') + '</span></a>' +
      '<p class="brief-fine">Summaries are AI-assisted — check the paper before acting on it.</p>';
    setHTML($('brief-body'), out);
    var allBtn = $('brief-all-btn');
    allBtn.addEventListener('click', function () {
      var box = $('brief-all'), open = box.hidden;
      box.hidden = !open;
      allBtn.setAttribute('aria-expanded', String(open));
      allBtn.textContent = open ? 'Hide the papers' : 'Show all ' + b.papers.length + ' papers';
    });
    if (state.tab === 'brief') scrollToBriefSection();
  }

  /* The issue on the PD tab: intro, lessons (3, then "Show all"), the
     deep-dive topics (each opens the full issue at that topic) and the
     crew question. Without a synthesis it falls back to a short line. */
  function renderBriefBlock(b, s, refs) {
    $('brief-card-kicker').textContent = 'PD brief · ' + b.span;
    $('brief-card-lead').textContent = s ? s.intro : b.papers.length + ' papers from this period, with their bottom lines.';
    var body = $('brief-card-body');
    if (!s) { body.replaceChildren(); return; }
    var lessons = s.lessons || [], dives = s.deep_dives || [];
    var extra = lessons.length - LESSONS_SHOWN;
    setHTML(body, (lessons.length ? '<h3 class="brief-block-h">Lessons learnt</h3>' +
        '<ol class="brief-lessons brief-block-lessons" id="brief-block-lessons">' +
        lessons.map(function (x, i) {
          return '<li' + (i >= LESSONS_SHOWN ? ' class="is-extra" hidden' : '') + '><p>' + esc(x.text) + '</p>' +
            (refs(x.ids) ? '<p class="brief-refs">' + refs(x.ids) + '</p>' : '') + '</li>';
        }).join('') + '</ol>' +
        (extra > 0 ? '<button class="link-btn brief-more" id="brief-block-more" type="button" aria-expanded="false" aria-controls="brief-block-lessons">Show all ' + lessons.length + '</button>' : '') : '') +
      (dives.length ? '<h3 class="brief-block-h">Worth a deeper look</h3><ul class="brief-block-dives">' +
        dives.map(function (d, i) {
          return '<li><a href="#brief=dive-' + (i + 1) + '"><span class="brief-block-dive-t">' + esc(d.topic) + '</span>' +
            ico('chev-right') + '</a></li>';
        }).join('') + '</ul>' : '') +
      (s.discussion ? '<h3 class="brief-block-h">Crew question</h3><p class="brief-block-discuss">' + esc(s.discussion) + '</p>' : ''));
    var more = $('brief-block-more');
    if (more) more.addEventListener('click', function () {
      var open = more.getAttribute('aria-expanded') !== 'true';
      body.querySelectorAll('.is-extra').forEach(function (li) { li.hidden = !open; });
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Show fewer' : 'Show all ' + lessons.length;
    });
  }

  /* #brief=dive-2 (from the PD tab's topic links) opens the issue at that
     deep-dive topic. */
  function scrollToBriefSection() {
    var m = /^#brief=dive-(\d+)$/.exec(location.hash || '');
    var el = m && $('brief-dive-' + m[1]);
    if (!el) return;
    el.scrollIntoView({ block: 'start' });
    el.focus({ preventScroll: true });
  }

  /* ── PD tab: today's prompt (one rotating card) ─────── */

  /* One card a day on a 3-day cycle: a paper whose bottom line is
     "Supports current practice" (current and archived papers), a crew
     question from the current brief, then a learning goal from a recent
     High relevance paper. The day is the Canberra date, so every reader
     sees the same card. Each pool steps through in order (oldest first),
     so an evidence card doesn't come back for months. A missing source
     moves on to the next type; with none, the card stays hidden. */
  var PROMPT_TYPES = ['evidence', 'crew', 'goal'];
  var PROMPT_START = '2026-11-15';   /* day 1 of the cycle */
  var prompt = null;                 /* { type, item } on screen */
  var archivePapersP = null;

  function canberraISO(d) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    } catch (e) {
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }
  }
  function dayNumber(iso) {
    return Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000);
  }
  /* The archive's papers, read on their own so the feed's lazy archive
     load is untouched (same URL, so the browser's copy is shared). */
  function archivePapersOnce() {
    var a = state.data && state.data.archive;
    if (!a || !a.url) return Promise.resolve([]);
    if (!archivePapersP) {
      var url = a.url + (a.url.indexOf('?') < 0 ? '?' : '&') + 'v=' + encodeURIComponent(a.version || state.data.lastUpdated || '');
      archivePapersP = fetch(url)
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (arc) {
          var out = [];
          (arc.dailyUpdates || []).forEach(function (d) {
            (d.papers || []).forEach(function (p) { out.push({ p: p, date: d.date }); });
          });
          return out;
        })
        .catch(function () { archivePapersP = null; return []; });
    }
    return archivePapersP;
  }

  function renderPdPrompt() {
    if (!$('pd-prompt')) return;
    var today = canberraISO(new Date());
    var n = dayNumber(today) - dayNumber(PROMPT_START);
    var cycle = ((n % 3) + 3) % 3, round = Math.floor(n / 3);
    var tries = [0, 1, 2].map(function (i) { return PROMPT_TYPES[(cycle + i) % 3]; });
    (function next(i) {
      if (i >= tries.length) { prompt = null; drawPdPrompt(); return; }
      promptItem(tries[i], round, today).then(function (item) {
        if (!item) { next(i + 1); return; }
        prompt = { type: tries[i], item: item };
        drawPdPrompt();
      }, function () { next(i + 1); });
    })(0);
  }

  function pick(list, round) {
    return list.length ? list[((round % list.length) + list.length) % list.length] : null;
  }

  /* Resolves to the day's item of that type, or null. */
  function promptItem(type, round, today) {
    if (type === 'evidence') {
      return archivePapersOnce().then(function (arc) {
        var seen = {}, pool = [];
        (state.data.dailyUpdates || []).forEach(function (d) {
          (d.papers || []).forEach(function (p) { pool.push({ p: p, date: d.date }); });
        });
        pool = pool.concat(arc).filter(function (x) {
          if (seen[x.p.id] || x.p.bottomLine !== 'Supports current practice' || !x.p.finding) return false;
          seen[x.p.id] = true;
          return true;
        });
        pool.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : (x.p.id < y.p.id ? -1 : 1); });
        var hit = pick(pool, round);
        return hit ? hit.p : null;
      });
    }
    if (type === 'crew') {
      var b = state.brief, sy = b && b.synthesis;
      if (!sy) return Promise.resolve(null);
      var pool = [];
      (sy.deep_dives || []).forEach(function (d, i) {
        (d.questions || []).forEach(function (q) { pool.push({ text: q, topic: d.topic, ids: d.ids || [], dive: i + 1 }); });
      });
      if (sy.discussion) pool.push({ text: sy.discussion, topic: '', ids: [], dive: 0 });
      return Promise.resolve(pick(pool, round));
    }
    /* Learning goal from a High relevance paper in the last 7 days. */
    var cutoff = dayNumber(today) - 7;
    var goals = [];
    (state.data.dailyUpdates || []).slice().reverse().forEach(function (day) {
      if (!day.date || dayNumber(day.date) < cutoff) return;
      (day.papers || []).forEach(function (p) {
        if (p.learningGoal && /high/i.test(String(p.relevance || '').split(/[—-]/)[0])) goals.push(p);
      });
    });
    return Promise.resolve(pick(goals, round));
  }

  function drawPdPrompt() {
    var el = $('pd-prompt');
    if (!el) return;
    if (!prompt) { el.hidden = true; el.replaceChildren(); return; }
    var t = prompt.type, it = prompt.item, html = '';
    var LABELS = { evidence: 'Evidence that backs you', crew: 'Crew question', goal: 'Learning goal' };
    var head = '<div class="panel-head"><span class="panel-kicker panel-kicker-accent">Today · ' + LABELS[t] + '</span></div>';
    if (t === 'evidence') {
      html = head +
        '<h3 class="pd-prompt-q">' + esc(it.shortTitle || it.title) + '</h3>' +
        '<p class="pd-prompt-finding">' + esc(it.finding) + '</p>' +
        (it.caveat ? '<p class="pd-prompt-caveat"><span class="brief-label">Caveat</span> ' + esc(it.caveat) + '</p>' : '') +
        '<p class="pd-prompt-meta">' + esc([it.journal, it.studyType].filter(Boolean).join(' · ')) + '</p>' +
        '<a class="brief-card-go" href="#paper=' + encodeURIComponent(it.id) + '">Read the paper' + ico('arrow') + '</a>';
    } else if (t === 'crew') {
      var byId = {};
      ((state.brief && state.brief.papers) || []).forEach(function (p) { byId[p.id] = p; });
      var reads = it.ids.filter(function (id) { return byId[id]; }).map(function (id) {
        return '<a class="brief-ref" href="#paper=' + encodeURIComponent(id) + '">' + esc(byId[id].title) + '</a>';
      }).join('<span class="brief-sep"> · </span>');
      html = head +
        '<p class="pd-prompt-crew">' + esc(it.text) + '</p>' +
        '<p class="pd-prompt-meta">Take it to your crew partner or station' + (it.topic ? ' · ' + esc(it.topic) : '') + '</p>' +
        (reads ? '<p class="pd-prompt-reads"><span class="brief-label">Read</span> ' + reads + '</p>' : '') +
        '<a class="brief-card-go" href="' + (it.dive ? '#brief=dive-' + it.dive : '#brief') + '">' +
          (it.dive ? 'More on this topic' : 'Read the full issue') + ico('arrow') + '</a>';
    } else {
      var p = it;
      html = head +
        '<p class="pd-prompt-goal">' + esc(p.learningGoal) + '</p>' +
        '<p class="pd-prompt-meta">From <a href="#paper=' + encodeURIComponent(p.id) + '">' + esc(p.shortTitle || p.title) + '</a></p>' +
        footHTML(p);
    }
    setHTML(el, html);
    el.className = 'panel pd-prompt is-' + t;
    el.hidden = false;
    if (t === 'goal') bindActs(el);
  }

  function dayLabel(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return '';
    return new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
  }

  function renderWeeklyPicks() {
    if (!$('weekly-picks')) return;
    var w = state.data.weeklyTldr || {};
    var picks = w.topPicks || state.data.featuredPapers || [];
    $('weekly-pick-week').textContent = pickWeekLabel(w.dateRange);
    setHTML($('weekly-picks'), picks.map(function (p, i) {
      var why = p.featuredReason || p.why || p.reason || '';
      return '<article class="paper-card">' +
        '<div class="pick-head">' +
          '<span class="pick-rank">' + pad(i + 1) + '</span>' +
          tagsHTML(p) +
        '</div>' +
        headingHTML(p) +
        (p.summary ? '<p class="paper-summary" data-expand>' + esc(p.summary) + '</p>' : '') +
        (why ? '<div class="why"><span class="why-kicker">Why it\'s picked</span>' +
               '<span class="why-text">' + esc(why) + '</span></div>' : '') +
        extraHTML(p) +
        footHTML(p) +
      '</article>';
    }).join(''));
    bindActs($('weekly-picks'));
  }

  /* "3–10 Nov 2026" → "Week of 3–10 Nov". The year stays when the range
     crosses one. */
  function pickWeekLabel(range) {
    if (!range) return '';
    var r = String(range);
    if ((r.match(/\d{4}/g) || []).length === 1) r = r.replace(/\s*\d{4}\s*$/, '');
    return 'Week of ' + r;
  }

  function renderSaved() {
    var list = savedPapers();
    $('saved-empty').hidden = list.length > 0;
    $('saved-tools').hidden = list.length === 0;
    setHTML($('saved-list'), list.map(cardHTML).join(''));
    bindActs($('saved-list'));
    renderSavedStatus();
    if (state.tab === 'saved') renderKicker();
  }
  /* "Synced to your account" / "Sign in to keep them on all your devices";
     js/cpd.js fills it. Without cpd.js the line stays hidden. */
  function renderSavedStatus() {
    var el = $('saved-sync');
    if (!el) return;
    if (hooks.savedStatus) hooks.savedStatus(el); else el.hidden = true;
  }

  /* ── podcast ────────────────────────────────────────── */

  /* One shared Audio element for the whole app: starting an episode from
     anywhere stops whatever was playing (single-player invariant). */
  var audioEl = null;
  var lastSave = 0;
  function getAudio() {
    if (!audioEl) {
      audioEl = new Audio();
      ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata'].forEach(function (ev) {
        audioEl.addEventListener(ev, syncPlayerUi);
      });
      audioEl.addEventListener('timeupdate', function () {
        if (Date.now() - lastSave > 5000) savePosition();
      });
      audioEl.addEventListener('pause', function () { savePosition(); renderEpisodes(); });
      /* Usage stats (js/track.js): first play of each episode per page load, and finishes. */
      var counted = {};
      audioEl.addEventListener('play', function () {
        if (window.ppTrack && state.playDate && !counted[state.playDate]) { counted[state.playDate] = 1; window.ppTrack('episode_play', state.playDate); }
      });
      audioEl.addEventListener('ended', function () {
        if (window.ppTrack && state.playDate) window.ppTrack('episode_complete', state.playDate);
        delete state.positions[state.playDate];
        persistJSON(POS_KEY, state.positions);
        renderEpisodes();
      });
    }
    return audioEl;
  }

  /* Listening position per episode, so a half-played episode resumes. */
  function savePosition() {
    var a = audioEl;
    if (!a || !state.playDate || !a.duration) return;
    lastSave = Date.now();
    if (a.currentTime > 5 && a.currentTime < a.duration - 10) {
      state.positions[state.playDate] = Math.floor(a.currentTime);
    } else if (a.currentTime >= a.duration - 10) {
      delete state.positions[state.playDate];
    }
    persistJSON(POS_KEY, state.positions);
  }

  function playEpisode(ep) {
    var a = getAudio();
    if (state.playDate === ep.date) {
      if (a.paused) a.play(); else a.pause();
      return;
    }
    savePosition();
    a.src = ep.url || 'audio/' + ep.file;  /* audio lives on R2 (audio.paramedicpapers.com) */
    a.defaultPlaybackRate = a.playbackRate = state.rate;
    state.playDate = ep.date;
    var resume = state.positions[ep.date] || 0;
    if (resume) {
      a.addEventListener('loadedmetadata', function seek() {
        a.removeEventListener('loadedmetadata', seek);
        if (resume < a.duration - 10) a.currentTime = resume;
      });
    }
    a.play();
    /* "Paramedic Papers Daily — 2 October 2026" → "2 October 2026": the
       bar is narrow on phones and the show name adds nothing there. Newer
       titles lead with the paper ("Short title · 13 Nov") and stay whole. */
    $('player-title').textContent = ep.title.replace(/^Paramedic Papers Daily\s*—\s*/, '') || ep.title;
    $('player').hidden = false;
    document.body.classList.add('has-player');
    setMediaSession(ep);
    syncPlayerUi();
  }

  /* Lock-screen / headphone / car controls. */
  function setMediaSession(ep) {
    if (!('mediaSession' in navigator)) return;
    var icon = new URL('icon-512.png', location.href).href;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: ep.title, artist: 'Paramedic Papers Daily', album: 'Paramedic Papers',
      artwork: [{ src: icon, sizes: '512x512', type: 'image/png' }]
    });
    var a = getAudio();
    var handlers = {
      play: function () { a.play(); },
      pause: function () { a.pause(); },
      seekbackward: function (d) { skip(-((d && d.seekOffset) || 15)); },
      seekforward: function (d) { skip((d && d.seekOffset) || 30); },
      seekto: function (d) { if (d && d.seekTime != null) a.currentTime = d.seekTime; }
    };
    Object.keys(handlers).forEach(function (k) {
      try { navigator.mediaSession.setActionHandler(k, handlers[k]); } catch (e) {}
    });
  }

  function skip(sec) {
    var a = getAudio();
    if (!a.duration) return;
    a.currentTime = Math.max(0, Math.min(a.duration - 0.5, a.currentTime + sec));
  }

  function fmtClock(s) {
    s = Math.max(0, Math.floor(s || 0));
    return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }

  /* Reflect audio state onto every play button ([data-ep-play]) and the
     strip's progress bar. Called from audio events and after renders. */
  function syncPlayerUi() {
    var a = getAudio();
    var playing = !a.paused && !a.ended && a.src;
    document.querySelectorAll('[data-ep-play]').forEach(function (btn) {
      var on = playing && btn.getAttribute('data-ep-play') === state.playDate;
      btn.classList.toggle('is-on', on);
      var p = btn.querySelector('.ply'), s = btn.querySelector('.pse');
      if (p && s) { p.style.display = on ? 'none' : ''; s.style.display = on ? '' : 'none'; }
    });
    var bar = $('strip-progress');
    if (bar) bar.style.width = (a.duration ? (a.currentTime / a.duration) * 100 : 0) + '%';
    var lbar = $('latest-progress'), latest = state.episodes[0];
    if (lbar) lbar.style.width = (latest && state.playDate === latest.date && a.duration ? (a.currentTime / a.duration) * 100 : 0) + '%';

    $('player-play').setAttribute('data-ep-play', state.playDate || '');
    var seek = $('player-seek');
    if (a.duration && !seek.matches(':active')) {
      seek.max = Math.floor(a.duration);
      seek.value = Math.floor(a.currentTime);
      seek.style.setProperty('--pct', (a.currentTime / a.duration * 100) + '%');
    }
    $('player-time').textContent = fmtClock(a.currentTime) + ' / ' + fmtClock(a.duration);
    if ('mediaSession' in navigator && a.duration && navigator.mediaSession.setPositionState) {
      try {
        navigator.mediaSession.setPositionState({
          duration: a.duration, playbackRate: a.playbackRate, position: Math.min(a.currentTime, a.duration)
        });
      } catch (e) {}
    }
  }

  async function loadEpisodes() {
    var resp = await fetch('data/episodes.json?t=' + Date.now(), { cache: 'no-cache' });
    if (!resp.ok) throw new Error('episodes.json not available');
    var d = await resp.json();
    return d.episodes || [];
  }

  /* Latest episode at the top of Home. Pure render — listeners live in
     bindPodcast() so refreshes can't stack duplicates. */
  function renderPodcastStrip() {
    var strip = $('podcast-strip');
    if (!strip) return;
    /* Still loading: keep the placeholder (it holds the space). */
    if (!state.episodesLoaded) return;
    if (!state.episodes.length) { strip.hidden = true; return; }
    var ep = state.episodes[0];
    strip.hidden = false;
    $('strip-play').disabled = false;
    $('strip-title').textContent = ep.title;
    $('strip-dur').textContent = fmtDur(ep.durationSec);
    var btn = $('strip-play');
    btn.setAttribute('data-ep-play', ep.date);
    btn.setAttribute('aria-label', 'Play ' + ep.title);
    syncPlayerUi();
  }

  /* Latest episode in its own box at the top of the Podcast tab. */
  function renderLatestEpisode() {
    var box = $('ep-latest');
    if (!box) return;
    if (!state.episodes.length) { box.hidden = true; return; }
    var ep = state.episodes[0];
    box.hidden = false;
    $('latest-date').textContent = ep.date + (ep.kind === 'archive' ? ' · From the archive' : '');
    $('latest-title').textContent = ep.title;
    $('latest-desc').textContent = ep.description || '';
    $('latest-len').textContent = epLenLabel(ep);
    var btn = $('latest-play');
    btn.setAttribute('data-ep-play', ep.date);
    btn.setAttribute('aria-label', 'Play ' + ep.title);
  }

  /* Full episode list on the Podcast tab. */
  function renderEpisodes() {
    var list = $('episode-list');
    if (!list) return;
    $('episode-count').textContent = state.episodes.length || '';
    $('episodes-empty').hidden = !!state.episodes.length;
    renderLatestEpisode();
    setHTML(list, state.episodes.map(function (ep) {
      var hasNotes = (ep.papers && ep.papers.length) || ep.transcript;
      return '<div class="ep-row" data-ep="' + esc(ep.date) + '">' +
        '<div class="ep-main">' +
          '<button class="ep-play" data-ep-play="' + esc(ep.date) + '" type="button" aria-label="Play ' + esc(ep.title) + '">' +
            playIconSVG() +
          '</button>' +
          '<div class="ep-meta">' +
            '<span class="ep-date">' + esc(ep.date) + (ep.kind === 'archive' ? ' · From the archive' : '') + '</span>' +
            '<span class="ep-name">' + esc(ep.title) + '</span>' +
            '<span class="ep-desc">' + esc(ep.description) + '</span>' +
            (hasNotes ? '<button class="link-btn ep-notes-btn" data-notes type="button" aria-expanded="false">Show notes</button>' : '') +
          '</div>' +
          '<span class="ep-len">' + epLenLabel(ep) + '</span>' +
        '</div>' +
        (hasNotes ? '<div class="ep-notes" hidden="until-found">' + notesHTML(ep) + '</div>' : '') +
      '</div>';
    }).join(''));
    list.querySelectorAll('[data-notes]').forEach(function (btn) {
      btn.addEventListener('click', function () { toggleNotes(btn.closest('.ep-row')); });
    });
    list.querySelectorAll('[data-transcript]').forEach(function (btn) {
      btn.addEventListener('click', function () { loadTranscript(btn); });
    });
    bindPaperLinks(list);
    list.querySelectorAll('[data-ep-play]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var d = btn.getAttribute('data-ep-play');
        var ep = state.episodes.filter(function (e) { return e.date === d; })[0];
        if (ep) playEpisode(ep);
      });
    });
    syncPlayerUi();
  }

  /* Show notes: the papers covered (linking into the feed when the paper is
     on the dashboard) and the transcript, fetched on demand. */
  function notesHTML(ep) {
    var out = '';
    if (ep.papers && ep.papers.length) {
      out += '<ol class="ep-papers">' + ep.papers.map(function (pp) {
        var onSite = pp.id && paperById(pp.id);
        var label = esc(pp.title) + (pp.journal ? ' <span class="ep-journal">' + esc(pp.journal) + '</span>' : '');
        if (onSite) return '<li><button class="ep-paper" data-paper-link="' + esc(pp.id) + '" type="button">' + label + '</button></li>';
        var href = externalHref(pp);
        return '<li>' + (href !== '#' ? '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + label + '</a>' : label) + '</li>';
      }).join('') + '</ol>';
    }
    if (ep.transcript) {
      out += '<button class="link-btn" data-transcript="' + esc(ep.transcriptUrl || 'audio/' + ep.transcript) + '" type="button">Read transcript</button>' +
        '<div class="ep-transcript" hidden></div>';
    }
    return out;
  }

  function toggleNotes(row, open) {
    var notes = row && row.querySelector('.ep-notes');
    var btn = row && row.querySelector('[data-notes]');
    if (!notes) return;
    var show = open === undefined ? !!notes.hidden : open;
    fold(notes, !show);
    btn.textContent = show ? 'Hide notes' : 'Show notes';
    btn.setAttribute('aria-expanded', String(show));
  }

  function loadTranscript(btn) {
    var box = btn.nextElementSibling;
    if (!box.hidden) { box.hidden = true; btn.textContent = 'Read transcript'; return; }
    btn.textContent = 'Loading…';
    fetch(btn.getAttribute('data-transcript'))
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then(function (text) {
        setHTML(box, text.trim().split(/\n\s*\n/).map(function (para) {
          return '<p>' + esc(para) + '</p>';
        }).join(''));
        box.hidden = false;
        btn.textContent = 'Hide transcript';
      })
      .catch(function () { btn.textContent = 'Transcript unavailable'; });
  }

  /* Paper buttons inside show notes open the paper in the feed. */
  function bindPaperLinks(root) {
    root.querySelectorAll('[data-paper-link]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        location.hash = 'paper=' + encodeURIComponent(btn.getAttribute('data-paper-link'));
      });
    });
  }

  /* paper id → newest episode that covered it */
  function episodeForPaper(id) {
    for (var i = 0; i < state.episodes.length; i++) {
      var ps = state.episodes[i].papers || [];
      for (var j = 0; j < ps.length; j++) if (ps[j].id === id) return state.episodes[i];
    }
    return null;
  }

  function playIconSVG() {
    return '<svg class="hi hi-solid" aria-hidden="true">' +
      '<use class="ply" href="#hi-play"/>' +
      '<use class="pse" href="#hi-pause" style="display:none"/></svg>';
  }

  /* Hugeicons glyph from the sprite at the top of index.html. */
  function ico(name, cls) {
    return '<svg class="hi' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#hi-' + name + '"/></svg>';
  }

  function fmtDur(s) { return Math.max(1, Math.round(s / 60)) + ' min'; }

  function epLenLabel(ep) {
    var pos = state.positions[ep.date];
    return pos ? fmtDur(ep.durationSec - pos) + ' left' : fmtDur(ep.durationSec);
  }

  /* Static listeners, bound once. */
  function bindPodcast() {
    $('strip-play').addEventListener('click', function () {
      if (state.episodes.length) playEpisode(state.episodes[0]);
    });
    $('latest-play').addEventListener('click', function () {
      if (state.episodes.length) playEpisode(state.episodes[0]);
    });
    $('strip-open').addEventListener('click', function () { setTab('podcast'); });
    $('btn-copy-feed').addEventListener('click', function () {
      var btn = $('btn-copy-feed');
      copyText($('feed-url').textContent.trim(), btn, 'Copied');
    });

    $('player-play').addEventListener('click', function () {
      var a = getAudio();
      if (!a.src) return;
      if (a.paused) a.play(); else a.pause();
    });
    $('player-back').addEventListener('click', function () { skip(-15); });
    $('player-fwd').addEventListener('click', function () { skip(30); });
    $('player-seek').addEventListener('input', function (e) {
      var a = getAudio();
      if (a.duration) a.currentTime = Number(e.target.value);
    });
    $('player-rate').addEventListener('click', function () {
      state.rate = RATES[(RATES.indexOf(state.rate) + 1) % RATES.length];
      try { localStorage.setItem(RATE_KEY, String(state.rate)); } catch (e) {}
      var a = getAudio();
      a.defaultPlaybackRate = a.playbackRate = state.rate;
      renderRate();
    });
    renderRate();
  }

  function renderRate() {
    $('player-rate').textContent = state.rate + '×';
  }

  function loadRate() {
    var r = 1;
    try { r = Number(localStorage.getItem(RATE_KEY)) || 1; } catch (e) {}
    return RATES.indexOf(r) !== -1 ? r : 1;
  }

  /* ── clipboard / share ──────────────────────────────── */

  /* Async Clipboard API only (it needs https, which the site always has).
     The button's label shows the outcome, and screen readers hear it,
     including when the browser refuses access. */
  function copyText(text, btn, okText) {
    var write = navigator.clipboard && navigator.clipboard.writeText
      ? navigator.clipboard.writeText(text)
      : Promise.reject(new Error('no clipboard'));
    write.then(function () { flash(btn, okText); }, function () { flash(btn, 'Copy failed'); });
  }

  var flashTimers = new WeakMap();
  function flash(btn, text) {
    var el = btn.querySelector('.lbl') || btn;  /* keep the icon beside the label */
    var orig = btn.getAttribute('data-label') || el.textContent;
    btn.setAttribute('data-label', orig);
    el.textContent = text;
    announce(text);
    clearTimeout(flashTimers.get(btn));  /* a repeat tap restarts the timer */
    flashTimers.set(btn, setTimeout(function () { el.textContent = orig; }, 1500));
  }

  /* Install app (web guidance phase 7; Oscar chose a button, 21 Nov 2026).
     navigator.install() where the browser has it, else the
     beforeinstallprompt event (Chrome, Edge, Android). The button (the
     sidebar on desktop, the More menu on phones) shows only when one of
     them can actually install, and never inside the installed app. No
     step-by-step fallback for Safari or Firefox: their own menus do it. */
  var installPrompt = null;
  var hasWebInstall = typeof Navigator !== 'undefined' && typeof Navigator.prototype.install === 'function';
  function isInstalledView() {
    return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches || navigator.standalone === true;
  }
  function canInstall() {
    return !isInstalledView() && (hasWebInstall || !!installPrompt);
  }
  function renderInstall() {
    var b = $('btn-install');
    if (b) b.hidden = !canInstall();
    if (hooks.installChanged) hooks.installChanged();
  }
  function bindInstall() {
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();   /* no automatic mini-infobar; the button offers it */
      installPrompt = e;
      renderInstall();
    });
    window.addEventListener('appinstalled', function () {
      installPrompt = null;
      hasWebInstall = false;
      renderInstall();
    });
    var b = $('btn-install');
    if (b) b.addEventListener('click', function () { runInstall(b); });
    renderInstall();
  }
  /* Must run straight from a click: navigator.install() needs the tap's
     user activation, so nothing is awaited before it. */
  function runInstall(btn) {
    if (btn && btn.getAttribute('aria-disabled') === 'true') return Promise.resolve();
    if (btn) btn.setAttribute('aria-disabled', 'true');   /* not disabled: keeps focus */
    var done = function () { if (btn) btn.removeAttribute('aria-disabled'); renderInstall(); };
    var job;
    if (hasWebInstall) {
      job = navigator.install().then(function () {
        hasWebInstall = false;
        announce(SITE.name + ' is installed. Open it from your home screen or apps.');
      });
    } else if (installPrompt) {
      var ev = installPrompt;
      installPrompt = null;   /* single use */
      job = ev.prompt().then(function () { return ev.userChoice; }).then(function (c) {
        announce(c && c.outcome === 'accepted' ? SITE.name + ' is installed. Open it from your home screen or apps.' : 'Install cancelled.');
      });
    } else {
      job = Promise.resolve();
    }
    return job.catch(function (err) {
      if (err && err.name === 'AbortError') announce('Install cancelled.');
      else { announce('Install couldn’t start. Try your browser’s menu instead.'); console.error(err); }
    }).then(done, done);
  }

  /* Read a short status aloud: ariaNotify where the browser has it, else
     the page's polite live region (index.html #pp-announce). */
  var announceTimer = null;
  function announce(text) {
    if (typeof document.ariaNotify === 'function') { document.ariaNotify(text); return; }
    var live = $('pp-announce');
    if (!live) return;
    live.textContent = '';
    requestAnimationFrame(function () { live.textContent = text; });
    clearTimeout(announceTimer);
    announceTimer = setTimeout(function () { live.textContent = ''; }, 5000);
  }

  /* Native share sheet where there is one (phones), else copy the link. */
  function sharePaper(id, btn) {
    var p = paperById(id);
    if (!p) return;
    var url = paperLink(id);
    if (navigator.share) {
      navigator.share({ title: p.title, text: p.title + ' (' + (p.journal || 'paper') + ')', url: url })
        .catch(function () {});
    } else {
      copyText(url, btn, 'Link copied');
    }
  }

  /* Saved papers as a numbered plain-text reference list. */
  function citationList() {
    return savedPapers().map(function (p, i) {
      var parts = [p.title.replace(/\.$/, '') + '.'];
      if (p.journal) parts.push(p.journal + '.');
      if (p.date) parts.push(p.date.slice(0, 4) + '.');
      if (p.doi) parts.push('https://doi.org/' + p.doi);
      else if (p.pmid) parts.push('https://pubmed.ncbi.nlm.nih.gov/' + p.pmid + '/');
      return (i + 1) + '. ' + parts.join(' ');
    }).join('\n');
  }

  /* ── card builders ──────────────────────────────────── */

  function cardHTML(p) { return '<article class="paper-card">' + cardInnerHTML(p) + '</article>'; }

  /* One card for Home, Feed and Saved at every width (review BC1, option A):
     the plain-English headline (shortTitle) leads, the paper's full title
     follows in italic serif (linked to the paper), then two lines of
     summary. A card has a single expanded state: the Details button and a
     tap on the summary both toggle it. Expanded = full summary plus the
     details panel (Design / Found / Caveat / Relevance). Papers without a
     headline keep the full title as the heading. */
  function cardInnerHTML(p) {
    return tagsHTML(p) + headingHTML(p) +
      (p.summary ? '<p class="paper-summary" data-expand>' + esc(p.summary) + '</p>' : '') +
      extraHTML(p) +
      footHTML(p);
  }

  function headingHTML(p) {
    var head = String(p.shortTitle || '').trim();
    if (!head || head === String(p.title || '').trim()) {
      return '<h3 class="paper-title">' + titleLinkHTML(p) + '</h3>';
    }
    return '<h3 class="paper-headline">' + esc(head) + '</h3>' +
      '<p class="paper-fulltitle">' + titleLinkHTML(p) + '</p>';
  }

  /* Structured triage fields (papers from 2 Oct 2026 on). */
  function hasFacts(p) { return !!(p.design || p.finding || p.caveat || relevanceText(p)); }

  /* Relevance minus its rating prefix ("🟢 High — "); the rating is
     already the "High rel" tag. */
  function relevanceText(p) {
    var t = String(p.relevance || '').replace(
      /^\s*(?:[🟢🟡🔴]\s*)?(?:(?:High|Medium|Med|Moderate|Low|Indirect)(?:\s+(?:transferability|relevance))?)?\s*(?:[—–:-]\s*|$)/iu, '').trim();
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function factsHTML(p) {
    var rows = [];
    if (p.design || p.n) rows.push(['Design', [p.design, p.n].filter(Boolean).join(' · ')]);
    if (p.finding) rows.push(['Found', p.finding]);
    if (p.caveat) rows.push(['Caveat', p.caveat]);
    var rel = relevanceText(p);
    if (rel) rows.push(['Relevance', rel]);
    return '<dl class="facts">' + rows.map(function (r) {
      return '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd></div>';
    }).join('') + '</dl>';
  }

  /* Row between summary and footer: the Details toggle and a play button
     when an episode covered the paper. Empty when neither applies. */
  function extraHTML(p) {
    var ep = episodeForPaper(p.id);
    var facts = hasFacts(p);
    if (!facts && !ep) return '';
    return '<div class="paper-extra">' +
      (facts ? '<button class="act" data-details type="button" aria-expanded="false">Details</button>' : '') +
      (ep ? '<button class="act act-ep" data-episode="' + esc(ep.date) + '" type="button">' + ico('play', 'hi-solid') + 'Episode · ' +
            esc(shortDate(new Date(ep.date + 'T00:00:00'))) + '</button>' : '') +
      '</div>' +
      (facts ? '<div class="facts-wrap" hidden="until-found">' + factsHTML(p) + '</div>' : '');
  }

  /* topic / studyType are optional — rendered only when the backend supplies them. */
  function tagsHTML(p) {
    var out = '<div class="tagrow">';
    if (isNew(p)) out += '<span class="tag tag-new">New</span>';
    if (p.topic) out += '<span class="tag">' + esc(p.topic) + '</span>';
    if (p.studyType) out += '<span class="tag tag-outline">' + esc(p.studyType) + '</span>';
    if (p.bottomLine) out += '<span class="tag tag-bl bl-' + esc(p.bottomLine.split(' ')[0].toLowerCase()) + '">' + esc(p.bottomLine) + '</span>';
    var lvl = relLevel(p.relevance);
    if (lvl) out += '<span class="rel' + (lvl === 'High' ? ' rel-high' : '') + '">' + lvl + ' rel</span>';
    return out + '</div>';
  }

  function titleLinkHTML(p) {
    var href = externalHref(p);
    if (href === '#') return esc(p.title);
    return '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(p.title) + '</a>';
  }

  function footHTML(p) {
    var meta = esc(p.journal || '');
    /* Publication date when known (Crossref/PubMed; may be month-only),
       otherwise the date we found it. */
    var pub = pubLabel(p.pubDate);
    if (pub) meta += ' · ' + pub;
    else if (p.date) meta += ' · ' + shortDate(new Date(p.date + 'T00:00:00'));
    var saved = isSaved(p.id);
    var links = '';
    if (p.pmid) links += '<a class="act" href="https://pubmed.ncbi.nlm.nih.gov/' + encodeURIComponent(p.pmid) + '/" target="_blank" rel="noopener">PubMed' + ico('arrow') + '</a>';
    if (p.doi) links += '<a class="act" href="https://doi.org/' + encodeURIComponent(p.doi) + '" target="_blank" rel="noopener">DOI' + ico('arrow') + '</a>';
    return '<div class="paper-foot">' +
      '<span class="paper-meta">' + meta + '</span>' +
      '<span class="paper-acts">' + links +
        '<button class="act" data-share="' + esc(p.id) + '" type="button">' + ico('share') + '<span class="lbl">Share</span></button>' +
        '<button class="act' + (saved ? ' is-saved' : '') + '" data-save="' + esc(p.id) + '" type="button" aria-pressed="' + saved + '">' +
          ico('saved') + '<span class="lbl">' + (saved ? 'Saved' : 'Save') + '</span>' +
        '</button>' +
        /* "Log PD" (js/cpd.js). */
        (hooks.paperAct ? hooks.paperAct(p) : '') +
      '</span></div>';
  }

  function toggleCard(card) {
    if (!card) return;
    var open = card.classList.toggle('is-expanded');
    var box = card.querySelector('.facts-wrap');
    var btn = card.querySelector('[data-details]');
    if (box) fold(box, !open);
    if (btn) {
      btn.textContent = open ? 'Hide details' : 'Details';
      btn.setAttribute('aria-expanded', String(open));
    }
  }

  function dayHeadHTML(label, n) {
    return '<div class="day-head"><span class="label">' + esc(label) + '</span>' +
      '<span class="rule"></span><span class="n">' + n + ' paper' + (n === 1 ? '' : 's') + '</span></div>';
  }

  function bindActs(root) {
    root.querySelectorAll('[data-save]').forEach(function (btn) {
      btn.addEventListener('click', function () { toggleSave(btn.getAttribute('data-save')); });
    });
    root.querySelectorAll('[data-share]').forEach(function (btn) {
      btn.addEventListener('click', function () { sharePaper(btn.getAttribute('data-share'), btn); });
    });
    root.querySelectorAll('[data-details]').forEach(function (btn) {
      btn.addEventListener('click', function () { toggleCard(btn.closest('article')); });
    });
    root.querySelectorAll('[data-log]').forEach(function (btn) {
      btn.addEventListener('click', function () { if (hooks.logPaper) hooks.logPaper(btn.getAttribute('data-log')); });
    });
    root.querySelectorAll('[data-expand]').forEach(function (el) {
      el.addEventListener('click', function () {
        /* Don't hijack a text selection. */
        if (String(window.getSelection && window.getSelection()).length) return;
        toggleCard(el.closest('article'));
      });
    });
    root.querySelectorAll('[data-episode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var d = btn.getAttribute('data-episode');
        var ep = state.episodes.filter(function (e) { return e.date === d; })[0];
        if (ep) playEpisode(ep);
      });
    });
  }

  /* Re-render every paper list (after episodes load, so cards gain their
     episode buttons). */
  function renderPaperLists() {
    if (!state.data) return;
    renderToday(); renderFeed(); renderWeeklyPicks(); renderSaved(); drawPdPrompt();
  }

  /* ── saved ──────────────────────────────────────────── */

  function loadSaved() { return loadJSON(SAVED_KEY); }
  function loadJSON(key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; }
    catch (e) { return {}; }
  }
  function persistJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function persistSaved() {
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(state.saved)); } catch (e) {}
  }
  function isSaved(id) { return !!state.saved[id]; }
  function toggleSave(id) {
    if (state.saved[id]) delete state.saved[id]; else state.saved[id] = true;
    persistSaved();
    renderSavedLists();
    if (hooks.savedChanged) hooks.savedChanged(id, !!state.saved[id]);
  }
  /* Replace the whole list (js/cpd.js, after syncing with the account). */
  function setSaved(ids) {
    var next = {};
    ids.forEach(function (id) { next[id] = true; });
    state.saved = next;
    persistSaved();
    renderSavedLists();
  }
  function renderSavedLists() {
    if (state.data) { renderToday(); renderFeed(); renderWeeklyPicks(); renderSaved(); renderSidebar(); drawPdPrompt(); }
    else renderSavedStatus();
  }
  function savedPapers() {
    return allPapers().filter(function (p) { return isSaved(p.id); });
  }

  /* ── bindings ───────────────────────────────────────── */

  /* ── PD brief sign-up result ──────────────────────── */

  /* The confirm link in the sign-up email (join.paramedicpapers.com/confirm)
     redirects here with ?pd=confirmed|already|expired, plus &when=<phrase>
     on success ("on your 3A PD shift", "every Tuesday"). Shown once at the
     top of Home; the query is dropped from the address bar so a reload or a
     shared link doesn't show it again. */
  /* First-visit intro on Home (review QW3). Stays until dismissed, or until
     the reader comes back through a PD brief confirm link. */
  var INTRO_KEY = 'pp:intro-closed';
  /* Returning readers see a support card in the intro's place (Support
     page, Nov 2026). pp:visits counts distinct days this device opened
     the app: {first, last, days}. "Returning" = 4+ days, first visit a
     week or more ago. Dismissing, "Maybe later" or tapping through sets
     pp:support-snooze to a date 60 days out. The pre-paint script in
     index.html makes the same call, so keep the two in step. */
  var VISITS_KEY = 'pp:visits';
  var SUPPORT_SNOOZE_KEY = 'pp:support-snooze';
  var SUPPORT_SNOOZE_DAYS = 60;
  function isoDay(d) { return d.toISOString().slice(0, 10); }
  function countVisit() {
    try {
      var v = JSON.parse(localStorage.getItem(VISITS_KEY) || '{}') || {};
      var today = isoDay(new Date());
      if (v.last === today) return;
      v.first = v.first || today;
      v.last = today;
      v.days = (Number(v.days) || 0) + 1;
      localStorage.setItem(VISITS_KEY, JSON.stringify(v));
    } catch (e) {}
  }
  function showSupportCard() {
    try {
      var v = JSON.parse(localStorage.getItem(VISITS_KEY) || '{}') || {};
      var snooze = localStorage.getItem(SUPPORT_SNOOZE_KEY) || '';
      var today = isoDay(new Date());
      var back = v.days >= 4 && v.first && (Date.parse(today) - Date.parse(v.first)) >= 7 * 864e5;
      return !!back && !(snooze > today);
    } catch (e) { return false; }
  }
  /* A regular has seen the intro enough, so snoozing also retires it. */
  function setSupportSnooze() {
    try {
      localStorage.setItem(SUPPORT_SNOOZE_KEY, isoDay(new Date(Date.now() + SUPPORT_SNOOZE_DAYS * 864e5)));
      localStorage.setItem(INTRO_KEY, '1');
    } catch (e) {}
  }
  function snoozeSupport() { setSupportSnooze(); renderIntro(); }
  function closeIntro() {
    try { localStorage.setItem(INTRO_KEY, '1'); } catch (e) {}
    renderIntro();
  }
  function renderIntro() {
    var el = $('home-intro');
    if (!el) return;
    var sup = $('home-support');
    var support = !!sup && showSupportCard();
    var closed = false;
    try { closed = localStorage.getItem(INTRO_KEY) === '1'; } catch (e) {}
    var intro = !support && !closed;
    el.hidden = !intro;
    if (sup) sup.hidden = !support;
    $('page-home').classList.toggle('has-intro', intro || support);
    if (!el.dataset.bound) {
      el.dataset.bound = '1';
      $('home-intro-close').addEventListener('click', closeIntro);
      if (sup) {
        $('home-support-close').addEventListener('click', snoozeSupport);
        $('home-support-later').addEventListener('click', snoozeSupport);
        /* Snooze without re-rendering, so the card doesn't vanish under
           the tap before the browser follows the link. */
        $('home-support-go').addEventListener('click', setSupportSnooze);
      }
      bindAboutModal();
    }
  }

  /* The intro's two buttons open popups so the reader stays on Home:
     "How it works" shows the about text, "Get the PD brief" shows the
     join.paramedicpapers.com form in a frame (loaded on first open).
     Close with the X, Esc/back (native) or a tap outside (closedby="any").
     On ctrl/cmd-click the links work as normal pages. */
  function bindAboutModal() {
    bindPopup(['home-intro-about'], 'about-modal', 'about-modal-close');
    /* Other About links that should open the popup too (sidebar, footer on
       sites built by tools/siteapp.py). Ctrl/cmd-click opens the page. */
    var about = $('about-modal');
    if (about) document.querySelectorAll('a[data-about]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return;
        e.preventDefault();
        if (!about.open) about.showModal();
        about.scrollTop = 0;
      });
    });
    /* The PD tab's sign-up line opens the same popup. */
    bindPopup(['home-intro-join', 'pd-join', 'support-join'], 'join-modal', 'join-modal-close', function () {
      /* The sign-up page can't see this app's theme toggle, so pass it
         (join.paramedicpapers.com reads ?theme=light|dark). Reload the
         frame only if the theme changed since it was last opened. */
      var frame = $('join-modal-frame');
      var theme = shownTheme();
      var src = $('home-intro-join').href.replace(/\/?$/, '/') + '?theme=' + theme;
      if (frame.getAttribute('src') !== src) frame.setAttribute('src', src);
    });
  }
  function bindPopup(linkIds, dlgId, closeId, onOpen) {
    var links = linkIds.map($).filter(Boolean);
    var dlg = $(dlgId);
    if (!links.length || !dlg) return;
    function close() { if (dlg.open) dlg.close(); }
    /* The X has autofocus; the browser returns focus to the link on close. */
    links.forEach(function (link) {
      link.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return;
        e.preventDefault();
        if (onOpen) onOpen();
        dlg.showModal();
        dlg.scrollTop = 0;
      });
    });
    $(closeId).addEventListener('click', close);
    dlg.querySelectorAll('[data-about-close]').forEach(function (b) { b.addEventListener('click', close); });
  }

  /* Every link to /support.html in the app (masthead heart, sidebar, More
     menu, Home support card, footer, About popup) opens the Support popup
     instead of leaving the app. Delegated, so the More menu's row (drawn
     later by js/cpd.js) is covered too. Ctrl/cmd-click, and the popup's
     own "Full support page" button, still open the page. */
  function bindSupportModal() {
    var dlg = $('support-modal');
    if (!dlg) return;
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return;
      var link = e.target.closest && e.target.closest('a[href="/support.html"]');
      if (!link || link.hasAttribute('data-support-page')) return;
      e.preventDefault();
      /* Close whatever popup or sheet the link sat in first. */
      var host = link.closest('dialog');
      if (host && host.open) host.close();
      dlg.showModal();
      dlg.scrollTop = 0;
    });
    $('support-modal-close').addEventListener('click', function () { dlg.close(); });
    dlg.querySelectorAll('[data-about-close]').forEach(function (b) {
      b.addEventListener('click', function () { dlg.close(); });
    });
  }

  /* closedby="any" gives tap-outside close natively where supported. */
  function lightDismissFallback() {
    /* Runs everywhere, not only where closedby is missing: iOS Safari's
       native light dismiss doesn't reliably close on a tap of the dimmed
       area. Closing an already-closed dialog is a no-op, so doubling up
       with the native behaviour is harmless. Taps count on click (iOS
       may cancel the pointer events of a tap on the backdrop) and on a
       pointer press that both starts and ends outside, so a
       text-selection drag onto the backdrop doesn't close it. */
    function outside(x, y, dlg) {
      var r = dlg.getBoundingClientRect();
      return x < r.left || x > r.right || y < r.top || y > r.bottom;
    }
    document.querySelectorAll('dialog[closedby="any"]').forEach(function (dlg) {
      var pressedOutside = false;
      function shut() { if (dlg.open) dlg.close(); }
      dlg.addEventListener('pointerdown', function (e) { pressedOutside = outside(e.clientX, e.clientY, dlg); });
      dlg.addEventListener('pointerup', function (e) {
        if (pressedOutside && outside(e.clientX, e.clientY, dlg)) shut();
      });
      dlg.addEventListener('click', function (e) {
        if (e.target === dlg && outside(e.clientX, e.clientY, dlg)) shut();
      });
      dlg.addEventListener('touchend', function (e) {
        var t = e.changedTouches && e.changedTouches[0];
        if (t && e.target === dlg && outside(t.clientX, t.clientY, dlg)) shut();
      });
    });
  }


  function showSignupResult() {
    var q = new URLSearchParams(location.search);
    var kind = q.get('pd');
    if (!kind) return;
    var when = (q.get('when') || '').slice(0, 60);
    q.delete('pd'); q.delete('when');
    var rest = q.toString();
    try { history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash); } catch (e) {}

    var JOIN = 'https://join.paramedicpapers.com';
    var copy = {
      confirmed: {
        head: 'You\u2019re subscribed',
        body: 'Your first PD brief is on its way and should arrive within a few minutes.' +
          (when ? ' After that it arrives <b>' + esc(when) + '</b>.' : ''),
        tip: 'Can\u2019t see it? Check Junk, then add newsletter@paramedicpapers.com to your safe senders.'
      },
      already: {
        head: 'You\u2019re already subscribed',
        body: 'That link has already been used, so you\u2019re on the list. There\u2019s nothing else to do.'
      },
      expired: {
        head: 'That link has expired',
        body: 'Confirmation links work for 7 days. Sign up again and we\u2019ll send a fresh one.',
        cta: '<a class="link-btn" href="' + JOIN + '">Sign up again ' + ico('arrow') + '</a>'
      }
    }[kind];
    var el = $('pd-welcome');
    if (!copy || !el) return;
    if (kind === 'confirmed' || kind === 'already') {
      try { localStorage.setItem(INTRO_KEY, '1'); } catch (e) {}
    }
    setHTML(el, '<div class="panel-head">' +
        '<span class="panel-kicker panel-kicker-accent">' + (kind === 'expired' ? 'PD brief' : ico('check') + ' PD brief') + '</span>' +
        '<button class="pd-welcome-close" type="button" aria-label="Dismiss">' + ico('x') + '</button>' +
      '</div>' +
      '<h2 class="pd-welcome-head">' + copy.head + '</h2>' +
      '<p class="panel-lead">' + copy.body + '</p>' +
      (copy.tip ? '<p class="notice">' + copy.tip + '</p>' : '') +
      (copy.cta || ''));
    el.hidden = false;
    el.querySelector('.pd-welcome-close').addEventListener('click', function () {
      el.hidden = true;
      el.replaceChildren();
    });
  }

  function bindHome() {
    collapser('fun-fact-toggle', 'fun-fact-body', 'Read more', 'Close');
    collapser('daily-tldr-toggle', 'daily-tldr-body', ico('plus'), ico('minus'));
    collapser('weekly-tldr-toggle-home', 'weekly-tldr-body-home', ico('plus'), ico('minus'));
    $('btn-open-feed').addEventListener('click', function () { setTab('feed'); });
    if ($('home-intro-feed')) $('home-intro-feed').addEventListener('click', function () { setTab('feed'); });
    if ($('btn-see-week')) $('btn-see-week').addEventListener('click', function () { setTab('weekly'); });
  }

  function bindSaved() {
    $('btn-copy-citations').addEventListener('click', function () {
      copyText(citationList(), $('btn-copy-citations'), 'Copied');
    });
    /* Another tab saved or unsaved something. */
    window.addEventListener('storage', function (e) {
      if (e.key === SAVED_KEY) { state.saved = loadSaved(); renderSavedLists(); }
    });
  }


  function collapser(btnId, bodyId, closedLabel, openLabel) {
    var btn = $(btnId), body = $(bodyId);
    if (!btn || !body) return;
    btn.addEventListener('click', function () {
      var open = !!body.hidden;
      fold(body, !open);
      setHTML(btn, open ? openLabel : closedLabel);  /* labels are trusted markup */
      btn.setAttribute('aria-expanded', String(open));
    });
    body.addEventListener('beforematch', function () {
      setHTML(btn, openLabel);
      btn.setAttribute('aria-expanded', 'true');
    });
  }

  function bindFeed() {
    $('search-input').addEventListener('input', function (e) {
      state.query = e.target.value;
      resetFeed();
      /* On desktop the search sits in the header on every view — typing
         there means the reader wants the feed. */
      if (state.tab !== 'feed') setTab('feed');
    });
    document.querySelectorAll('.chip[data-sort]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        state.sort = chip.getAttribute('data-sort');
        document.querySelectorAll('.chip[data-sort]').forEach(function (c) {
          c.classList.toggle('is-on', c === chip);
        });
        resetFeed();
      });
    });
    $('topic-filter').addEventListener('change', function (e) {
      state.topic = e.target.value;
      e.target.classList.toggle('is-on', !!state.topic);
      resetFeed();
    });
    /* High-rel / Saved filters; not persisted. */
    document.querySelectorAll('.chip[data-filter]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        var key = chip.getAttribute('data-filter') === 'high' ? 'highRelOnly' : 'savedOnly';
        state[key] = !state[key];
        chip.classList.toggle('is-on', state[key]);
        chip.setAttribute('aria-pressed', String(state[key]));
        resetFeed();
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'k' || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      if (state.tab !== 'feed' && !isWide()) setTab('feed');
      $('search-input').focus();
      $('search-input').select();
    });
  }

  /* ── data helpers ───────────────────────────────────── */

  function allPapers() {
    if (!state.data) return [];
    var out = [];
    (state.data.dailyUpdates || []).forEach(function (d) { out = out.concat(d.papers || []); });
    return out;
  }
  function paperById(id) {
    return allPapers().filter(function (p) { return p.id === id; })[0] || null;
  }

  /* ── archive (review BC4) ───────────────────────────── */

  /* data/papers.json holds the recent days; older days are in a second
     file named by data.archive.url, loaded only when something needs them:
     search or a filter, scrolling past the recent papers, or a link, saved
     paper or CPD entry that points at an older paper. data.archive also
     carries the archive's paper and scan counts and its per-topic counts,
     so totals are right before it loads. A papers.json without "archive"
     (the old single-file build) works exactly as before. */
  var archivePromise = null;
  function archiveInfo() { return state.data && state.data.archive; }
  function archivePending() { var a = archiveInfo(); return !!(a && a.url && !state.archiveLoaded); }
  function ensureArchive() {
    if (!archivePending()) return Promise.resolve(false);
    if (archivePromise) return archivePromise;
    var data = state.data, a = data.archive;
    /* The version changes with each build, so a day's copy can be cached. */
    var url = a.url + (a.url.indexOf('?') < 0 ? '?' : '&') + 'v=' + encodeURIComponent(a.version || data.lastUpdated || '');
    archivePromise = fetch(url).then(function (r) {
      if (!r.ok) throw new Error('archive ' + r.status);
      return r.json();
    }).then(function (arc) {
      if (state.data !== data) return false;  /* refreshed meanwhile */
      var have = {};
      data.dailyUpdates = data.dailyUpdates || [];
      data.dailyUpdates.forEach(function (d) { have[d.date] = true; });
      (arc.dailyUpdates || []).forEach(function (d) { if (!have[d.date]) data.dailyUpdates.push(d); });
      data.dailyUpdates.sort(function (x, y) { return x.date < y.date ? 1 : x.date > y.date ? -1 : 0; });
      state.archiveLoaded = true;
      return true;
    }).catch(function (err) {
      console.warn('Older papers not loaded:', err && err.message);
      archivePromise = null;
      return false;
    });
    return archivePromise;
  }
  /* Load the archive, then redraw what depends on it, keeping the feed's
     scroll depth. */
  function withArchive() {
    if (!archivePending()) return;
    ensureArchive().then(function (ok) { if (ok) renderAfterArchive(); });
  }
  function renderAfterArchive() {
    renderKicker(); renderTopicFilter(); renderFeed(); renderSaved(); renderSidebar();
  }
  function totalPapers() {
    return allPapers().length + (archivePending() ? archiveInfo().papers || 0 : 0);
  }
  function totalScans() {
    return (state.data.dailyUpdates || []).length + (archivePending() ? archiveInfo().days || 0 : 0);
  }

  /* ── new since last visit (review BC8) ──────────────── */

  /* pp:seen holds the newest scan date this device has shown. Papers from
     later scans are marked New for the whole of the next visit; the
     first visit marks nothing. */
  var SEEN_KEY = 'pp:seen';
  function markSeen() {
    var days = state.data.dailyUpdates || [];
    if (!days.length) return;
    var prev = '';
    try { prev = localStorage.getItem(SEEN_KEY) || ''; } catch (e) {}
    if (state.seenBefore === undefined) state.seenBefore = prev;
    if (!prev || days[0].date > prev) {
      try { localStorage.setItem(SEEN_KEY, days[0].date); } catch (e) {}
    }
  }
  function isNew(p) {
    return !!(state.seenBefore && p.date && p.date > state.seenBefore);
  }
  function newCount() {
    if (!state.seenBefore || !state.data) return 0;
    return (state.data.dailyUpdates || []).reduce(function (n, d) {
      return d.date > state.seenBefore ? n + (d.papers || []).length : n;
    }, 0);
  }

  /* ── offline (review BC8) ───────────────────────────── */

  /* /sw.js keeps the last copy of the app and its data on the device, so
     the dashboard opens without signal. Network first, so online readers
     always get the latest. */
  function registerOffline() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register(window.ppScriptURL('/sw.js')).catch(function (err) { console.warn('Offline copy unavailable:', err && err.message); });
    }
    window.addEventListener('online', renderOffline);
    window.addEventListener('offline', renderOffline);
  }
  function renderOffline() {
    var el = $('offline-note');
    if (!el) return;
    var off = navigator.onLine === false;
    el.hidden = !off;
    if (off) {
      el.textContent = 'You\u2019re offline. Showing the papers saved on this device' +
        (state.data && state.data.lastUpdatedSydney ? ', last updated ' + state.data.lastUpdatedSydney : '') + '.';
    }
  }
  function matches(p, term) {
    return [p.title, p.journal, p.summary, p.relevance, p.topic, p.studyType,
            p.shortTitle, p.design, p.finding, p.caveat, p.bottomLine]
      .map(function (v) { return v || ''; }).join(' ')
      .toLowerCase().indexOf(term) !== -1;
  }
  function externalHref(p) {
    if (p.pmid) return 'https://pubmed.ncbi.nlm.nih.gov/' + encodeURIComponent(p.pmid) + '/';
    if (p.doi) return 'https://doi.org/' + encodeURIComponent(p.doi);
    return '#';
  }

  /* Relevance is collapsed to High / Med / Low from the leading emoji, or
     failing that the leading word. Never search the whole text: reasons
     like "🟡 Medium — … low-acuity patients" mention other levels. */
  function relLevel(text) {
    if (!text) return '';
    var s = String(text);
    if (s.indexOf('🟢') !== -1) return 'High';
    if (s.indexOf('🟡') !== -1) return 'Med';
    if (s.indexOf('🔴') !== -1) return 'Low';
    var first = s.trim().split(/[^A-Za-z]+/)[0].toLowerCase();
    if (first === 'high') return 'High';
    if (first === 'low' || first === 'indirect') return 'Low';
    return 'Med';
  }
  function relRank(text) {
    var l = relLevel(text);
    return l === 'High' ? 3 : (l === 'Med' ? 2 : 1);
  }

  function bulletLines(summary) {
    return String(summary).split('\n')
      .map(function (l) { return l.replace(/^[•\-]\s*/, '').trim(); })
      .filter(Boolean);
  }

  /* ── formatting ─────────────────────────────────────── */

  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  /* Scan dates are Canberra (Sydney time) dates, so "today" is too,
     wherever the reader is. */
  function sydneyNow(opts) {
    return new Intl.DateTimeFormat('en-CA', Object.assign({ timeZone: 'Australia/Sydney' }, opts))
      .format(new Date());
  }
  function sydneyToday() { return sydneyNow({ year: 'numeric', month: '2-digit', day: '2-digit' }); }
  function sydneyHour() { return +sydneyNow({ hour: 'numeric', hourCycle: 'h23' }); }
  function isToday(date) { return !!date && date === sydneyToday(); }
  function isYesterday(date) {
    var d = new Date(sydneyToday() + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - 1);
    return date === d.toISOString().slice(0, 10);
  }

  function dayLabel(date) {
    var d = new Date(date + 'T00:00:00');
    var same = isToday(date);
    var label = DAYS[d.getDay()].slice(0, 3) + ' ' + d.getDate() + ' ' +
      d.toLocaleDateString('en-GB', { month: 'short' });
    return same ? 'Today · ' + label : label;
  }
  function longDate(d) {
    return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  /* "2026-09-29" → "29 Sept 2026"; "2026-10" → "Oct 2026"; else ''. */
  function pubLabel(s) {
    if (!s) return '';
    var m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(s);
    if (!m) return '';
    var d = new Date(+m[1], +m[2] - 1, +(m[3] || 1));
    return d.toLocaleDateString('en-GB', m[3] ? { day: 'numeric', month: 'short', year: 'numeric' }
                                              : { month: 'short', year: 'numeric' });
  }

  function shortDate(d) {
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function esc(str) {
    var div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    /* innerHTML escapes & < > but not quotes, and esc() also fills attributes. */
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
})();
