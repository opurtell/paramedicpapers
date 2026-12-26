/* ============================================================
   CPD tracker for every site (one front end, phase 4, Dec 2026).
   Sign-in, the "More" menu, the CPD tab, manual PD entries, learning
   goals, exports, the Account page, "Log PD" on paper cards
   (phase 2), the PD quiz (phase 3), Log PD on other podcasts'
   episodes (phase 5; js/podcasts.js browses) and saved papers that
   follow the account (phase 6).
   Paramedic Papers (no site-config, or slug "paramedic"; MAIN below)
   talks to api.paramedicpapers.com (repo: cpd/, plan: cpd/plan/).
   The Journal Club sites (physio., nursing.journalclub.au) talk to the
   journalclub-cpd Worker, same-origin at /api/* and /auth/*: the
   board's rules (hours, registration year, activity types, nursing
   registrations) come from its /api/config, the wording from
   /data/site.json. They have no PD quiz, saved-paper sync, PD strip
   or launch card, and log podcasts from their own data/podcasts/.
   Uses only window.PP from app.js.
   ============================================================ */

(function () {
  'use strict';

  var PP = window.PP;
  if (!PP) return;

  /* Which site: Paramedic Papers is the main site; the rest are Journal
     Club sites with a board-specific Worker. */
  var SITECFG = PP.site || {};
  var MAIN = !SITECFG.slug || SITECFG.slug === 'paramedic';
  /* Wording that differs: the main site's text first, then the other sites'. */
  function w(main, other) { return MAIN ? main : other; }

  var LOCAL = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  /* Journal Club: same-origin (the Worker has routes on each site). */
  var API = LOCAL ? 'http://localhost:8787' : MAIN ? 'https://api.paramedicpapers.com' : '';
  /* sessionStorage keys are per origin, so each site keeps its own. */
  var KP = MAIN ? 'pp:' : 'jc:';
  var DRAFT_KEY = KP + 'cpd-draft';
  var PAPER_DRAFT_KEY = KP + 'cpd-paper:';   /* + paper id */
  var RESUME_KEY = KP + 'cpd-resume';        /* paper id to reopen after sign-in */
  var PROMO_KEY = 'pp:cpd-promo-closed';   /* the home launch card was dismissed */
  var EPISODE_DRAFT_KEY = KP + 'cpd-episode:';  /* + episode id (phase 5) */
  var EP_RESUME_KEY = KP + 'cpd-resume-ep';     /* { p: podcast id, e: episode id } to reopen after sign-in */
  var SAVED_BASE_KEY = 'pp:saved-base';       /* { user, ids }: the saved list this device last agreed with the account */
  var SAVED_SYNC_DELAY = 1000;                /* ms; a burst of Save taps goes as one request */
  var SAVED_STALE = 5 * 60 * 1000;            /* re-sync when the tab comes back after this long */

  /* Copied from cpd/src/cpd.js — keep the two in step. Journal Club sites
     replace these with their board's list from /api/config. */
  var ACTIVITY_TYPES = {
    reading: { label: 'Reading a paper', interactive: false },
    quiz: { label: 'PD quiz', interactive: false },
    journal_club: { label: 'Journal club', interactive: true },
    simulation: { label: 'Simulation / scenario', interactive: true },
    case_review: { label: 'Case review / M&M', interactive: true },
    conference: { label: 'Conference / in-service', interactive: true },
    mentoring: { label: 'Mentoring / supervision', interactive: true },
    online_course: { label: 'Online course', interactive: false },
    media: { label: 'Podcast / video', interactive: false },
    other: { label: 'Other', interactive: false }
  };
  var MANUAL_TYPES = ['journal_club', 'simulation', 'case_review', 'conference', 'mentoring', 'online_course', 'media', 'other'];
  var PROVIDER_NAMES = { google: 'Google', microsoft: 'Microsoft' };
  /* Sign-in options hidden on the site even if the Worker still offers them.
     Microsoft is paused (Nov 2026) while the Azure app is sorted out. To bring
     it back, empty this list (and set PROVIDERS on the Worker to include it). */
  var HIDDEN_PROVIDERS = ['microsoft'];
  function visibleProviders(list) {
    return list.filter(function (p) { return HIDDEN_PROVIDERS.indexOf(p) === -1; });
  }
  var MONTHS = ['Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'];
  var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* The board (from /api/config) and the site (from /data/site.json). Until
     the config answers, a 1 Dec year and 20 h are assumed. */
  var BOARD = MAIN
    ? { board: 'paramedicine', name: 'Paramedicine Board', year_start_month: 12, target_hours: 30, target_interactive_hours: 8, registrations: null, endorsements: null }
    : { board: '', name: 'the Board', year_start_month: 12, target_hours: 20, target_interactive_hours: 0, registrations: null, endorsements: null };
  var SITE = { name: SITECFG.name || document.body.getAttribute('data-site-name') || 'Journal Club', cpd: SITECFG.cpd || {} };

  function applyConfig(c) {
    if (MAIN || !c || !c.activity_types) return;
    BOARD = c;
    ACTIVITY_TYPES = c.activity_types;
    MANUAL_TYPES = Object.keys(ACTIVITY_TYPES).filter(function (k) { return k !== 'reading' && k !== 'quiz'; });
    var first = (c.year_start_month || 12) - 1;
    MONTHS = MONTH_NAMES.slice(first).concat(MONTH_NAMES.slice(0, first));
    st.year = cpdYear(todayISO());
  }

  /* "20 h" for the board, as used in sentences. */
  function boardHours() {
    if (userRegs().length > 1) return 'CPD hours';   /* nurse + midwife: hours per registration */
    return (st.user ? st.user.target_hours : BOARD.target_hours) + ' hours';
  }
  function hasInteractive() { return !!(st.user ? st.user.target_interactive_hours : BOARD.target_interactive_hours); }
  function regLabel(k) { return BOARD.registrations && BOARD.registrations[k] ? BOARD.registrations[k].label : k; }
  /* Nursing with two registrations: entries say which they count toward. */
  function userRegs() { return st.user && st.user.registration_targets ? Object.keys(st.user.registration_targets) : []; }
  /* Bar colours, validated with the dataviz palette checker (both pass on
     the light surface; the lighter one is below 3:1, so the chart has a
     legend, tooltips and a table view). */
  var C_INTERACTIVE = 'var(--accent)';
  var C_OTHER = 'var(--chart-2)';

  var st = {
    checked: false,      /* /api/me has answered (or failed) */
    apiDown: false,
    user: null,
    providers: visibleProviders(['google', 'microsoft']),
    loginError: '',
    year: cpdYear(todayISO()),
    summary: null,       /* for st.year */
    entries: null,
    goals: null,
    loading: false,
    filter: 'all',       /* all | interactive | reflect */
    showTable: false,
    deleting: false,
    logged: null,        /* { paper_id: [{ id, minutes, activity_type }] } for the card badges */
    loggedEps: null,     /* { episode_id: { id, minutes, podcast_id, cpd_year } } for the episode rows */
    savedSync: '',       /* '' (not yet) | 'ok' | 'failed' */
    sheet: null          /* { type: 'menu' | 'entry' | 'goal' | 'paper' | 'episode' | 'add' | 'signin', … } */
  };

  var $ = function (id) { return document.getElementById(id); };
  var esc = PP.esc, ico = PP.ico, setHTML = window.ppSetHTML;

  /* Icons the cards and sheets use that the site's sprite may not have
     (check, log, podcast; copied from the main site's sprite). Built with
     createElementNS, since the CSP's Trusted Types rule bars innerHTML. */
  var EXTRA_ICONS = [{"id": "hi-podcast", "viewBox": "0 0 24 24", "kids": [["path", {"d": "M4.51555 17C3.55827 15.5699 3 13.8501 3 12C3 7.02944 7.02944 3 12 3C16.9706 3 21 7.02944 21 12C21 13.8501 20.4417 15.5699 19.4845 17", "stroke": "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round"}], ["path", {"d": "M9 11C9 9.34315 10.3431 8 12 8C13.6569 8 15 9.34315 15 11V13C15 14.6569 13.6569 16 12 16C10.3431 16 9 14.6569 9 13V11Z", "stroke": "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round"}], ["path", {"d": "M12 16L12 20", "stroke": "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round"}], ["path", {"d": "M10 21L12 19L14 21H10Z", "stroke": "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round"}]]}, {"id": "hi-log", "viewBox": "0 0 24 24", "kids": [["path", {"d": "M8 4.5H7C5.11438 4.5 4.17157 4.5 3.58579 5.08579C3 5.67157 3 6.61438 3 8.5V17.5C3 19.3856 3 20.3284 3.58579 20.9142C4.17157 21.5 5.11438 21.5 7 21.5H17C18.8856 21.5 19.8284 21.5 20.4142 20.9142C21 20.3284 21 19.3856 21 17.5V8.5C21 6.61438 21 5.67157 20.4142 5.08579C19.8284 4.5 18.8856 4.5 17 4.5H16", "stroke": "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round"}], ["path", {"d": "M8 4C8 3.17157 8.67157 2.5 9.5 2.5H14.5C15.3284 2.5 16 3.17157 16 4C16 4.82843 15.3284 5.5 14.5 5.5H9.5C8.67157 5.5 8 4.82843 8 4Z", "stroke": "currentColor", "stroke-linejoin": "round"}], ["path", {"d": "M8.5 13.5L11 16L15.5 11", "stroke": "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round"}]]}, {"id": "hi-check", "viewBox": "0 0 24 24", "kids": [["path", {"d": "M5 14L8.5 17.5L19 6.5", "stroke": "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round"}]]}];
  function addIcons() {
    var first = document.querySelector('svg symbol');
    if (!first) return;
    var NS = 'http://www.w3.org/2000/svg';
    EXTRA_ICONS.forEach(function (ic) {
      if (document.getElementById(ic.id)) return;
      var sym = document.createElementNS(NS, 'symbol');
      sym.setAttribute('id', ic.id);
      sym.setAttribute('viewBox', ic.viewBox);
      ic.kids.forEach(function (k) {
        var el = document.createElementNS(NS, k[0]);
        Object.keys(k[1]).forEach(function (a) { el.setAttribute(a, k[1][a]); });
        sym.appendChild(el);
      });
      first.parentNode.appendChild(sym);
    });
  }

  /* ── boot ───────────────────────────────────────────── */

  readLoginError();
  if (MAIN) PP.hooks.openMenu = openMenu;
  /* Elsewhere app.js draws the More menu, with these rows. */
  else PP.hooks.menuItems = function () {
    return [
      { tab: 'cpd', icon: 'cpd', title: 'CPD', sub: cpdLine() },
      { tab: 'account', icon: 'user', title: 'Account', sub: st.user ? (st.user.name || st.user.email || 'Signed in') : 'Sign in to log your CPD' }
    ];
  };
  PP.hooks.kicker = kicker;
  PP.hooks.onShow = function (tab) {
    if (MAIN && tab !== 'quiz') pauseClock();
    if (MAIN && tab === 'quiz') showQuiz();
    if (MAIN && tab === 'weekly') renderQuizCard();
    if (tab === 'cpd' || tab === 'account') render();
    if (tab === 'cpd' && st.user && !st.entries && !st.loading) loadYear();
  };
  PP.hooks.onRender.push(renderChrome);
  PP.hooks.onRender.push(resumePaper);
  PP.hooks.paperAct = paperActHTML;
  PP.hooks.logPaper = logPaper;
  PP.hooks.logEpisode = logEpisode;
  PP.hooks.episodeAct = episodeActHTML;
  PP.hooks.podcastLogged = podcastLogged;
  PP.hooks.podcastStats = podcastStats;
  PP.hooks.openAdd = openAdd;
  PP.hooks.installChanged = function () { if (st.sheet && st.sheet.type === 'menu') renderMenu(); };
  if (MAIN) {
    PP.hooks.savedChanged = savedChanged;
    PP.hooks.savedStatus = savedStatus;
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (!MAIN) addIcons();
    /* Esc, the back gesture and a tap outside (closedby="any") close the
       native dialog without going through closeSheet: treat that as a
       soft close, so an unsaved entry keeps its draft. */
    $('sheet').addEventListener('close', function () {
      /* Skip if closeSheet ran, or a new sheet opened before this fired. */
      if (st.sheet && !this.open) { st.sheet = null; emptySheetSoon(); }
    });
    boot();
    if (MAIN) loadQuizIndex();
  });
  var hiddenAt = 0;
  if (MAIN) document.addEventListener('visibilitychange', function () {
    if (document.hidden) { pauseClock(); hiddenAt = Date.now(); return; }
    resumeClock();
    if (hiddenAt && Date.now() - hiddenAt > SAVED_STALE) syncSaved();
    hiddenAt = 0;
  });

  function boot() {
    /* Never blocks the rest of the site: papers.json loads in parallel. */
    if (MAIN) {
      api('/api/config').then(function (c) { if (c && c.providers) st.providers = visibleProviders(c.providers); }).catch(function () {});
      bootMe(api('/api/me'));
      return;
    }
    /* Journal Club: the board's rules come first so years and labels are right. */
    fetch('/data/site.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (j) { if (j && j.name) SITE = j; SITE.cpd = SITE.cpd || {}; }).catch(function () {});
    bootMe(api('/api/config').then(function (c) {
      if (c && c.providers) st.providers = visibleProviders(c.providers);
      applyConfig(c);
    }).catch(function () {}).then(function () {
      pods.loadIndex().catch(function () { pods.index = []; });
      return api('/api/me');
    }));
  }

  function bootMe(req) {
    req.then(function (me) {
      st.user = me;
      st.checked = true;
      st.apiDown = false;
      render();
      resumePaper();
      resumeEpisode();
      loadLogged();
      loadLoggedEps();
      if (MAIN) { loadAttempts(); syncSaved(); }
      return loadYear();
    }).catch(function (err) {
      st.checked = true;
      if (!err || err.status !== 401) st.apiDown = true;
      render();
    });
  }

  /* "#account?login=failed&reason=AADSTS65001" from the API's callback. */
  function readLoginError() {
    var m = /^#account\?(.*)$/.exec(location.hash || '');
    if (!m) return;
    var q = new URLSearchParams(m[1]);
    if (q.get('login') === 'failed') st.loginError = q.get('reason') || 'unknown';
    try { history.replaceState(null, '', location.pathname + location.search + '#account'); } catch (e) {}
  }

  /* ── API client ─────────────────────────────────────── */

  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', credentials: 'include', headers: {} };
    if (init.method !== 'GET') {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body || {});
    }
    return fetch(API + path, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.ok) { trackAction(path, init.method, opts.body); return data; }
        var err = new Error(data.error || ('HTTP ' + r.status));
        err.status = r.status;
        err.field = data.field;
        err.data = data;
        if (r.status === 401) { st.user = null; st.entries = st.summary = st.goals = null; qz.attempts = null; dropLogged(); st.loggedEps = null; }
        throw err;
      });
    }, function (e) {
      st.apiDown = true;
      var err = new Error(w('The CPD tracker is unavailable right now.', 'The CPD log is unavailable right now.'));
      err.status = 0;
      throw err;
    });
  }

  /* Counts finished actions for the owner's usage stats (js/track.js).
     Only the kind of action is sent, never what was written. */
  function trackAction(path, method, body) {
    if (!window.ppTrack || method === 'GET') return;
    if (path === '/api/entries' && method === 'POST') window.ppTrack('cpd_logged', (body && body.kind) || '');
    else if (/^\/api\/quiz\/[^/]+\/attempt$/.test(path)) window.ppTrack('quiz_completed', decodeURIComponent(path.split('/')[3]));
    else if (path === '/api/saved' && body && body.add && body.add.length) window.ppTrack('paper_saved', '');
    else if (path === '/api/goals' && method === 'POST') window.ppTrack('goal_set', '');
  }

  function loadYear() {
    if (!st.user) return Promise.resolve();
    st.loading = true;
    var y = st.year;
    return Promise.all([
      api('/api/summary?year=' + y),
      api('/api/entries?year=' + y),
      api('/api/goals?year=' + y)
    ]).then(function (r) {
      if (y !== st.year) return;
      st.apiDown = false;
      st.summary = r[0]; st.entries = r[1].entries; st.goals = r[2].goals;
    }).catch(function (err) {
      if (err.status !== 401) st.apiDown = true;
    }).then(function () {
      st.loading = false;
      render();
    });
  }

  function refreshSummary() {
    return api('/api/summary?year=' + st.year).then(function (s) { st.summary = s; });
  }

  /* ── saved papers that follow the account (phase 6) ── */

  /* localStorage (pp:saved, owned by app.js) stays what the page reads;
     signed out, nothing here runs. Signed in, each sync is a three-way
     merge: what changed on this device since the last sync (local vs
     pp:saved-base) goes to the account, then the account's list comes back
     as the new local list and base. With no base (first sign-in here,
     cleared storage, another account) the local list is added, never
     replaced. A failed sync leaves the base alone, so the next one sends
     the same changes. Plan: cpd/plan/phase-6-saved-sync.md. */

  var savedTimer = null, savedBusy = false, savedAgain = false;

  function savedChanged() {
    if (!MAIN || !st.user) return;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(syncSaved, SAVED_SYNC_DELAY);
  }

  function readSavedBase() {
    try {
      var b = JSON.parse(localStorage.getItem(SAVED_BASE_KEY));
      return b && st.user && b.user === st.user.id && Array.isArray(b.ids) ? b.ids : null;
    } catch (e) { return null; }
  }
  function writeSavedBase(ids) {
    try { localStorage.setItem(SAVED_BASE_KEY, JSON.stringify({ user: st.user.id, ids: ids })); } catch (e) {}
  }
  function dropSavedBase() {
    clearTimeout(savedTimer);
    st.savedSync = '';
    try { localStorage.removeItem(SAVED_BASE_KEY); } catch (e) {}
  }
  function minus(a, b) {
    var drop = {};
    b.forEach(function (x) { drop[x] = 1; });
    return a.filter(function (x) { return !drop[x]; });
  }

  function syncSaved() {
    if (!MAIN || !st.user || !PP.savedIds) return;
    if (savedBusy) { savedAgain = true; return; }
    clearTimeout(savedTimer);
    savedBusy = true;
    var user = st.user.id;
    var local = PP.savedIds(), base = readSavedBase();
    var add = base ? minus(local, base) : local;
    var remove = base ? minus(base, local) : [];
    var req = add.length || remove.length
      ? api('/api/saved', { method: 'POST', body: { add: add, remove: remove } })
      : api('/api/saved');
    req.then(function (r) {
      if (!st.user || st.user.id !== user) return;
      /* Taps while the request was out are kept on top of the account's
         list and go up with the next sync. */
      var now = PP.savedIds();
      var during = minus(now, local), undone = minus(local, now);
      var merged = minus(r.saved, undone).concat(minus(during, r.saved));
      writeSavedBase(r.saved);
      PP.setSaved(merged);
      st.savedSync = 'ok';
      if (during.length || undone.length) savedAgain = true;
      if (!base && add.length) {
        toast(add.length === 1 ? 'Your saved paper is now in your account.' : 'Your ' + add.length + ' saved papers are now in your account.');
      }
    }, function () {
      if (st.user) st.savedSync = 'failed';
    }).then(function () {
      savedBusy = false;
      if (PP.renderSavedStatus) PP.renderSavedStatus();
      if (savedAgain) { savedAgain = false; savedChanged(); }
    });
  }

  /* The line at the top of the Saved tab. */
  function savedStatus(el) {
    var html = '';
    if (st.user) {
      html = st.savedSync === 'ok' ? ico('check') + 'Synced to your account.'
        : st.savedSync === 'failed' ? 'Saved on this device. Not synced yet.'
        : 'Syncing…';
    } else if (st.checked) {
      html = 'Saved on this device.' + (st.apiDown ? ''
        : ' <button class="link-inline" type="button" data-saved-signin>Sign in</button> to keep them on all your devices.');
    }
    setHTML(el, html);
    el.hidden = !html;
    var b = el.querySelector('[data-saved-signin]');
    if (b) b.addEventListener('click', openSavedSignIn);
  }

  function openSavedSignIn() {
    openSheet({ type: 'signin' }, '');
    var el = $('sheet');
    setHTML(el, '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head"><h2 id="sheet-title" class="sr-only">Sign in</h2><span></span>' +
        '<button class="icon-btn" data-close type="button" aria-label="Close">' + ico('plus', 'rot45') + '</button></div>' +
      signInHTML('Keep your saved papers on every device', '#saved'));
    el.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeSheet(true); }); });
  }

  /* A manual popover, so it shows above an open sheet and stays put when
     the reader taps elsewhere. Screen readers get it from PP.announce.
     Browsers without popover fall back to the fixed-position class. */
  var toastTimer = null;
  function toast(text) {
    var el = $('pp-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pp-toast';
      el.className = 'toast';
      el.setAttribute('popover', 'manual');
      document.body.appendChild(el);
    }
    var pop = typeof el.showPopover === 'function';
    el.textContent = text;
    if (pop && el.matches(':popover-open')) el.hidePopover();  /* re-raise above a sheet opened since */
    el.classList.add('is-on');
    if (pop) el.showPopover();
    PP.announce(text);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('is-on');
      if (pop && el.matches(':popover-open')) el.hidePopover();
    }, 4000);
  }

  /* ── dates and numbers ──────────────────────────────── */

  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function addDays(iso, n) {
    var d = new Date(iso + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  /* The registration year (1 Dec – 30 Nov for physios, 1 Jun – 31 May for
     nurses), stored as its ending year. Same rule as cpd/src/cpd.js. */
  function cpdYear(iso) {
    var y = +iso.slice(0, 4), m = +iso.slice(5, 7), start = BOARD.year_start_month || 12;
    return start > 1 && m >= start ? y + 1 : y;
  }
  /* { start, end } ISO dates of registration year y. */
  function yearRange(y) {
    var mm = pad(BOARD.year_start_month || 12);
    if (mm === '01') return { start: y + '-01-01', end: y + '-12-31' };
    return { start: (y - 1) + '-' + mm + '-01', end: addDays(y + '-' + mm + '-01', -1) };
  }
  function shortDate(iso) {
    var d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function yearLabel(y) { return (y - 1) + '–' + pad(y % 100); }
  function niceDate(iso, withYear) {
    var d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('en-AU', withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function hrs(min) {
    var h = Math.round(min / 6) / 10;
    return (h % 1 === 0 ? h.toFixed(0) : h.toFixed(1)) + ' h';
  }
  function dur(min) {
    var h = Math.floor(min / 60), m = min % 60;
    return (h ? h + ' h' : '') + (h && m ? ' ' : '') + (m || !h ? m + ' min' : '');
  }
  function daysLeft(y) {
    var end = new Date(yearRange(y).end + 'T23:59:59');
    return Math.max(0, Math.ceil((end - new Date()) / 86400000));
  }

  /* ── chrome: menu subtitles, sidebar chip, kicker ───── */

  function cpdLine() {
    if (!MAIN) return cpdLineBoard();
    if (!st.user) return 'Track your PD hours';
    var s = st.summary;
    if (!s || st.year !== cpdYear(todayISO())) return 'Your PD hours';
    return hrs(s.minutes).replace(' h', '') + ' of ' + st.user.target_hours + ' h · ' +
      hrs(s.interactive_minutes).replace(' h', '') + ' of ' + st.user.target_interactive_hours + ' h interactive';
  }

  function cpdLineBoard() {
    if (!st.user) return 'Track your CPD hours';
    var s = st.summary;
    if (!s || st.year !== cpdYear(todayISO())) return 'Your CPD hours';
    return hrs(s.minutes).replace(' h', '') + ' of ' + st.user.target_hours + ' h this year' +
      (hasInteractive() ? ' · ' + hrs(s.interactive_minutes).replace(' h', '') + ' of ' + st.user.target_interactive_hours + ' h interactive' : '');
  }

  function kicker(tab) {
    if (tab === 'quiz') {
      var q = qz.id && qz.quizzes[qz.id];
      return q ? q.span : qz.id === 'all' ? 'Past quizzes' : 'Every 4 days';
    }
    if (tab === 'account') return st.user ? 'Signed in with ' + (PROVIDER_NAMES[st.user.provider] || st.user.provider) : 'Not signed in';
    return 'Registration year ' + yearLabel(st.year);
  }

  function renderChrome() {
    var chipName = $('account-chip-name');
    if (chipName) {
      chipName.textContent = st.user ? (st.user.name || st.user.email || 'Account') : 'Sign in';
      $('account-chip-sub').textContent = st.user ? (st.user.email || '') : 'Track your CPD';
      setHTML($('account-chip-avatar'), st.user ? esc(initial(st.user)) : ico('user'));
    }
    var pill = $('nav-cpd-hours');
    if (pill) {
      var show = !!(st.user && st.summary && st.year === cpdYear(todayISO()));
      pill.hidden = !show;
      if (show) pill.textContent = hrs(st.summary.minutes);
    }
    renderPdCpdStrip();
    if (st.sheet && st.sheet.type === 'menu') renderMenu();
  }

  /* The PD tab's CPD line: this year's hours when signed in, an invite
     when signed out, nothing while unsure or when the API is down. */
  function renderPdCpdStrip() {
    var el = $('pd-cpd-strip');
    if (!el) return;
    var s = st.summary, u = st.user;
    var html = '';
    if (u && s && st.year === cpdYear(todayISO())) {
      var pct = Math.min(100, Math.round(s.minutes / Math.max(1, u.target_hours * 60) * 100));
      html = '<span class="pd-cpd-text"><b>' + esc(hrs(s.minutes)) + ' of ' + esc(u.target_hours) + ' h logged this year</b>' +
        '<span class="pd-cpd-sub">' + esc(hrs(s.interactive_minutes)) + ' of ' + esc(u.target_interactive_hours) + ' h interactive · ' +
          daysLeft(st.year) + ' days left</span>' +
        '<span class="pd-cpd-bar" aria-hidden="true"><span style="width:' + pct + '%"></span></span></span>';
    } else if (st.checked && !u && !st.apiDown) {
      html = '<span class="pd-cpd-text"><b>Track your CPD</b>' +
        '<span class="pd-cpd-sub">Log papers, quizzes and podcasts toward your 30 hours. Free.</span></span>';
    }
    el.hidden = !html;
    setHTML(el, html ? ico('cpd') + html + ico('chev-right', 'entry-chev') : '');
  }

  function initial(u) {
    return ((u.name || u.email || '?').trim().charAt(0) || '?').toUpperCase();
  }

  function render() {
    renderChrome();
    var tab = PP.state.tab;
    if (tab === 'cpd') renderCpd();
    if (tab === 'account') renderAccount();
    if (tab === 'quiz') renderQuiz();
    if (MAIN) { renderQuizCard(); renderPromo(); }
    PP.renderKicker();
    if (PP.renderSavedStatus) PP.renderSavedStatus();
  }

  /* Home: a one-line launch card for signed-out visitors, until dismissed.
     Waits for /api/me so signed-in users never see it flash. */
  function renderPromo() {
    var el = $('cpd-promo');
    if (!el) return;
    var closed = false;
    try { closed = localStorage.getItem(PROMO_KEY) === '1'; } catch (e) {}
    var show = st.checked && !st.user && !st.apiDown && !closed;
    el.hidden = !show;
    if (!show) { el.replaceChildren(); return; }
    if (el.firstChild) return;
    setHTML(el, '<a class="cpd-promo-link" href="#cpd"><span class="cpd-promo-new">New</span>' +
        '<span>Track your CPD hours, log papers, and take the PD quiz</span>' + ico('arrow') + '</a>' +
      '<button class="cpd-promo-close" type="button" aria-label="Dismiss">' + ico('x') + '</button>');
    el.querySelector('.cpd-promo-close').addEventListener('click', function () {
      try { localStorage.setItem(PROMO_KEY, '1'); } catch (e) {}
      el.hidden = true;
      el.replaceChildren();
    });
  }

  /* ── sheets (menu, entry form, goal form) ───────────── */

  /* One native <dialog> (index.html #sheet) holds every sheet. showModal()
     makes the page behind inert, keeps Tab inside and gives Esc/back; the
     browser puts focus back where it was on close. A sheet opened while
     another is showing just swaps the content. */
  function openSheet(sheet, html) {
    st.sheet = sheet;
    var el = $('sheet');
    el.className = 'sheet sheet-' + sheet.type;
    setHTML(el, html);
    if (!el.open) el.showModal();
    el.scrollTop = 0;
    focusFirst(el);
    /* Most callers fill the sheet right after this returns: once they have,
       move focus off the dialog box itself onto its first control. */
    Promise.resolve().then(function () { if (document.activeElement === el) focusFirst(el); });
  }

  function focusFirst(el) {
    var first = el.querySelector('[autofocus]') || el.querySelector('button, input, textarea, select, a');
    if (first) first.focus({ preventScroll: true });
  }

  /* soft = tap outside / Esc / back: an entry form keeps its draft. */
  function closeSheet(soft) {
    if (!st.sheet) return;
    if (!soft && st.sheet.type === 'entry') clearDraft();
    if (!soft && st.sheet.type === 'paper') clearPaperDraft(st.sheet.paperId);
    if (!soft && st.sheet.type === 'episode') clearEpisodeDraft(st.sheet.eid);
    st.sheet = null;
    var el = $('sheet');
    if (el.open) el.close();
    emptySheetSoon();
  }

  /* Empty the closed sheet once its exit fade is over (unless it was
     reopened meanwhile), so stale form ids don't linger in the page. */
  function emptySheetSoon() {
    setTimeout(function () {
      var el = $('sheet');
      if (!el.open && !st.sheet) el.replaceChildren();
    }, 300);
  }

  /* The mobile "More" tab. */
  function openMenu() {
    openSheet({ type: 'menu' }, '');
    renderMenu();
  }

  function renderMenu() {
    var saved = PP.savedCount();
    var acct = st.user ? (st.user.name || st.user.email) + ' · ' + (PROVIDER_NAMES[st.user.provider] || '') : 'Sign in';
    var item = function (tab, icon, title, sub, badge) {
      return '<button class="menu-item" data-go="' + tab + '" type="button"' + (PP.state.tab === tab ? ' aria-current="page"' : '') + '>' +
        '<span class="menu-ico">' + ico(icon) + '</span>' +
        '<span class="menu-text"><span class="menu-title">' + esc(title) + '</span>' +
        (sub ? '<span class="menu-sub">' + esc(sub) + '</span>' : '') + '</span>' +
        (badge ? '<span class="nav-pill nav-pill-warm menu-badge">' + badge + '</span>' : '') +
        ico('chev-right', 'menu-chev') + '</button>';
    };
    var el = $('sheet');
    setHTML(el, '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<h2 class="sr-only" id="sheet-title">More</h2>' +
      '<nav class="menu-list" aria-label="More">' +
        item('cpd', 'cpd', 'CPD', cpdLine()) +
        item('saved', 'saved', 'Saved', saved ? saved + ' paper' + (saved === 1 ? '' : 's') : 'Papers you keep for later', saved || '') +
        item('account', 'user', 'Account', acct) +
        (PP.canInstall && PP.canInstall()
          ? '<button class="menu-item" data-install type="button">' +
              '<span class="menu-ico">' + ico('download') + '</span>' +
              '<span class="menu-text"><span class="menu-title">Install app</span>' +
              '<span class="menu-sub">Open it from your home screen, like any app</span></span></button>'
          : '') +
        '<a class="menu-item menu-support" href="/support.html" aria-haspopup="dialog">' +
          '<span class="menu-ico">' + ico('heart') + '</span>' +
          '<span class="menu-text"><span class="menu-title">Support the site</span>' +
          '<span class="menu-sub">Chip in towards the running costs</span></span>' +
          ico('chev-right', 'menu-chev') + '</a>' +
      '</nav>' +
      '<a class="menu-foot" href="privacy.html">Privacy</a>');
    el.querySelectorAll('[data-go]').forEach(function (b) {
      b.addEventListener('click', function () { closeSheet(true); PP.setTab(b.getAttribute('data-go')); });
    });
    var inst = el.querySelector('[data-install]');
    /* Install first (it needs this tap), then close the menu. */
    if (inst) inst.addEventListener('click', function () { PP.install(inst); closeSheet(true); });
  }

  /* ── shared bits ────────────────────────────────────── */

  function signInHTML(lead, returnHash) {
    var back = returnHash || '#' + (PP.state.tab || 'cpd');
    var buttons = st.providers.map(function (p) {
      return '<a class="btn btn-provider" href="' + esc(API + '/auth/' + p + '?return=' + encodeURIComponent(back)) + '">' +
        providerLogo(p) + 'Continue with ' + esc(PROVIDER_NAMES[p] || p) + '</a>';
    }).join('');
    return '<article class="panel signin">' +
      '<span class="panel-kicker panel-kicker-accent">' + w('CPD tracker', 'CPD log') + '</span>' +
      '<h2 class="signin-title">' + esc(lead) + '</h2>' +
      (MAIN ? '<p class="panel-lead">Log your PD as you go, see your hours against the Paramedicine Board’s 30 h (8 h interactive), and export a portfolio you can hand to an auditor. Free, no ads.</p>'
        : '<p class="panel-lead">Log your CPD as you go: papers you read here, podcasts, courses, in-services and journal clubs. See your hours against the ' + esc(BOARD.name) + '’s ' + esc(boardHours()) +
          ' with your learning goals and reflections, and export a portfolio you can hand to an auditor. Free, no ads.</p>') +
      loginErrorHTML() +
      '<div class="signin-btns">' + buttons + '</div>' +
      /* Microsoft's "Need admin approval" page doesn't always send people
         back here, so warn before they try (plan README, decision 4). */
      (st.providers.indexOf('microsoft') !== -1
        ? '<p class="hint">Work or health service Microsoft accounts are often blocked from outside apps. If yours is, use a personal Microsoft or Google account.</p>' : '') +
      w('<p class="fine">We keep your name, email, what you log and the papers you save — nothing else. <a href="privacy.html">Privacy</a></p>',
        '<p class="fine">We keep your name, email and what you log, nothing else. <a href="/privacy.html">Privacy</a></p>') +
      '</article>';
  }

  function providerLogo(p) {
    if (p === 'google') {
      return '<svg class="prov-logo" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.5 12.3c0-.8-.1-1.5-.2-2.2H12v4.2h5.9c-.3 1.4-1 2.5-2.2 3.3v2.7h3.6c2.1-1.9 3.2-4.8 3.2-8z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1-3.7 1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8C3.9 20.5 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.8 14.1c-.2-.7-.4-1.4-.4-2.1s.1-1.4.4-2.1V7.1H2.1C1.4 8.6 1 10.2 1 12s.4 3.4 1.1 4.9l3.7-2.8z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2C17.5 2.1 15 1 12 1 7.7 1 3.9 3.5 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z"/></svg>';
    }
    return '<svg class="prov-logo" viewBox="0 0 24 24" aria-hidden="true"><path fill="#F25022" d="M2 2h9.5v9.5H2z"/><path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z"/><path fill="#00A4EF" d="M2 12.5h9.5V22H2z"/><path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z"/></svg>';
  }

  /* Only mention the other sign-in option when the site actually offers it. */
  function otherProviderNote(u) {
    var other = u.provider === 'google' ? 'microsoft' : 'google';
    return st.providers.indexOf(other) === -1 ? ''
      : ' Signing in with ' + esc(PROVIDER_NAMES[other]) + ' would create a separate account.';
  }

  function loginErrorHTML() {
    if (!st.loginError) return '';
    var r = st.loginError, msg;
    if (/^AADSTS(65001|90094|90095|900941|50105|53003)$/.test(r) || r === 'consent_required') {
      msg = 'Your organisation’s Microsoft account isn’t allowed to sign in to outside apps. Use a personal Microsoft or Google account instead.';
    } else if (r === 'access_denied') {
      msg = 'Sign-in was cancelled. Try again whenever you’re ready.';
    } else {
      msg = st.providers.length > 1
        ? 'Sign-in didn’t finish. Try again, or use the other sign-in option.'
        : 'Sign-in didn’t finish. Try again whenever you’re ready.';
    }
    return '<p class="notice notice-warn" role="alert">' + esc(msg) + '</p>';
  }

  function downHTML() {
    var name = w('CPD tracker', 'CPD log');
    return '<div class="empty-state"><h2>' + name + ' unavailable</h2>' +
      '<p>The ' + name + ' is unavailable right now. Your data is safe. Try again in a few minutes.</p></div>';
  }

  function loadingHTML() { return '<p class="empty">Loading…</p>'; }

  /* ── CPD view ───────────────────────────────────────── */

  function renderCpd() {
    var root = $('cpd-body');
    if (!st.checked) { setHTML(root, loadingHTML()); return; }
    if (st.apiDown && !st.entries) { setHTML(root, downHTML()); return; }
    if (!st.user) { setHTML(root, signInHTML('Sign in to track your CPD')); return; }
    if (!st.summary || !st.entries || !st.goals) { setHTML(root, yearBarHTML() + loadingHTML()); bindYearBar(root); return; }

    setHTML(root, yearBarHTML() +
      ringsHTML() +
      '<button class="btn btn-primary btn-add" id="cpd-add" type="button">' + ico('plus') + w('Add PD', 'Add CPD') + '</button>' +
      monthsHTML() +
      goalsHTML() +
      entriesHTML() +
      exportHTML());

    bindYearBar(root);
    $('cpd-add').addEventListener('click', function () { openAdd('choose'); });
    bindChart(root);
    root.querySelectorAll('[data-goal]').forEach(function (b) {
      b.addEventListener('click', function () { openGoal(b.getAttribute('data-goal')); });
    });
    var addGoal = $('cpd-add-goal');
    if (addGoal) addGoal.addEventListener('click', function () { openGoal(null); });
    root.querySelectorAll('[data-entry]').forEach(function (b) {
      b.addEventListener('click', function () { openEntry(b.getAttribute('data-entry')); });
    });
    root.querySelectorAll('[data-filter-cpd]').forEach(function (b) {
      b.addEventListener('click', function () { st.filter = b.getAttribute('data-filter-cpd'); renderCpd(); });
    });
  }

  function yearBarHTML() {
    var now = cpdYear(todayISO());
    var left = st.year === now ? daysLeft(st.year) : 0;
    return '<div class="year-bar">' +
      '<button class="icon-btn" data-year="-1" type="button" aria-label="Previous year"' + (st.year <= now - 6 ? ' disabled' : '') + '>' + ico('chev-left') + '</button>' +
      '<div class="year-text"><span class="year-range">' + (MAIN ? '1 Dec ' + (st.year - 1) + ' – 30 Nov ' + st.year
        : esc(shortDate(yearRange(st.year).start) + ' – ' + shortDate(yearRange(st.year).end))) + '</span>' +
      '<span class="year-sub">' + (st.year === now ? left + ' days left' : (st.year < now ? 'Past year' : 'Next year')) + '</span></div>' +
      '<button class="icon-btn" data-year="1" type="button" aria-label="Next year"' + (st.year >= now ? ' disabled' : '') + '>' + ico('chev-right') + '</button>' +
      '</div>';
  }

  function bindYearBar(root) {
    root.querySelectorAll('[data-year]').forEach(function (b) {
      b.addEventListener('click', function () {
        st.year += +b.getAttribute('data-year');
        st.summary = st.entries = st.goals = null;
        st.filter = 'all';
        render();
        loadYear();
      });
    });
  }

  function ring(min, targetH, label) {
    var target = Math.max(1, targetH) * 60;
    var pct = Math.min(1, min / target);
    var r = 34, c = 2 * Math.PI * r;
    var met = min >= target;
    return '<div class="ring">' +
      '<svg viewBox="0 0 80 80" role="img" aria-label="' + esc(label + ': ' + hrs(min) + ' of ' + targetH + ' hours') + '">' +
        '<circle cx="40" cy="40" r="' + r + '" class="ring-track"/>' +
        '<circle cx="40" cy="40" r="' + r + '" class="ring-fill" stroke-dasharray="' + (pct * c).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 40 40)"/>' +
      '</svg>' +
      '<div class="ring-center"><span class="ring-val">' + hrs(min).replace(' h', '') + '</span><span class="ring-of">of ' + targetH + ' h</span></div>' +
      '<span class="ring-label">' + (met ? ico('check') : '') + esc(label) + (met ? ' · met' : '') + '</span>' +
      '</div>';
  }

  function ringsHTML() {
    if (!MAIN) return ringsHTMLBoard();
    var s = st.summary, u = st.user;
    var toGo = Math.max(0, u.target_hours * 60 - s.minutes);
    var line;
    if (!toGo) {
      line = 'You’ve met this year’s ' + u.target_hours + ' h.';
    } else if (st.year === cpdYear(todayISO())) {
      var months = Math.max(1, Math.ceil(daysLeft(st.year) / 30.4));
      line = hrs(toGo) + ' to go · about ' + hrs(Math.ceil(toGo / months / 30) * 30) + ' a month';
    } else {
      line = hrs(toGo) + ' short of the target';
    }
    var interToGo = Math.max(0, u.target_interactive_hours * 60 - s.interactive_minutes);
    if (toGo && interToGo) line += ' · ' + hrs(interToGo) + ' of it interactive';
    return '<article class="panel rings-panel">' +
      '<div class="rings">' + ring(s.minutes, u.target_hours, 'Total CPD') + ring(s.interactive_minutes, u.target_interactive_hours, 'Interactive') + '</div>' +
      '<p class="rings-line">' + esc(line) + '</p>' +
      (s.incomplete ? '<p class="rings-warn">' + s.incomplete + ' entr' + (s.incomplete === 1 ? 'y needs' : 'ies need') + ' a reflection to pass an audit.</p>' : '') +
      '</article>';
  }

  /* Journal Club: rings per registration (nursing) and the targets link. */
  function ringsHTMLBoard() {
    var s = st.summary, u = st.user;
    var regs = s.registration_targets || null;
    var rings, toGo;
    if (regs) {
      /* Nursing: one ring per registration (20 h each, plus endorsements). */
      var keys = Object.keys(regs);
      rings = keys.map(function (k) { return ring((s.by_registration || {})[k] || 0, regs[k], keys.length > 1 ? regLabel(k) : 'Total CPD'); });
      toGo = keys.reduce(function (n, k) { return n + Math.max(0, regs[k] * 60 - ((s.by_registration || {})[k] || 0)); }, 0);
    } else {
      rings = [ring(s.minutes, u.target_hours, 'Total CPD')];
      toGo = Math.max(0, u.target_hours * 60 - s.minutes);
    }
    if (u.target_interactive_hours) rings.push(ring(s.interactive_minutes, u.target_interactive_hours, 'Interactive'));
    var line;
    if (!toGo) {
      line = 'You’ve met this year’s hours.';
    } else if (st.year === cpdYear(todayISO())) {
      var months = Math.max(1, Math.ceil(daysLeft(st.year) / 30.4));
      line = hrs(toGo) + ' to go · about ' + hrs(Math.ceil(toGo / months / 30) * 30) + ' a month';
    } else {
      line = hrs(toGo) + ' short of the target';
    }
    var interToGo = Math.max(0, u.target_interactive_hours * 60 - s.interactive_minutes);
    if (toGo && interToGo) line += ' · ' + hrs(interToGo) + ' of it interactive';
    return '<article class="panel rings-panel">' +
      '<div class="rings">' + rings.join('') + '</div>' +
      '<p class="rings-line">' + esc(line) + '</p>' +
      (regs && Object.keys(regs).length > 1 ? '<p class="hint">An activity relevant to both registrations counts toward each.</p>' : '') +
      (s.incomplete ? '<p class="rings-warn">' + s.incomplete + ' entr' + (s.incomplete === 1 ? 'y needs' : 'ies need') + ' a reflection to pass an audit.</p>' : '') +
      '<p class="rings-acct">' + esc(regs ? Object.keys(regs).map(regLabel).join(' + ') : 'Target ' + u.target_hours + ' h a year') +
        ' · <a href="#account">' + (regs ? 'Registrations and targets' : 'Change targets') + '</a></p>' +
      '</article>';
  }

  /* Monthly bars, Dec → Nov: interactive at the base, other on top, a 2px
     surface gap between them and a 4px rounded top end. */
  function monthsHTML() {
    var data = st.summary.by_month;
    var max = Math.max(60, Math.max.apply(null, data.map(function (m) { return m.minutes; })));
    var maxH = Math.ceil(max / 60);
    var W = 320, H = 120, top = 14, base = H - 18, colW = W / 12, barW = Math.min(16, colW - 8);
    var scale = function (min) { return (min / (maxH * 60)) * (base - top); };
    var bars = data.map(function (m, i) {
      var x = i * colW + (colW - barW) / 2;
      var hi = scale(m.interactive_minutes), ho = scale(m.minutes - m.interactive_minutes);
      var out = '';
      var gap = hi && ho ? 2 : 0;
      if (hi) out += barPath(x, base - hi, barW, hi, !ho, C_INTERACTIVE);
      if (ho) out += barPath(x, base - hi - gap - ho, barW, ho, true, C_OTHER);
      var tip = MONTHS[i] + ' · ' + (m.minutes ? hrs(m.minutes) + (m.interactive_minutes ? ' (' + hrs(m.interactive_minutes) + ' interactive)' : '') : 'nothing logged');
      return '<g class="bar" data-tip="' + esc(tip) + '">' + out +
        '<rect class="bar-hit" x="' + (i * colW) + '" y="0" width="' + colW + '" height="' + H + '"><title>' + esc(tip) + '</title></rect>' +
        '<text class="bar-x" x="' + (i * colW + colW / 2) + '" y="' + (H - 4) + '">' + MONTHS[i].charAt(0) + '</text></g>';
    }).join('');
    var grid = '<line class="grid" x1="0" x2="' + W + '" y1="' + top + '" y2="' + top + '"/>' +
      '<text class="bar-y" x="0" y="' + (top - 4) + '">' + maxH + ' h</text>' +
      '<line class="axis" x1="0" x2="' + W + '" y1="' + base + '" y2="' + base + '"/>';
    var table = '<table class="cpd-table"><thead><tr><th>Month</th><th>Total</th><th>Interactive</th></tr></thead><tbody>' +
      data.map(function (m, i) { return '<tr><td>' + MONTHS[i] + '</td><td>' + hrs(m.minutes) + '</td><td>' + hrs(m.interactive_minutes) + '</td></tr>'; }).join('') +
      '</tbody></table>';
    return '<article class="panel">' +
      '<div class="panel-head"><span class="panel-kicker">Hours by month</span>' +
        '<button class="link-btn" id="cpd-table-toggle" type="button" aria-expanded="' + st.showTable + '">' + (st.showTable ? 'Chart' : 'Table') + '</button></div>' +
      '<div class="legend"><span><i style="background:' + C_INTERACTIVE + '"></i>Interactive</span><span><i style="background:' + C_OTHER + '"></i>Other</span></div>' +
      (st.showTable ? table :
        '<div class="chart-wrap"><svg class="months" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + w('Hours logged each month, December to November', esc('Hours logged each month, ' + MONTHS[0] + ' to ' + MONTHS[11])) + '">' + grid + bars + '</svg>' +
        '<div class="chart-tip" id="chart-tip" hidden></div></div>') +
      '</article>';
  }

  function barPath(x, y, w, h, roundTop, color) {
    var r = Math.min(4, h, w / 2);
    if (!roundTop) return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" style="fill:' + color + '"/>';
    return '<path style="fill:' + color + '" d="M' + x + ',' + (y + h) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
      'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + h) + 'Z"/>';
  }

  function bindChart(root) {
    var t = $('cpd-table-toggle');
    if (t) t.addEventListener('click', function () { st.showTable = !st.showTable; renderCpd(); });
    var tip = $('chart-tip');
    if (!tip) return;
    var wrap = tip.parentNode;
    root.querySelectorAll('.bar').forEach(function (g) {
      var show = function () {
        var hit = g.querySelector('.bar-hit').getBoundingClientRect();
        var box = wrap.getBoundingClientRect();
        tip.textContent = g.getAttribute('data-tip');
        tip.hidden = false;
        var left = hit.left - box.left + hit.width / 2 - tip.offsetWidth / 2;
        tip.style.left = Math.max(0, Math.min(box.width - tip.offsetWidth, left)) + 'px';
        g.classList.add('is-hot');
      };
      var hide = function () { tip.hidden = true; g.classList.remove('is-hot'); };
      g.addEventListener('pointerenter', show);
      g.addEventListener('pointerleave', hide);
      g.addEventListener('click', show);
    });
  }

  function goalsHTML() {
    var status = { active: 'Active', met: 'Met', dropped: 'Dropped' };
    var list = st.goals.length
      ? '<ul class="goal-list">' + st.goals.map(function (g) {
          return '<li><button class="goal-row" data-goal="' + esc(g.id) + '" type="button">' +
            '<span class="goal-text' + (g.status === 'dropped' ? ' is-dropped' : '') + '">' + esc(g.text) + '</span>' +
            '<span class="pill pill-' + g.status + '">' + (g.status === 'met' ? ico('check') : '') + status[g.status] + '</span></button></li>';
        }).join('') + '</ul>'
      : '<p class="panel-lead">Add 2–3 goals for this year. The Board asks for them in your portfolio.</p>';
    return '<article class="panel">' +
      '<div class="panel-head"><span class="panel-kicker panel-kicker-accent">Learning goals</span>' +
        '<button class="link-btn" id="cpd-add-goal" type="button">' + ico('plus') + 'Add goal</button></div>' +
      list + '</article>';
  }

  function entriesHTML() {
    var all = st.entries;
    var list = all.filter(function (e) {
      if (st.filter === 'interactive') return e.interactive;
      if (st.filter === 'reflect') return !e.complete;
      return true;
    });
    var chips = [['all', 'All'], ['interactive', 'Interactive'], ['reflect', 'Needs reflection']].map(function (c) {
      var on = st.filter === c[0];
      return '<button class="chip' + (on ? ' is-on' : '') + '" data-filter-cpd="' + c[0] + '" type="button" aria-pressed="' + on + '">' + c[1] + '</button>';
    }).join('');

    var body;
    if (!all.length) {
      body = '<div class="empty-state">' + ico('cpd', 'empty-ico') + w('<h2>No PD logged yet</h2><p>Tap Add PD after a journal club, sim, course or case review.</p>',
        '<h2>No CPD logged yet</h2><p>Tap Log CPD on a paper you’ve read, or Add CPD after a course, in-service, journal club or podcast.</p>') + '</div>';
    } else if (!list.length) {
      body = '<p class="empty">Nothing matches that filter.</p>';
    } else {
      var groups = [], cur = null;
      list.forEach(function (e) {
        var key = e.date.slice(0, 7);
        if (!cur || cur.key !== key) { cur = { key: key, items: [] }; groups.push(cur); }
        cur.items.push(e);
      });
      body = groups.map(function (g) {
        var d = new Date(g.key + '-01T00:00:00');
        var mins = g.items.reduce(function (n, e) { return n + e.minutes; }, 0);
        return '<div class="day-head"><span class="label">' + esc(d.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })) + '</span>' +
          '<span class="rule"></span><span class="n">' + hrs(mins) + '</span></div>' +
          '<div class="entry-list">' + g.items.map(entryRowHTML).join('') + '</div>';
      }).join('');
    }
    return '<div class="section-head"><h2>Activities</h2><span class="muted-flag">' + all.length + ' logged</span></div>' +
      (all.length ? '<div class="chips" role="group" aria-label="Filter activities">' + chips + '</div>' : '') +
      body;
  }

  function entryRowHTML(e) {
    var type = ACTIVITY_TYPES[e.activity_type];
    var paper = e.kind === 'paper', pod = e.kind === 'podcast';
    var meta = pod
      ? [e.podcast_name || 'Podcast', e.episode_date ? 'released ' + niceDate(e.episode_date, true) : ''].filter(Boolean).join(' · ')
      : (type ? type.label : e.activity_type) + (paper && e.paper_journal ? ' · ' + e.paper_journal : '');
    return '<button class="entry-row" data-entry="' + esc(e.id) + '" type="button">' +
      '<span class="entry-date">' + esc(niceDate(e.date)) + '</span>' +
      '<span class="entry-main">' +
        '<span class="entry-title">' + (paper ? ico('log', 'entry-ico') + '<span class="sr-only">Paper: </span>' : '') +
          (pod ? ico('podcast', 'entry-ico') + '<span class="sr-only">Podcast: </span>' : '') + esc(e.title) + '</span>' +
        '<span class="entry-meta">' + esc(meta) + ' · ' + dur(e.minutes) + '</span>' +
        '<span class="entry-tags">' +
          (e.interactive ? '<span class="pill pill-inter">Interactive</span>' : '') +
          (e.counts_for && userRegs().length > 1 ? '<span class="pill">' + esc(e.counts_for.split(',').map(regLabel).join(', ')) + ' only</span>' : '') +
          (e.complete ? '' : '<span class="pill pill-warn">Needs reflection</span>') +
        '</span>' +
      '</span>' + ico('chev-right', 'entry-chev') + '</button>';
  }

  function exportHTML() {
    var y = st.year;
    return '<article class="panel">' +
      '<span class="panel-kicker">Export ' + esc(yearLabel(y)) + '</span>' +
      '<div class="export-row">' +
        '<a class="btn" href="' + esc(API + '/api/export?year=' + y) + '" target="_blank" rel="noopener">Portfolio (print / PDF)</a>' +
        '<a class="btn" href="' + esc(API + '/api/export.csv?year=' + y) + '">' + ico('download') + 'CSV</a>' +
      '</div>' +
      w('<p class="fine">Keep each year’s export for 5 years after the registration period ends. AHPRA can audit any of them.</p>',
        '<p class="fine">Keep each year’s export for 5 years. Ahpra can audit any of them.</p>') +
      '</article>';
  }

  /* ── entry sheet ────────────────────────────────────── */

  var PII = [
    /\b(DOB|D\.O\.B|URN|MRN|UR number|Medicare)\b/i,
    /\b(Mr|Mrs|Ms|Miss|Mstr)\.?\s+[A-Z][a-z]+/,
    /\d{6,}/
  ];

  function blankEntry() {
    return {
      activity_type: '', title: '', summary: '', date: todayISO(), minutes: 60,
      interactive: false, with_whom: '', goal_id: '', learning_goal: '',
      reflection_learned: '', reflection_practice: '', reflection_next: '', counts_for: ''
    };
  }

  /* Nursing, nurse + midwife: which registration(s) an activity counts toward.
     '' = both (the default). */
  function countsForHTML(v) {
    var regs = userRegs();
    if (regs.length < 2) return '';
    var opts = [['', 'Both']].concat(regs.map(function (k) { return [k, regLabel(k) + ' only']; }));
    return '<fieldset><legend>Counts toward</legend><div class="chips">' + opts.map(function (o) {
      var on = (v.counts_for || '') === o[0];
      return '<button class="chip' + (on ? ' is-on' : '') + '" data-counts="' + o[0] + '" type="button" aria-pressed="' + on + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div></fieldset>';
  }
  function bindCountsFor(s, ctl) {
    $('sheet').querySelectorAll('[data-counts]').forEach(function (b) {
      b.addEventListener('click', function () { ctl.collect(); s.v.counts_for = b.getAttribute('data-counts'); ctl.saveDraft(); ctl.render(); });
    });
  }
  function countsForBody(v) {
    return userRegs().length > 1 ? (v.counts_for || null) : undefined;
  }

  function readDraft() {
    try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { return null; }
  }
  function writeDraft(d) {
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch (e) {}
  }
  function clearDraft() {
    try { sessionStorage.removeItem(DRAFT_KEY); } catch (e) {}
  }

  /* preset (new entries only): fields to start from, e.g. { activity_type: 'media' }. */
  function openEntry(id, preset) {
    if (!st.goals) {
      if (st.user) loadYear().then(function () { if (st.goals) openEntry(id, preset); });
      return;
    }
    var existing = id ? st.entries.filter(function (e) { return e.id === id; })[0] : null;
    if (id && !existing) return;
    if (existing && existing.kind === 'paper') { openPaper(existing.paper_id, existing.id); return; }
    if (existing && existing.kind === 'podcast') { openEpisodeEntry(existing); return; }
    var draft = readDraft();
    var restored = !!(draft && (draft.id || null) === (id || null) && draft.v);
    var v = restored ? draft.v : (existing ? {
      activity_type: existing.activity_type, title: existing.title || '', summary: existing.summary || '',
      date: existing.date, minutes: existing.minutes, interactive: existing.interactive,
      with_whom: existing.with_whom || '', goal_id: existing.goal_id || '', learning_goal: existing.learning_goal || '',
      reflection_learned: existing.reflection_learned || '', reflection_practice: existing.reflection_practice || '',
      reflection_next: existing.reflection_next || '', counts_for: existing.counts_for || ''
    } : Object.assign(blankEntry(), preset || {}));
    if (!restored) clearDraft();
    openSheet({ type: 'entry', id: id, v: v, kind: existing ? existing.kind : 'manual', restored: restored, error: '' }, '');
    renderEntrySheet();
  }

  function renderEntrySheet(focusName) {
    var s = st.sheet, v = s.v;
    var types = s.kind === 'manual' ? MANUAL_TYPES : [v.activity_type];
    var activeGoals = st.goals.filter(function (g) { return g.status === 'active' || g.id === v.goal_id; });
    var goalOpts = '<option value="">Write my own…</option>' + activeGoals.map(function (g) {
      return '<option value="' + esc(g.id) + '"' + (g.id === v.goal_id ? ' selected' : '') + '>' + esc(g.text) + '</option>';
    }).join('');
    var lim = dateLimits();

    setHTML($('sheet'), '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head"><h2 id="sheet-title">' + (s.id ? w('Edit PD', 'Edit CPD') : w('Add PD', 'Add CPD')) + '</h2>' +
        '<button class="icon-btn" data-close type="button" aria-label="Close">' + ico('plus', 'rot45') + '</button></div>' +
      (s.restored ? '<p class="notice">Draft restored. <button class="link-inline" data-discard type="button">Discard it</button></p>' : '') +
      '<form class="form" id="entry-form" novalidate>' +
        '<fieldset><legend>What did you do?</legend><div class="chips type-chips">' +
          types.map(function (t) {
            var on = v.activity_type === t;
            return '<button class="chip' + (on ? ' is-on' : '') + '" data-type="' + t + '" type="button" aria-pressed="' + on + '"' + (s.kind !== 'manual' ? ' disabled' : '') + '>' + esc(ACTIVITY_TYPES[t].label) + '</button>';
          }).join('') + '</div></fieldset>' +
        (v.activity_type === 'media' && s.kind === 'manual' && podcastNames()
          ? '<p class="hint">Listening to ' + esc(/^\d/.test(podcastNames()) ? 'one of our ' + podcastNames() : podcastNames()) + '? <button class="link-inline" data-pick-podcast type="button">Pick the episode from the list instead</button>.</p>' : '') +
        reqField('Title', 'title', '<input name="title" maxlength="200" enterkeyhint="next" value="' + esc(v.title) + '" placeholder="' +
          (v.activity_type === 'media' ? 'e.g. Podcast name: episode title' : w('e.g. Station journal club: paediatric sepsis', 'e.g. Journal club: falls prevention')) + '">',
          'Give it a title.') +
        field('Short summary <span class="opt">optional</span>', '<textarea name="summary" rows="2" maxlength="4000" placeholder="' +
          (v.activity_type === 'media' ? 'e.g. podcast name, episode and length, what it covered' : 'What it covered') + '">' + esc(v.summary) + '</textarea>') +
        '<div class="form-row">' +
          reqField('Date', 'date', '<input type="date" name="date" value="' + esc(v.date) + '" min="' + lim.min + '" max="' + lim.max + '">', dateMsg(lim)) +
          '<div class="field"><span class="label">Time spent</span><div class="stepper">' +
            stepper('h', Math.floor(v.minutes / 60) + ' h', 'hours') + stepper('m', (v.minutes % 60) + ' min', 'minutes') +
          '</div></div>' +
        '</div>' +
        w('<p class="hint">Activity time only — reflection time doesn’t count toward the Board’s 30 hours.</p>',
          '<p class="hint">Activity time only. Planning and reflecting don’t count toward your ' + esc(boardHours()) + '.</p>') +
        countsForHTML(v) +
        '<label class="switch-row"><input type="checkbox" name="interactive" role="switch"' + (v.interactive ? ' checked' : '') + '>' +
          '<span class="switch" aria-hidden="true"></span><span><b>Interactive with other practitioners?</b>' +
          '<span class="hint">A two-way exchange with other practitioners, face to face or live online.</span></span></label>' +
        (v.interactive ? reqField('Who with? <span class="opt">roles, not names</span>', 'with_whom', '<input name="with_whom" maxlength="200" enterkeyhint="next" value="' + esc(v.with_whom) + '" placeholder="' + WHO_EG + '">', WHO_MSG) : '') +
        '<fieldset><legend><label for="' + (activeGoals.length ? 'f-goal_id' : 'f-learning_goal') + '">Learning goal</label></legend>' +
          (activeGoals.length ? '<select name="goal_id" id="f-goal_id">' + goalOpts + '</select>' : '') +
          (v.goal_id ? '' : (activeGoals.length ? '<label class="label label-sub" for="f-learning_goal">My own goal</label>' : '') +
            '<input name="learning_goal" id="f-learning_goal" maxlength="4000" enterkeyhint="next" value="' + esc(v.learning_goal) + '" placeholder="What did you want to get better at?">') +
        '</fieldset>' +
        '<fieldset><legend>Reflection <span class="opt">needed for a complete entry</span></legend>' +
          field('What did I learn?', '<textarea name="reflection_learned" rows="3" maxlength="4000">' + esc(v.reflection_learned) + '</textarea>') +
          field('How will this change or confirm my practice?', '<textarea name="reflection_practice" rows="3" maxlength="4000">' + esc(v.reflection_practice) + '</textarea>') +
          field('Anything to follow up? <span class="opt">optional</span>', '<textarea name="reflection_next" rows="2" maxlength="4000">' + esc(v.reflection_next) + '</textarea>') +
        '</fieldset>' +
        '<p class="notice notice-warn" id="pii-warn" hidden>That looks like it might identify a patient (a name, date of birth or record number). Please remove it.</p>' +
        '<p class="fine">Don’t include patient-identifying details.</p>' +
        (s.error ? '<p class="notice notice-warn" role="alert">' + esc(s.error) + '</p>' : '') +
        '<div class="sheet-actions">' +
          (s.id ? (s.confirmDelete
            ? '<button class="btn btn-danger" data-delete-yes type="button">Delete this entry</button><button class="btn" data-delete-no type="button">Keep</button>'
            : '<button class="btn btn-quiet" data-delete type="button">Delete</button>') : '') +
          (s.confirmDelete ? '' :
            '<span class="spacer"></span>' +
            '<button class="btn" data-close type="button">Cancel</button>' +
            '<button class="btn btn-primary" type="submit"' + (s.saving ? ' disabled' : '') + '>' + (s.saving ? 'Saving…' : 'Save') + '</button>') +
        '</div>' +
      '</form>');

    bindEntrySheet();
    checkPII();
    if (focusName) {
      var f = $('sheet').querySelector('[name="' + focusName + '"]');
      if (f) f.focus();
    }
  }

  var WHO_EG = w('e.g. crew partner, station journal club', 'e.g. colleagues, ward journal club');
  var WHO_MSG = 'Say who it was with (roles, not names). That’s your audit evidence.';
  function dateMsg(lim) {
    return 'Pick a date from ' + niceDate(lim.min, true) + ' to tomorrow.';
  }

  function field(label, control) {
    return '<label class="field"><span class="label">' + label + '</span>' + control + '</label>';
  }

  /* A field that must be filled (web guidance phase 7). The label sits
     above the control and the error line below it; the error shows only
     once the field has been changed and left, or a save was tried
     (:user-invalid, or .touched:invalid in css/style.css). The control
     gets id f-<name>, required, and data-error naming its error line.
     The sheets re-render on most changes, which resets the browser's own
     "touched" memory, so bindChecks() keeps it in the sheet's state. */
  function reqField(label, name, control, msg, idPrefix) {
    var id = (idPrefix || 'f-') + name;
    control = control.replace(/^<(input|textarea|select)\b/, '<$1 id="' + id + '" required aria-invalid="false" data-error="' + id + '-err"');
    return '<div class="field"><label class="label" for="' + id + '">' + label + '</label>' + control +
      '<p class="field-err" id="' + id + '-err"><span class="sr-only">Error: </span>' + msg + '</p></div>';
  }

  /* Wires a CPD form: required-field errors after interaction, aria-invalid
     and aria-describedby kept in step, one polite announcement when an
     error appears, and Enter on a single-line field with
     enterkeyhint="next" moving to the next field instead of saving.
     touched is { name: true } kept on the sheet or run state. Returns
     check(): marks every required field touched, focuses the first one
     still empty or out of range, and says whether the form can be saved. */
  function bindChecks(form, touched) {
    var fields = Array.prototype.slice.call(form.querySelectorAll('[data-error]'));
    var said = new WeakSet();   /* fields whose current error was read out */
    function sync(f, say) {
      var bad = f.classList.contains('touched') && !f.validity.valid;
      var errId = f.getAttribute('data-error');
      var ids = (f.getAttribute('aria-describedby') || '').split(/\s+/).filter(function (x) { return x && x !== errId; });
      if (bad) ids.push(errId);
      if (ids.length) f.setAttribute('aria-describedby', ids.join(' ')); else f.removeAttribute('aria-describedby');
      f.setAttribute('aria-invalid', bad ? 'true' : 'false');
      if (!bad) said.delete(f);
      if (bad && say && !said.has(f)) {
        said.add(f);
        var err = document.getElementById(errId), lab = f.labels && f.labels[0];
        /* After focus has landed on the next field and been read out. */
        setTimeout(function () {
          if (f.isConnected && f.getAttribute('aria-invalid') === 'true') {
            PP.announce((lab ? lab.textContent.trim() + ': ' : '') + err.textContent.trim());
          }
        }, 500);
      }
    }
    function touch(f) { touched[f.name] = true; f.classList.add('touched'); }
    fields.forEach(function (f) { if (touched[f.name]) f.classList.add('touched'); sync(f); });
    form.addEventListener('input', function (e) { if (fields.indexOf(e.target) !== -1) sync(e.target); });
    form.addEventListener('change', function (e) {
      if (fields.indexOf(e.target) === -1) return;
      touch(e.target);
      sync(e.target, true);
    });
    /* Leaving a field that is already flagged (emptied while typing) reads its error once. */
    form.addEventListener('focusout', function (e) {
      if (fields.indexOf(e.target) !== -1 && e.target.classList.contains('touched')) sync(e.target, true);
    });
    form.addEventListener('keydown', function (e) {
      var f = e.target;
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!f.matches || !f.matches('input[enterkeyhint="next"]')) return;
      var all = Array.prototype.filter.call(form.elements, function (x) {
        return x.matches('input:not([type="checkbox"]), textarea, select') && !x.disabled && x.offsetParent !== null;
      });
      var next = all[all.indexOf(f) + 1];
      if (!next) return;
      e.preventDefault();
      if (fields.indexOf(f) !== -1) { touch(f); sync(f, false); }
      next.focus();
    });
    return function check() {
      var first = null;
      fields.forEach(function (f) {
        touch(f);
        sync(f);
        if (!f.validity.valid) { said.add(f); if (!first) first = f; }
      });
      if (first) first.focus();
      return !first;
    };
  }

  function stepper(unit, text, name) {
    return '<span class="step"><button type="button" data-step="' + unit + '-" aria-label="Fewer ' + name + '">' + ico('minus') + '</button>' +
      '<output aria-live="polite">' + esc(text) + '</output>' +
      '<button type="button" data-step="' + unit + '+" aria-label="More ' + name + '">' + ico('plus') + '</button></span>';
  }

  function bindEntrySheet() {
    var el = $('sheet'), s = st.sheet, form = $('entry-form');
    s.check = bindChecks(form, s.touched || (s.touched = {}));
    el.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeSheet(false); }); });
    var discard = el.querySelector('[data-discard]');
    if (discard) discard.addEventListener('click', function () { clearDraft(); var id = s.id; closeSheet(false); openEntry(id); });
    var pick = el.querySelector('[data-pick-podcast]');
    if (pick) pick.addEventListener('click', function () { closeSheet(false); openAdd('pick'); });
    bindCountsFor(s, { collect: collect, saveDraft: saveDraft, render: renderEntrySheet });

    el.querySelectorAll('[data-type]').forEach(function (b) {
      b.addEventListener('click', function () {
        collect();
        var t = b.getAttribute('data-type');
        s.v.activity_type = t;
        s.v.interactive = ACTIVITY_TYPES[t].interactive;
        saveDraft();
        renderEntrySheet();
      });
    });
    el.querySelectorAll('[data-step]').forEach(function (b) {
      b.addEventListener('click', function () {
        collect();
        var k = b.getAttribute('data-step');
        var delta = { 'h+': 60, 'h-': -60, 'm+': 5, 'm-': -5 }[k];
        s.v.minutes = Math.max(5, Math.min(600, s.v.minutes + delta));
        saveDraft();
        renderEntrySheet();
        var again = $('sheet').querySelector('[data-step="' + k + '"]');
        if (again) again.focus();
      });
    });
    var inter = form.querySelector('[name="interactive"]');
    inter.addEventListener('change', function () { collect(); saveDraft(); renderEntrySheet(inter.checked ? 'with_whom' : null); });
    var goalSel = form.querySelector('[name="goal_id"]');
    if (goalSel) goalSel.addEventListener('change', function () { collect(); saveDraft(); renderEntrySheet(goalSel.value ? null : 'learning_goal'); });

    form.addEventListener('input', function () { collect(); saveDraft(); checkPII(); });
    form.addEventListener('submit', function (e) { e.preventDefault(); saveEntry(); });

    var del = el.querySelector('[data-delete]');
    if (del) del.addEventListener('click', function () { collect(); s.confirmDelete = true; renderEntrySheet(); });
    var no = el.querySelector('[data-delete-no]');
    if (no) no.addEventListener('click', function () { s.confirmDelete = false; renderEntrySheet(); });
    var yes = el.querySelector('[data-delete-yes]');
    if (yes) yes.addEventListener('click', deleteEntry);
  }

  /* Form → st.sheet.v */
  function collect() {
    var form = $('entry-form'), v = st.sheet.v;
    ['title', 'summary', 'date', 'with_whom', 'learning_goal', 'reflection_learned', 'reflection_practice', 'reflection_next', 'goal_id'].forEach(function (n) {
      var f = form.querySelector('[name="' + n + '"]');
      if (f) v[n] = f.value;
    });
    v.interactive = form.querySelector('[name="interactive"]').checked;
  }

  function saveDraft() {
    var s = st.sheet;
    if (s && s.type === 'entry') writeDraft({ id: s.id || null, v: s.v });
  }

  function checkPII() {
    var form = $('entry-form') || $('paper-form') || $('episode-form') || $('quiz-form');
    if (!form) return;
    var text = Array.prototype.map.call(form.querySelectorAll('input:not([type]), input[name], textarea'), function (f) {
      return f.type === 'date' || f.type === 'checkbox' ? '' : f.value;
    }).join('\n');
    $('pii-warn').hidden = !PII.some(function (re) { return re.test(text); });
  }

  function saveEntry() {
    var s = st.sheet;
    collect();
    var v = s.v;
    if (!v.activity_type) {
      s.error = 'Pick what kind of activity it was.';
      renderEntrySheet();
      /* Flags any empty required field too; otherwise go to the choices. */
      if (s.check()) { var chip = $('sheet').querySelector('[data-type]'); if (chip) chip.focus(); }
      return;
    }
    if (!s.check()) return;

    var goal = v.goal_id ? st.goals.filter(function (g) { return g.id === v.goal_id; })[0] : null;
    var body = {
      activity_type: v.activity_type, title: v.title, summary: v.summary, date: v.date, minutes: v.minutes,
      interactive: !!v.interactive, with_whom: v.interactive ? v.with_whom : null,
      goal_id: v.goal_id || null, learning_goal: goal ? goal.text : v.learning_goal,
      reflection_learned: v.reflection_learned, reflection_practice: v.reflection_practice, reflection_next: v.reflection_next,
      counts_for: countsForBody(v)
    };
    if (!s.id) body.kind = 'manual';
    s.saving = true; s.error = '';
    renderEntrySheet();
    api(s.id ? '/api/entries/' + encodeURIComponent(s.id) : '/api/entries', { method: s.id ? 'PATCH' : 'POST', body: body })
      .then(function (saved) {
        clearDraft();
        closeSheet(false);
        /* A date change can move it to another year: jump there. */
        if (saved.cpd_year !== st.year) { st.year = saved.cpd_year; st.summary = st.entries = st.goals = null; return loadYear(); }
        return loadYear();
      })
      .catch(function (err) {
        if (!st.sheet) return;
        s.saving = false;
        s.error = err.status === 401 ? w('You’ve been signed out. Your draft is kept — sign in again and reopen Add PD.', 'You’ve been signed out. Your draft is kept: sign in again and reopen Add CPD.') : err.message;
        renderEntrySheet();
        if (err.status === 401) render();
      });
  }

  function deleteEntry() {
    var s = st.sheet;
    api('/api/entries/' + encodeURIComponent(s.id), { method: 'DELETE' })
      .then(function () { closeSheet(false); return loadYear(); })
      .catch(function (err) { s.error = err.message; s.confirmDelete = false; renderEntrySheet(); });
  }

  /* ── paper diary: "Log PD" on paper cards (plan phase 2) ── */

  /* Typical reading time for the whole paper, by study type: an estimate
     to start the stepper from, not a rule. Summary + abstract is 10 min. */
  var READ_SUMMARY = 10;
  var READ_MINUTES = {
    'Case series': 20, 'Guideline / statement': 20, 'Other': 20,
    'RCT': 30, 'Cohort': 30, 'Registry': 30, 'Case-control': 30, 'Cross-sectional': 30,
    'Qualitative': 30, 'Simulation': 30, 'Modelling': 30,
    'Systematic review': 45
  };
  var READ_MAX = 180;

  function fullMinutes(p) { return (p && READ_MINUTES[p.studyType]) || 30; }

  function loadLogged() {
    if (!st.user) return Promise.resolve();
    return api('/api/entries?paper_ids=1').then(function (r) {
      var map = {};
      r.papers.forEach(function (x) { (map[x.paper_id] = map[x.paper_id] || []).push(x); });
      st.logged = map;
      PP.renderPapers();
    }).catch(function () {});
  }

  function dropLogged() {
    if (!st.logged) return;
    st.logged = null;
    PP.renderPapers();
  }

  /* The reading entry first: that's the one the card's button opens. */
  function loggedFor(paperId) {
    var list = (st.logged && st.logged[paperId]) || [];
    return list.slice().sort(function (a, b) { return (a.activity_type === 'reading' ? 0 : 1) - (b.activity_type === 'reading' ? 0 : 1); });
  }

  /* The card button, after Save (app.js footHTML). */
  function paperActHTML(p) {
    var list = loggedFor(p.id);
    var mins = list.reduce(function (n, x) { return n + x.minutes; }, 0);
    return '<button class="act act-log' + (list.length ? ' is-logged' : '') + '" data-log="' + esc(p.id) + '" type="button"' +
      (list.length ? ' aria-label="Logged as ' + w('PD', 'CPD') + ', ' + esc(dur(mins)) + '. Edit"' : '') + '>' +
      ico('log') + '<span class="lbl">' + (list.length ? 'Logged · ' + esc(dur(mins)) : w('Log PD', 'Log CPD')) + '</span></button>';
  }

  function logPaper(paperId) {
    if (!st.user) { openPaperSignIn(paperId); return; }
    var first = loggedFor(paperId)[0];
    openPaper(paperId, first ? first.id : null);
  }

  function openPaperSignIn(paperId, note) {
    openSheet({ type: 'signin', paperId: paperId }, '');
    var el = $('sheet');
    setHTML(el, '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head"><h2 id="sheet-title" class="sr-only">Sign in</h2><span></span>' +
        '<button class="icon-btn" data-close type="button" aria-label="Close">' + ico('plus', 'rot45') + '</button></div>' +
      (note ? '<p class="notice notice-warn" role="alert">' + esc(note) + '</p>' : '') +
      (!st.checked ? loadingHTML() : st.apiDown ? downHTML() : signInHTML(w('Log this paper toward your 30 CPD hours', 'Log this paper toward your CPD hours'), '#paper=' + encodeURIComponent(paperId))));
    el.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeSheet(true); }); });
    el.querySelectorAll('.btn-provider').forEach(function (a) {
      a.addEventListener('click', function () { try { sessionStorage.setItem(RESUME_KEY, paperId); } catch (e) {} });
    });
  }

  /* Back from sign-in: reopen the paper sheet once both the user and
     papers.json are loaded (either can arrive first). */
  function resumePaper() {
    var id;
    try { id = sessionStorage.getItem(RESUME_KEY); } catch (e) { return; }
    if (!id || !st.user || !PP.hasData()) return;
    try { sessionStorage.removeItem(RESUME_KEY); } catch (e) {}
    if (!st.logged) {
      loadLogged().then(function () { logPaper(id); });
      return;
    }
    logPaper(id);
  }

  function readPaperDraft(paperId) {
    try { return JSON.parse(sessionStorage.getItem(PAPER_DRAFT_KEY + paperId) || 'null'); } catch (e) { return null; }
  }
  function writePaperDraft(paperId, d) {
    try { sessionStorage.setItem(PAPER_DRAFT_KEY + paperId, JSON.stringify(d)); } catch (e) {}
  }
  function clearPaperDraft(paperId) {
    try { sessionStorage.removeItem(PAPER_DRAFT_KEY + paperId); } catch (e) {}
  }

  /* The year's goals for the dropdown (the CPD tab may be showing another year). */
  function goalsFor(year) {
    if (st.year === year && st.goals) return Promise.resolve(st.goals);
    return api('/api/goals?year=' + year).then(function (r) { return r.goals; });
  }

  /* entryId null → a new entry. opts.discussed starts it as journal club;
     opts.notice shows a line at the top. */
  function openPaper(paperId, entryId, opts) {
    opts = opts || {};
    var p = PP.paperById(paperId);
    var cached = entryId && st.entries ? st.entries.filter(function (e) { return e.id === entryId; })[0] : null;
    var getEntry = !entryId ? Promise.resolve(null) : cached ? Promise.resolve(cached) : api('/api/entries/' + encodeURIComponent(entryId));
    /* Papers older than the main data file are in the archive (review BC4). */
    if (!p && PP.ensureArchive) {
      getEntry = Promise.all([getEntry, PP.ensureArchive()]).then(function (r) { p = PP.paperById(paperId); return r[0]; });
    }
    openSheet({ type: 'paper', paperId: paperId, loading: true }, '<div class="sheet-grip" aria-hidden="true"></div>' + loadingHTML());
    getEntry.then(function (e) {
      if (!p && !e) throw new Error('That paper is no longer on the dashboard.');
      var date = e ? e.date : todayISO();
      return goalsFor(cpdYear(date)).then(function (goals) { return { e: e, goals: goals }; });
    }).then(function (r) {
      if (!st.sheet || st.sheet.paperId !== paperId) return;
      var e = r.e;
      var draft = readPaperDraft(paperId);
      var restored = !!(draft && (draft.entryId || null) === (entryId || null) && draft.v);
      var v = restored ? draft.v : e ? {
        read: e.minutes === READ_SUMMARY ? 'summary' : e.minutes === fullMinutes(p) ? 'full' : '', minutes: e.minutes, date: e.date, interactive: e.interactive, with_whom: e.with_whom || '',
        learning_goal: e.learning_goal || '', goal_id: e.goal_id || '',
        reflection_learned: e.reflection_learned || '', reflection_practice: e.reflection_practice || '',
        reflection_next: e.reflection_next || '', counts_for: e.counts_for || ''
      } : {
        read: 'summary', minutes: READ_SUMMARY, date: todayISO(), interactive: !!opts.discussed, with_whom: '',
        learning_goal: (p && p.learningGoal) || '', goal_id: '',
        reflection_learned: '', reflection_practice: '', reflection_next: '', counts_for: ''
      };
      if (!restored) clearPaperDraft(paperId);
      st.sheet = {
        type: 'paper', paperId: paperId, entryId: entryId, entry: e, p: p, goals: r.goals,
        v: v, restored: restored, notice: opts.notice || '', error: ''
      };
      renderPaperSheet();
    }).catch(function (err) {
      if (!st.sheet || st.sheet.paperId !== paperId) return;
      if (err.status === 401) { openPaperSignIn(paperId, 'You’ve been signed out. Sign in again to log this paper.'); return; }
      setHTML($('sheet'), '<div class="sheet-grip" aria-hidden="true"></div><p class="notice notice-warn" role="alert">' + esc(err.message) + '</p>' +
        '<div class="sheet-actions"><span class="spacer"></span><button class="btn" data-close type="button">Close</button></div>');
      $('sheet').querySelector('[data-close]').addEventListener('click', function () { closeSheet(true); });
    });
  }

  function paperHeadHTML(s) {
    var p = s.p, e = s.entry;
    var title = (p && (p.shortTitle || p.title)) || (e && e.title) || '';
    var journal = (p && p.journal) || (e && e.paper_journal) || '';
    var doi = (p && p.doi) || (e && e.paper_doi) || '';
    var when = p && p.date ? niceDate(p.date, true) : '';
    return '<div class="paper-sheet-head">' +
      '<span class="panel-kicker panel-kicker-accent">' + (s.entryId ? w('Edit PD', 'Edit CPD') : w('Log PD', 'Log CPD')) + ' · paper' + '</span>' +
      '<h2 id="sheet-title">' + esc(title) + '</h2>' +
      '<p class="paper-sheet-meta">' + esc([journal, when].filter(Boolean).join(' · ')) +
        (doi ? ' · <a href="https://doi.org/' + esc(encodeURIComponent(doi).replace(/%2F/g, '/')) + '" target="_blank" rel="noopener">DOI</a>' : '') +
        (s.entryId && p ? ' · <a href="#paper=' + esc(encodeURIComponent(p.id)) + '" data-close-soft>' + w('Read on the dashboard', 'Read the summary') + '</a>' : '') +
      '</p></div>';
  }

  function renderPaperSheet(focusName) {
    var s = st.sheet, v = s.v, p = s.p;
    var full = fullMinutes(p);
    var lim = dateLimits();
    var others = s.entryId ? loggedFor(s.paperId).filter(function (x) { return x.id !== s.entryId; }) : [];
    var hasDiscussion = others.some(function (x) { return x.activity_type === 'journal_club'; });
    var ph = placeholders(p);

    if (s.done) { renderPaperDone(); return; }

    setHTML($('sheet'), '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head sheet-head-top">' + paperHeadHTML(s) +
        '<button class="icon-btn" data-close type="button" aria-label="Close">' + ico('plus', 'rot45') + '</button></div>' +
      (s.notice ? '<p class="notice">' + esc(s.notice) + '</p>' : '') +
      (s.restored ? '<p class="notice">Draft restored. <button class="link-inline" data-discard type="button">Discard it</button></p>' : '') +
      '<form class="form" id="paper-form" novalidate>' +
        '<fieldset><legend>How did you read it?</legend><div class="chips">' +
          [['summary', 'Summary + abstract', READ_SUMMARY], ['full', 'Full paper', full]].map(function (o) {
            var on = v.read === o[0];
            return '<button class="chip' + (on ? ' is-on' : '') + '" data-read="' + o[0] + '" type="button" aria-pressed="' + on + '">' + o[1] + ' · ' + dur(o[2]) + '</button>';
          }).join('') + '</div></fieldset>' +
        '<div class="form-row">' +
          '<div class="field"><span class="label">Reading time</span><div class="stepper">' +
            '<span class="step"><button type="button" data-pstep="-5" aria-label="5 minutes less"' + (v.minutes <= 5 ? ' disabled' : '') + '>' + ico('minus') + '</button>' +
            '<output aria-live="polite">' + esc(dur(v.minutes)) + '</output>' +
            '<button type="button" data-pstep="5" aria-label="5 minutes more"' + (v.minutes >= READ_MAX ? ' disabled' : '') + '>' + ico('plus') + '</button></span>' +
          '</div></div>' +
          reqField('Date', 'date', '<input type="date" name="date" value="' + esc(v.date) + '" min="' + lim.min + '" max="' + lim.max + '">', dateMsg(lim)) +
        '</div>' +
        w('<p class="hint">Reading time only. Reflection doesn’t count toward the 30 hours.</p>',
          '<p class="hint">Reading time only. Reflecting doesn’t count toward your ' + esc(boardHours()) + '.</p>') +
        countsForHTML(v) +
        '<label class="switch-row"><input type="checkbox" name="interactive" role="switch"' + (v.interactive ? ' checked' : '') + '>' +
          '<span class="switch" aria-hidden="true"></span><span><b>Discussed it with other practitioners?</b>' +
          '<span class="hint">Logs it as journal club' + w(', which counts toward your 8 interactive hours', hasInteractive() ? ', which counts toward your interactive hours' : ', an interactive activity') + '.</span></span></label>' +
        (v.interactive ? reqField('Who with? <span class="opt">roles, not names</span>', 'with_whom', '<input name="with_whom" maxlength="200" enterkeyhint="next" value="' + esc(v.with_whom) + '" placeholder="' + WHO_EG + '">', WHO_MSG) : '') +
        goalBlockHTML(s, p && p.learningGoal) +
        reflectionHTML(v, ph) +
        (s.entryId && !v.interactive && !hasDiscussion
          ? '<p class="fine">Discussed it later at journal club or with your crew? <button class="link-inline" data-log-discussion type="button">Log that separately</button></p>' : '') +
        (s.error ? '<p class="notice notice-warn" role="alert">' + esc(s.error) + '</p>' : '') +
        sheetActionsHTML(s, !!s.entryId) +
      '</form>');

    bindPaperSheet();
    checkPII();
    if (focusName) {
      var f = $('sheet').querySelector('[name="' + focusName + '"]');
      if (f) f.focus();
    }
  }

  /* Static hints from the paper's own fields; no extra LLM call. */
  function placeholders(p) {
    p = p || {};
    var clip = function (t, n) { t = String(t); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t; };
    return {
      learned: p.design ? 'e.g. what a ' + clip(p.design.charAt(0).toLowerCase() + p.design.slice(1), 70) + ' found, and how far you trust it'
        : 'e.g. the main finding, and how far you trust it',
      practice: p.bottomLine ? 'e.g. what a “' + p.bottomLine.toLowerCase() + '” result means for your patients'
        : w('e.g. whether it changes or confirms what you do on scene', 'e.g. whether it changes or confirms what you do in practice'),
      next: p.caveat ? 'e.g. whether the caveat matters where you work: ' + clip(p.caveat.charAt(0).toLowerCase() + p.caveat.slice(1), 80)
        : 'e.g. the full paper, or what your guideline says'
    };
  }

  function bindPaperSheet() {
    var el = $('sheet'), s = st.sheet, form = $('paper-form');
    s.check = bindChecks(form, s.touched || (s.touched = {}));
    el.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeSheet(false); }); });
    el.querySelectorAll('[data-close-soft]').forEach(function (a) { a.addEventListener('click', function () { closeSheet(true); }); });
    var discard = el.querySelector('[data-discard]');
    if (discard) discard.addEventListener('click', function () { clearPaperDraft(s.paperId); closeSheet(false); openPaper(s.paperId, s.entryId); });

    el.querySelectorAll('[data-read]').forEach(function (b) {
      b.addEventListener('click', function () {
        collectPaper();
        s.v.read = b.getAttribute('data-read');
        s.v.minutes = s.v.read === 'full' ? fullMinutes(s.p) : READ_SUMMARY;
        savePaperDraft();
        renderPaperSheet();
      });
    });
    el.querySelectorAll('[data-pstep]').forEach(function (b) {
      b.addEventListener('click', function () {
        collectPaper();
        var d = +b.getAttribute('data-pstep');
        s.v.minutes = Math.max(5, Math.min(READ_MAX, s.v.minutes + d));
        s.v.read = '';
        savePaperDraft();
        renderPaperSheet();
        var again = $('sheet').querySelector('[data-pstep="' + d + '"]');
        if (again && !again.disabled) again.focus();
      });
    });
    var inter = form.querySelector('[name="interactive"]');
    inter.addEventListener('change', function () { collectPaper(); savePaperDraft(); renderPaperSheet(inter.checked ? 'with_whom' : null); });
    bindGoalBlock(s, form, { collect: collectPaper, saveDraft: savePaperDraft, render: renderPaperSheet });
    bindCountsFor(s, { collect: collectPaper, saveDraft: savePaperDraft, render: renderPaperSheet });
    var disc = el.querySelector('[data-log-discussion]');
    if (disc) disc.addEventListener('click', function () { closeSheet(true); openPaper(s.paperId, null, { discussed: true }); });

    form.addEventListener('input', function () { collectPaper(); savePaperDraft(); checkPII(); });
    form.addEventListener('submit', function (e) { e.preventDefault(); savePaper(); });

    bindSheetActions(el, s, { collect: collectPaper, render: renderPaperSheet, remove: deletePaperEntry });
  }

  function collectPaper() {
    var form = $('paper-form'), v = st.sheet.v;
    ['date', 'with_whom', 'learning_goal', 'goal_id', 'reflection_learned', 'reflection_practice', 'reflection_next'].forEach(function (n) {
      var f = form.querySelector('[name="' + n + '"]');
      if (f) v[n] = f.value;
    });
    v.interactive = form.querySelector('[name="interactive"]').checked;
  }

  function savePaperDraft() {
    var s = st.sheet;
    if (s && s.type === 'paper') writePaperDraft(s.paperId, { entryId: s.entryId || null, v: s.v });
  }

  function savePaper() {
    var s = st.sheet;
    collectPaper();
    var v = s.v, p = s.p || {}, e = s.entry;
    if (!s.check()) return;

    var body = {
      activity_type: v.interactive ? 'journal_club' : 'reading',
      date: v.date, minutes: v.minutes, interactive: !!v.interactive, with_whom: v.interactive ? v.with_whom : null,
      learning_goal: v.learning_goal, goal_id: v.goal_id || null,
      reflection_learned: v.reflection_learned, reflection_practice: v.reflection_practice, reflection_next: v.reflection_next,
      counts_for: countsForBody(v)
    };
    /* A non-paper activity type set elsewhere stays as it is. */
    if (e && e.activity_type !== 'reading' && e.activity_type !== 'journal_club') delete body.activity_type;
    if (!s.entryId) {
      /* Evidence snapshot: the portfolio still reads right if the paper
         ever leaves the dashboard. */
      body.kind = 'paper';
      body.paper_id = s.paperId;
      body.title = String(p.title || p.shortTitle || s.paperId).slice(0, 200);
      body.paper_doi = p.doi || null;
      body.paper_journal = p.journal || null;
    }
    s.saving = true; s.error = '';
    renderPaperSheet();
    api(s.entryId ? '/api/entries/' + encodeURIComponent(s.entryId) : '/api/entries', { method: s.entryId ? 'PATCH' : 'POST', body: body })
      .then(function (saved) {
        clearPaperDraft(s.paperId);
        loadLogged();
        if (saved.cpd_year === st.year || !st.entries) loadYear();
        if (st.sheet !== s) return;
        s.saving = false;
        s.done = saved;
        renderPaperDone();
      })
      .catch(function (err) {
        if (st.sheet !== s) return;
        s.saving = false;
        if (err.status === 409 && err.data && err.data.existing_id && !s.entryId) {
          clearPaperDraft(s.paperId);
          openPaper(s.paperId, err.data.existing_id, { notice: 'You’ve already logged this paper' + (v.interactive ? ' as journal club' : '') + '. Here’s that entry.' });
          return;
        }
        if (err.status === 401) { render(); openPaperSignIn(s.paperId, 'You’ve been signed out. Your draft is kept: sign in again to save it.'); return; }
        s.error = err.message;
        renderPaperSheet();
      });
  }

  function renderPaperDone() {
    var s = st.sheet, e = s.done;
    setHTML($('sheet'), '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="paper-done">' +
        '<span class="done-ico">' + ico('check') + '</span>' +
        '<h2 id="sheet-title">' + (s.entryId ? 'Saved' : 'Logged') + ' · ' + esc(dur(e.minutes)) + '</h2>' +
        '<p class="panel-lead">' + (e.complete
          ? 'It counts toward ' + esc(yearLabel(e.cpd_year)) + (e.interactive ? ', including your interactive hours.' : '.')
          : 'Saved. Add a reflection later to complete it. It’s listed under “Needs reflection” ' + w('on your CPD tab', 'in your CPD log') + '.') + '</p>' +
      '</div>' +
      '<div class="sheet-actions"><span class="spacer"></span>' +
        '<button class="btn" data-go-cpd type="button">Open CPD</button>' +
        '<button class="btn btn-primary" data-close type="button" autofocus>Done</button></div>');
    var el = $('sheet');
    el.querySelector('[data-close]').addEventListener('click', function () { closeSheet(true); });
    el.querySelector('[data-close]').focus();
    el.querySelector('[data-go-cpd]').addEventListener('click', function () {
      closeSheet(true);
      if (st.year !== e.cpd_year) { st.year = e.cpd_year; st.summary = st.entries = st.goals = null; loadYear(); }
      PP.setTab('cpd');
    });
  }

  function deletePaperEntry() {
    var s = st.sheet;
    api('/api/entries/' + encodeURIComponent(s.entryId), { method: 'DELETE' })
      .then(function () { closeSheet(false); loadLogged(); return loadYear(); })
      .catch(function (err) { s.error = err.message; s.confirmDelete = false; renderPaperSheet(); });
  }

  /* ── other podcasts: "Log PD" on an episode (plan phase 5) ── */

  /* js/podcasts.js browses data/podcasts/; this logs. A podcast entry is
     always non-interactive media (one per episode); a later discussion is
     a separate manual entry. The entry keeps a snapshot of the podcast
     name, title, release date and link, so it reads right if the episode
     leaves the list. */
  var EP_MAX = 600;

  function epMinutes(ep, half) {
    var whole = ep && ep.durationSec ? Math.ceil(ep.durationSec / 300) * 5 : 30;
    var m = half ? Math.ceil(whole / 10) * 5 : whole;
    return Math.max(5, Math.min(EP_MAX, m));
  }

  function loadLoggedEps() {
    if (!st.user) return Promise.resolve();
    return api('/api/entries?episode_ids=1').then(function (r) {
      var map = {};
      r.episodes.forEach(function (x) { map[x.episode_id] = x; });
      st.loggedEps = map;
      if (PP.podcasts) PP.podcasts.render();
    }).catch(function () {});
  }

  function episodeActHTML(p, ep) {
    var x = st.loggedEps && st.loggedEps[ep.eid];
    return '<button class="act act-log' + (x ? ' is-logged' : '') + '" data-log-ep="' + esc(ep.eid) + '" type="button"' +
      (x ? ' aria-label="Logged as PD, ' + esc(dur(x.minutes)) + '. Edit"' : '') + '>' +
      ico(x ? 'check' : 'log') + '<span class="lbl">' + (x ? 'Logged · ' + esc(dur(x.minutes)) : 'Log PD') + '</span></button>';
  }

  function podcastLogged(podcastId) {
    if (!st.loggedEps) return 0;
    return Object.keys(st.loggedEps).filter(function (k) { return st.loggedEps[k].podcast_id === podcastId; }).length;
  }

  /* The Podcast tab's panel: this registration year's episodes. */
  function podcastStats() {
    if (!st.loggedEps) return null;
    var y = cpdYear(todayISO()), n = 0, min = 0;
    Object.keys(st.loggedEps).forEach(function (k) {
      var x = st.loggedEps[k];
      if (x.cpd_year === y) { n++; min += x.minutes; }
    });
    return { count: n, time: dur(min) };
  }

  function logEpisode(p, ep) {
    if (!st.user) { openEpisodeSignIn(p.id, ep.eid); return; }
    var x = st.loggedEps && st.loggedEps[ep.eid];
    openEpisode(p, ep, x ? x.id : null);
  }

  /* No podcast tab on the Journal Club sites: sign-in returns to the CPD
     view, and the episode sheet reopens from EP_RESUME_KEY. */
  function epHash(podcastId, eid) {
    if (!MAIN) return '#cpd';
    return '#podcasts=' + encodeURIComponent(podcastId) + (eid ? '&ep=' + encodeURIComponent(eid) : '');
  }

  function openEpisodeSignIn(podcastId, eid, note) {
    openSheet({ type: 'signin', eid: eid }, '');
    var el = $('sheet');
    setHTML(el, '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head"><h2 id="sheet-title" class="sr-only">Sign in</h2><span></span>' +
        '<button class="icon-btn" data-close type="button" aria-label="Close">' + ico('plus', 'rot45') + '</button></div>' +
      (note ? '<p class="notice notice-warn" role="alert">' + esc(note) + '</p>' : '') +
      (!st.checked ? loadingHTML() : st.apiDown ? downHTML() : signInHTML(w('Log this episode toward your 30 CPD hours', 'Log this episode toward your CPD hours'), epHash(podcastId, eid))));
    el.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeSheet(true); }); });
    el.querySelectorAll('.btn-provider').forEach(function (a) {
      a.addEventListener('click', function () { try { sessionStorage.setItem(EP_RESUME_KEY, JSON.stringify({ p: podcastId, e: eid })); } catch (e) {} });
    });
  }

  /* Back from sign-in: reopen the episode sheet. */
  function resumeEpisode() {
    var r;
    try { r = JSON.parse(sessionStorage.getItem(EP_RESUME_KEY) || 'null'); } catch (e) { return; }
    if (!r || !st.user || !PODS()) return;
    try { sessionStorage.removeItem(EP_RESUME_KEY); } catch (e) {}
    Promise.all([loadLoggedEps(), PODS().load(r.p)]).then(function (res) {
      var p = res[1];
      var ep = p.episodes.filter(function (x) { return x.eid === r.e; })[0];
      if (ep) logEpisode(p, ep);
    }).catch(function () {});
  }

  function readEpisodeDraft(eid) {
    try { return JSON.parse(sessionStorage.getItem(EPISODE_DRAFT_KEY + eid) || 'null'); } catch (e) { return null; }
  }
  function writeEpisodeDraft(eid, d) {
    try { sessionStorage.setItem(EPISODE_DRAFT_KEY + eid, JSON.stringify(d)); } catch (e) {}
  }
  function clearEpisodeDraft(eid) {
    try { sessionStorage.removeItem(EPISODE_DRAFT_KEY + eid); } catch (e) {}
  }

  /* From the CPD tab: the episode from the public file, or, if it has
     left the list, the entry's own snapshot. */
  function openEpisodeEntry(e) {
    var snap = {
      p: { id: e.podcast_id, name: e.podcast_name || e.podcast_id },
      ep: { eid: e.episode_id, title: e.title, date: e.episode_date, link: e.episode_url, durationSec: null, goal: null, gone: true }
    };
    var load = PODS() ? PODS().load(e.podcast_id) : Promise.reject(new Error('no podcasts.js'));
    load.then(function (p) {
      var ep = p.episodes.filter(function (x) { return x.eid === e.episode_id; })[0];
      return ep ? { p: p, ep: ep } : snap;
    }, function () { return snap; }).then(function (r) { openEpisode(r.p, r.ep, e.id); });
  }

  /* entryId null → a new entry. opts.notice shows a line at the top. */
  function openEpisode(p, ep, entryId, opts) {
    opts = opts || {};
    var cached = entryId && st.entries ? st.entries.filter(function (e) { return e.id === entryId; })[0] : null;
    var getEntry = !entryId ? Promise.resolve(null) : cached ? Promise.resolve(cached) : api('/api/entries/' + encodeURIComponent(entryId));
    openSheet({ type: 'episode', eid: ep.eid, loading: true }, '<div class="sheet-grip" aria-hidden="true"></div>' + loadingHTML());
    getEntry.then(function (e) {
      return goalsFor(cpdYear(e ? e.date : todayISO())).then(function (goals) { return { e: e, goals: goals }; });
    }).then(function (r) {
      if (!st.sheet || st.sheet.eid !== ep.eid) return;
      var e = r.e;
      var draft = readEpisodeDraft(ep.eid);
      var restored = !!(draft && (draft.entryId || null) === (entryId || null) && draft.v);
      var v = restored ? draft.v : e ? {
        listen: e.minutes === epMinutes(ep) && ep.durationSec ? 'whole' : '', minutes: e.minutes, date: e.date,
        learning_goal: e.learning_goal || '', goal_id: e.goal_id || '',
        reflection_learned: e.reflection_learned || '', reflection_practice: e.reflection_practice || '',
        reflection_next: e.reflection_next || '', counts_for: e.counts_for || ''
      } : {
        listen: 'whole', minutes: epMinutes(ep), date: todayISO(),
        learning_goal: ep.goal || '', goal_id: '',
        reflection_learned: '', reflection_practice: '', reflection_next: '', counts_for: ''
      };
      if (!restored) clearEpisodeDraft(ep.eid);
      st.sheet = {
        type: 'episode', eid: ep.eid, p: p, ep: ep, entryId: entryId, entry: e, goals: r.goals,
        v: v, restored: restored, notice: opts.notice || '', error: ''
      };
      renderEpisodeSheet();
    }).catch(function (err) {
      if (!st.sheet || st.sheet.eid !== ep.eid) return;
      if (err.status === 401) { openEpisodeSignIn(p.id, ep.eid, 'You’ve been signed out. Sign in again to log this episode.'); return; }
      setHTML($('sheet'), '<div class="sheet-grip" aria-hidden="true"></div><p class="notice notice-warn" role="alert">' + esc(err.message) + '</p>' +
        '<div class="sheet-actions"><span class="spacer"></span><button class="btn" data-close type="button">Close</button></div>');
      $('sheet').querySelector('[data-close]').addEventListener('click', function () { closeSheet(true); });
    });
  }

  function episodeHeadHTML(s) {
    var p = s.p, ep = s.ep;
    var meta = [p.name, ep.date ? 'released ' + niceDate(ep.date, true) : '', ep.durationSec ? dur(Math.round(ep.durationSec / 60)) : '']
      .filter(Boolean).join(' · ');
    return '<div class="paper-sheet-head">' +
      '<span class="panel-kicker panel-kicker-accent">' + (s.entryId ? w('Edit PD', 'Edit CPD') : w('Log PD', 'Log CPD')) + ' · podcast' + '</span>' +
      '<h2 id="sheet-title">' + esc(ep.title) + '</h2>' +
      '<p class="paper-sheet-meta">' + esc(meta) +
        ((MAIN ? ep.link : /^https:\/\//.test(ep.link || '')) ? ' · <a href="' + esc(ep.link) + '" target="_blank" rel="noopener">Episode page ↗</a>' : '') +
        (MAIN && s.entryId && !ep.gone ? ' · <a href="' + esc(epHash(p.id, ep.eid)) + '" data-close-soft>Open in the list</a>' : '') +
      '</p></div>';
  }

  /* Static hints from the episode title; no extra LLM call. "Pupillary
     Reflex; Roadside to Resus" → "pupillary reflex". Dated titles
     ("October 2026; papers of the month") get general hints. */
  function episodePlaceholders(ep) {
    var t = String(ep.title || '').split(/;|:| [-–—] /)[0].trim();
    var topic = /\d|papers of the month|episode|\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(t) || t.length > 60
      ? '' : t.charAt(0) + t.slice(1).toLowerCase();
    topic = topic.charAt(0).toLowerCase() + topic.slice(1);
    return {
      learned: topic ? 'e.g. the key points on ' + topic + ', and how far you trust them' : 'e.g. the one or two points that stood out, and how far you trust them',
      practice: topic ? 'e.g. what you’ll do differently with ' + topic : w('e.g. whether it changes or confirms what you do on scene', 'e.g. whether it changes or confirms what you do in practice'),
      next: 'e.g. the papers behind it, or what your guideline says'
    };
  }

  function renderEpisodeSheet(focusName) {
    var s = st.sheet, v = s.v, ep = s.ep;
    if (s.done) { renderPaperDone(); return; }
    var lim = dateLimits();
    var chips = ep.durationSec ? [['whole', 'Whole episode', epMinutes(ep)], ['half', 'Half', epMinutes(ep, true)]] : [];

    setHTML($('sheet'), '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head sheet-head-top">' + episodeHeadHTML(s) +
        '<button class="icon-btn" data-close type="button" aria-label="Close">' + ico('plus', 'rot45') + '</button></div>' +
      (s.notice ? '<p class="notice">' + esc(s.notice) + '</p>' : '') +
      (s.restored ? '<p class="notice">Draft restored. <button class="link-inline" data-discard type="button">Discard it</button></p>' : '') +
      '<form class="form" id="episode-form" novalidate>' +
        (chips.length ? '<fieldset><legend>How much did you listen to?</legend><div class="chips">' +
          chips.map(function (o) {
            var on = v.listen === o[0];
            return '<button class="chip' + (on ? ' is-on' : '') + '" data-listen="' + o[0] + '" type="button" aria-pressed="' + on + '">' + o[1] + ' · ' + dur(o[2]) + '</button>';
          }).join('') + '</div></fieldset>' : '') +
        '<div class="form-row">' +
          '<div class="field"><span class="label">Listening time</span><div class="stepper">' +
            '<span class="step"><button type="button" data-estep="-5" aria-label="5 minutes less"' + (v.minutes <= 5 ? ' disabled' : '') + '>' + ico('minus') + '</button>' +
            '<output aria-live="polite">' + esc(dur(v.minutes)) + '</output>' +
            '<button type="button" data-estep="5" aria-label="5 minutes more"' + (v.minutes >= EP_MAX ? ' disabled' : '') + '>' + ico('plus') + '</button></span>' +
          '</div></div>' +
          reqField('Date listened', 'date', '<input type="date" name="date" value="' + esc(v.date) + '" min="' + lim.min + '" max="' + lim.max + '">', dateMsg(lim)) +
        '</div>' +
        w('<p class="hint">Count the time you actually listened. Reflection doesn’t count toward the 30 hours.</p>',
          '<p class="hint">Count the time you actually listened. Reflecting doesn’t count toward your ' + esc(boardHours()) + '.</p>') +
        countsForHTML(v) +
        '<p class="fine">Discussed it with colleagues afterwards? <button class="link-inline" data-log-discussion type="button">Log that separately</button> as journal club or a case review.</p>' +
        goalBlockHTML(s, ep.goal) +
        reflectionHTML(v, episodePlaceholders(ep)) +
        (s.error ? '<p class="notice notice-warn" role="alert">' + esc(s.error) + '</p>' : '') +
        sheetActionsHTML(s, !!s.entryId) +
      '</form>');

    bindEpisodeSheet();
    checkPII();
    if (focusName) {
      var f = $('sheet').querySelector('[name="' + focusName + '"]');
      if (f) f.focus();
    }
  }

  function bindEpisodeSheet() {
    var el = $('sheet'), s = st.sheet, form = $('episode-form');
    s.check = bindChecks(form, s.touched || (s.touched = {}));
    el.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeSheet(false); }); });
    el.querySelectorAll('[data-close-soft]').forEach(function (a) { a.addEventListener('click', function () { closeSheet(true); }); });
    var discard = el.querySelector('[data-discard]');
    if (discard) discard.addEventListener('click', function () { clearEpisodeDraft(s.eid); closeSheet(false); openEpisode(s.p, s.ep, s.entryId); });

    el.querySelectorAll('[data-listen]').forEach(function (b) {
      b.addEventListener('click', function () {
        collectEpisode();
        s.v.listen = b.getAttribute('data-listen');
        s.v.minutes = epMinutes(s.ep, s.v.listen === 'half');
        saveEpisodeDraft();
        renderEpisodeSheet();
      });
    });
    el.querySelectorAll('[data-estep]').forEach(function (b) {
      b.addEventListener('click', function () {
        collectEpisode();
        var d = +b.getAttribute('data-estep');
        s.v.minutes = Math.max(5, Math.min(EP_MAX, s.v.minutes + d));
        s.v.listen = '';
        saveEpisodeDraft();
        renderEpisodeSheet();
        var again = $('sheet').querySelector('[data-estep="' + d + '"]');
        if (again && !again.disabled) again.focus();
      });
    });
    bindGoalBlock(s, form, { collect: collectEpisode, saveDraft: saveEpisodeDraft, render: renderEpisodeSheet });
    bindCountsFor(s, { collect: collectEpisode, saveDraft: saveEpisodeDraft, render: renderEpisodeSheet });
    var disc = el.querySelector('[data-log-discussion]');
    if (disc) disc.addEventListener('click', function () {
      collectEpisode();
      saveEpisodeDraft();
      closeSheet(true);
      openEntry(null, { activity_type: 'journal_club', interactive: true, title: ('Discussion: ' + s.ep.title).slice(0, 200) });
    });

    form.addEventListener('input', function () { collectEpisode(); saveEpisodeDraft(); checkPII(); });
    form.addEventListener('submit', function (e) { e.preventDefault(); saveEpisode(); });
    bindSheetActions(el, s, { collect: collectEpisode, render: renderEpisodeSheet, remove: deleteEpisodeEntry });
  }

  function collectEpisode() {
    var form = $('episode-form'), v = st.sheet.v;
    ['date', 'learning_goal', 'goal_id', 'reflection_learned', 'reflection_practice', 'reflection_next'].forEach(function (n) {
      var f = form.querySelector('[name="' + n + '"]');
      if (f) v[n] = f.value;
    });
  }

  function saveEpisodeDraft() {
    var s = st.sheet;
    if (s && s.type === 'episode') writeEpisodeDraft(s.eid, { entryId: s.entryId || null, v: s.v });
  }

  function saveEpisode() {
    var s = st.sheet;
    collectEpisode();
    var v = s.v, p = s.p, ep = s.ep;
    if (!s.check()) return;
    var body = {
      activity_type: 'media', interactive: false,
      date: v.date, minutes: v.minutes,
      learning_goal: v.learning_goal, goal_id: v.goal_id || null,
      reflection_learned: v.reflection_learned, reflection_practice: v.reflection_practice, reflection_next: v.reflection_next,
      counts_for: countsForBody(v)
    };
    if (!s.entryId) {
      body.kind = 'podcast';
      body.podcast_id = p.id;
      body.episode_id = ep.eid;
      body.title = String(ep.title || '').slice(0, 200);
      body.podcast_name = p.name || null;
      body.episode_url = ep.link || null;
      body.episode_date = ep.date || null;
    }
    s.saving = true; s.error = '';
    renderEpisodeSheet();
    api(s.entryId ? '/api/entries/' + encodeURIComponent(s.entryId) : '/api/entries', { method: s.entryId ? 'PATCH' : 'POST', body: body })
      .then(function (saved) {
        clearEpisodeDraft(s.eid);
        loadLoggedEps();
        if (saved.cpd_year === st.year || !st.entries) loadYear();
        if (st.sheet !== s) return;
        s.saving = false;
        s.done = saved;
        renderPaperDone();
      })
      .catch(function (err) {
        if (st.sheet !== s) return;
        s.saving = false;
        if (err.status === 409 && err.data && err.data.existing_id && !s.entryId) {
          clearEpisodeDraft(s.eid);
          openEpisode(p, ep, err.data.existing_id, { notice: 'You’ve already logged this episode. Here’s that entry.' });
          return;
        }
        if (err.status === 401) { render(); openEpisodeSignIn(p.id, ep.eid, 'You’ve been signed out. Your draft is kept: sign in again to save it.'); return; }
        s.error = err.message;
        renderEpisodeSheet();
      });
  }

  function deleteEpisodeEntry() {
    var s = st.sheet;
    api('/api/entries/' + encodeURIComponent(s.entryId), { method: 'DELETE' })
      .then(function () { closeSheet(false); loadLoggedEps(); return loadYear(); })
      .catch(function (err) { s.error = err.message; s.confirmDelete = false; renderEpisodeSheet(); });
  }

  /* ── podcast list for the Journal Club sites (data/podcasts/, same files as the main site's) ── */

  /* Built on greg from each listed podcast's public feed (site/podcasts.py).
     A site without the files just offers "Enter by hand". */
  var pods = {
    index: null, files: {},
    cachedIndex: function () { return pods.index; },
    loadIndex: function () {
      if (pods.index) return Promise.resolve(pods.index);
      return fetch('/data/podcasts/index.json?t=' + Date.now(), { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('index.json ' + r.status);
        return r.json();
      }).then(function (d) { pods.index = Array.isArray(d) ? d : []; return pods.index; });
    },
    load: function (id) {
      if (pods.files[id]) return Promise.resolve(pods.files[id]);
      return fetch('/data/podcasts/' + encodeURIComponent(id) + '.json?t=' + Date.now(), { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('That podcast isn’t in the list any more.');
        return r.json();
      }).then(function (p) {
        p.episodes.forEach(function (e) { e._text = fold(e.title + ' ' + (e.notes || '')); });
        pods.files[id] = p;
        return p;
      });
    },
    matches: function (e, q) {
      return fold(q).split(/\s+/).filter(Boolean).every(function (w) { return e._text.indexOf(w) !== -1; });
    }
  };
  /* podcasts.js on the main site, the list above elsewhere. */
  function PODS() { return MAIN ? PP.podcasts : pods; }
  function fold(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

  /* ── Add PD: podcast episode or other activity (plan phase 5, D4) ── */

  /* step: 'choose' (the Add button), 'podcast' (pick from list / by hand),
     'pick' (the inline podcast + episode search). */
  function openAdd(step) {
    if (!st.user) return;   /* the CPD tab shows the sign-in panel */
    if (!st.goals) { loadYear().then(function () { if (st.goals) openAdd(step); }); return; }
    openSheet({ type: 'add', step: step || 'choose', q: '', podcast: null }, '');
    renderAddSheet();
  }

  function addOption(key, title, sub) {
    return '<button class="menu-item" data-add="' + key + '" type="button">' +
      '<span class="menu-text"><span class="menu-title">' + esc(title) + '</span><span class="menu-sub">' + esc(sub) + '</span></span>' +
      ico('chev-right', 'menu-chev') + '</button>';
  }

  function renderAddSheet() {
    var s = st.sheet, el = $('sheet');
    var head = function (title) {
      return '<div class="sheet-grip" aria-hidden="true"></div>' +
        '<div class="sheet-head"><h2 id="sheet-title">' + esc(title) + '</h2>' +
        '<button class="icon-btn" data-close type="button" aria-label="Close">' + ico('plus', 'rot45') + '</button></div>';
    };
    if (s.step === 'choose') {
      setHTML(el, head(w('Add PD', 'Add CPD')) + '<nav class="menu-list" aria-label="' + w('Kind of PD', 'Kind of CPD') + '">' +
        addOption('podcast', 'Podcast episode', MAIN || podcastNames() ? 'From our list, or enter one by hand' : 'Any podcast or video') +
        addOption('other', 'Other activity', w('Journal club, sim, course, case review…', 'Course, in-service, conference, journal club, supervision…')) + '</nav>');
    } else if (s.step === 'podcast') {
      setHTML(el, head('Podcast episode') + '<nav class="menu-list" aria-label="Find the episode">' +
        addOption('pick', 'Pick from our list', podcastNames() || w('Emergency and prehospital podcasts', 'Podcasts for ' + (SITE.cpd.audience || 'clinicians'))) +
        addOption('hand', 'Enter by hand', 'Any other podcast or video') + '</nav>');
    } else {
      renderPicker(el, head);
      return;
    }
    bindAddSheet(el);
  }

  /* "The Resus Room" for one or two listed podcasts; a count once the list is long. */
  function podcastNames() {
    var lib = PODS();
    var idx = lib && lib.cachedIndex ? lib.cachedIndex() : null;
    if (!idx || !idx.length) return '';
    return idx.length <= 2 ? idx.map(function (p) { return p.name; }).join(' or ')
      : idx.length + w(' emergency and prehospital podcasts', ' podcasts for ' + (SITE.cpd.audience || 'clinicians'));
  }

  function bindAddSheet(el) {
    var s = st.sheet;
    el.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeSheet(true); }); });
    el.querySelectorAll('[data-add]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-add');
        if (k.indexOf('pod:') === 0) return;   /* renderPicker binds these */
        if (k === 'other') { closeSheet(true); openEntry(null); return; }
        if (k === 'hand') { closeSheet(true); openEntry(null, { activity_type: 'media' }); return; }
        /* No list on this site: "Podcast episode" goes straight to the form. */
        if (!MAIN && k === 'podcast' && pods.index && !pods.index.length) { closeSheet(true); openEntry(null, { activity_type: 'media' }); return; }
        s.step = k;
        renderAddSheet();
      });
    });
  }

  /* The same data as #podcasts, inside the sheet so the reader stays on
     the CPD tab. One podcast in the list → straight to its episodes. */
  function renderPicker(el, head) {
    var s = st.sheet;
    if (!PODS()) { setHTML(el, head('Pick an episode') + '<p class="empty">The podcast list isn’t available right now.</p>'); bindAddSheet(el); return; }
    if (!s.index) {
      setHTML(el, head('Pick an episode') + loadingHTML());
      bindAddSheet(el);
      PODS().loadIndex().then(function (idx) {
        if (st.sheet !== s) return;
        s.index = idx;
        if (idx.length === 1) return PODS().load(idx[0].id).then(function (p) { s.podcast = p; });
      }).catch(function () { s.index = []; }).then(function () { if (st.sheet === s) renderAddSheet(); });
      return;
    }
    if (!s.podcast) {
      setHTML(el, head('Which podcast?') + (s.index.length ? '<nav class="menu-list">' + s.index.map(function (p) {
        return addOption('pod:' + p.id, p.name, p.focus || '');
      }).join('') + '</nav>' : '<p class="empty">The podcast list isn’t available right now.</p>'));
      bindAddSheet(el);
      el.querySelectorAll('[data-add^="pod:"]').forEach(function (b) {
        b.addEventListener('click', function () {
          PODS().load(b.getAttribute('data-add').slice(4)).then(function (p) {
            if (st.sheet !== s) return;
            s.podcast = p;
            renderAddSheet();
          });
        });
      });
      return;
    }
    var p = s.podcast;
    setHTML(el, head(p.name) +
      '<label class="label pick-label" for="pick-q">Search episodes</label>' +
      '<div class="search-wrap pods-search">' + ico('search', 'search-ico') +
        '<input id="pick-q" type="search" enterkeyhint="search" placeholder="' + w('e.g. pupils', 'Search titles and notes') + '" value="' + esc(s.q) + '" autocomplete="off" autofocus>' +
      '</div>' +
      '<div class="pick-list" id="pick-list"></div>' +
      '<p class="fine">Not there? <button class="link-inline" data-add="hand" type="button">Enter it by hand</button></p>');
    bindAddSheet(el);
    var q = $('pick-q'), t = null;
    q.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { s.q = q.value; renderPickList(); }, 150); });
    renderPickList();
    q.focus();
  }

  function renderPickList() {
    var s = st.sheet, p = s.podcast, box = $('pick-list');
    if (!box) return;
    var list = p.episodes.filter(function (e) { return !s.q || PODS().matches(e, s.q); }).slice(0, 25);
    setHTML(box, list.length ? list.map(function (e) {
      var x = st.loggedEps && st.loggedEps[e.eid];
      return '<button class="pick-row" data-pick="' + esc(e.eid) + '" type="button">' +
        '<span class="ep-date">' + esc(niceDate(e.date, true)) + (e.durationSec ? ' · ' + esc(dur(Math.round(e.durationSec / 60))) : '') +
          (x ? ' · <span class="pods-logged">' + ico('check') + 'Logged</span>' : '') + '</span>' +
        '<span class="pick-title">' + esc(e.title) + '</span></button>';
    }).join('') : '<p class="empty">No episodes match.</p>');
    box.querySelectorAll('[data-pick]').forEach(function (b) {
      b.addEventListener('click', function () {
        var ep = p.episodes.filter(function (e) { return e.eid === b.getAttribute('data-pick'); })[0];
        closeSheet(true);
        logEpisode(p, ep);
      });
    });
  }

  /* ── shared pieces of the Log PD sheets (paper, episode) ── */

  /* Same bounds as the API: from the start of a registration year six years ago to tomorrow. */
  function dateLimits() {
    return { min: (+todayISO().slice(0, 4) - 6) + '-' + pad(BOARD.year_start_month || 12) + '-01', max: addDays(todayISO(), 1) };
  }

  /* Learning goal: pre-filled suggestion (tagged while unchanged), a link
     to one of the year's goals, and "Save as a goal". s.goals holds the
     goals of the entry date's year. */
  function goalBlockHTML(s, suggestion) {
    var v = s.v;
    var suggested = suggestion && v.learning_goal.trim() === suggestion;
    var activeGoals = s.goals.filter(function (g) { return g.status === 'active' || g.id === v.goal_id; });
    var linked = v.goal_id ? activeGoals.filter(function (g) { return g.id === v.goal_id; })[0] : null;
    var canSaveGoal = v.learning_goal.trim() && !activeGoals.some(function (g) { return g.text.trim() === v.learning_goal.trim(); });
    return '<fieldset><legend><label for="f-learning_goal">Learning goal</label>' + (suggested ? ' <span class="pill pill-inter">Suggested</span>' : '') + '</legend>' +
      '<textarea name="learning_goal" id="f-learning_goal" rows="2" maxlength="4000" placeholder="What did you want to get better at?">' + esc(v.learning_goal) + '</textarea>' +
      (activeGoals.length ? '<label class="field"><span class="label">Link to one of my goals <span class="opt">optional</span></span>' +
        '<select name="goal_id"><option value="">None</option>' + activeGoals.map(function (g) {
          return '<option value="' + esc(g.id) + '"' + (g.id === v.goal_id ? ' selected' : '') + '>' + esc(g.text) + '</option>';
        }).join('') + '</select></label>' : '') +
      (canSaveGoal && !linked ? '<button class="link-btn" data-save-goal type="button"' + (s.savingGoal ? ' disabled' : '') + '>' + ico('plus') + 'Save as a goal for ' + esc(yearLabel(cpdYear(v.date))) + '</button>' : '') +
      '</fieldset>';
  }

  /* The three reflection prompts, with static placeholder hints. */
  function reflectionHTML(v, ph) {
    return '<fieldset><legend>Reflection <span class="opt">needed for a complete entry</span></legend>' +
        field('What did I learn?', '<textarea name="reflection_learned" rows="3" maxlength="4000" placeholder="' + esc(ph.learned) + '">' + esc(v.reflection_learned) + '</textarea>') +
        field('How will this change or confirm my practice?', '<textarea name="reflection_practice" rows="3" maxlength="4000" placeholder="' + esc(ph.practice) + '">' + esc(v.reflection_practice) + '</textarea>') +
        field('Anything to follow up? <span class="opt">optional</span>', '<textarea name="reflection_next" rows="2" maxlength="4000" placeholder="' + esc(ph.next) + '">' + esc(v.reflection_next) + '</textarea>') +
      '</fieldset>' +
      '<p class="notice notice-warn" id="pii-warn" hidden>That looks like it might identify a patient (a name, date of birth or record number). Please remove it.</p>' +
      '<p class="fine">Don’t include patient-identifying details.</p>';
  }

  function sheetActionsHTML(s, existing) {
    return '<div class="sheet-actions">' +
      (existing ? (s.confirmDelete
        ? '<button class="btn btn-danger" data-delete-yes type="button">Delete this entry</button><button class="btn" data-delete-no type="button">Keep</button>'
        : '<button class="btn btn-quiet" data-delete type="button">Delete</button>') : '') +
      (s.confirmDelete ? '' :
        '<span class="spacer"></span>' +
        '<button class="btn" data-close type="button">Cancel</button>' +
        '<button class="btn btn-primary" type="submit"' + (s.saving ? ' disabled' : '') + '>' + (s.saving ? 'Saving…' : 'Save') + '</button>') +
      '</div>';
  }

  /* ctl: { collect, saveDraft, render } for the sheet in st.sheet === s. */
  function bindGoalBlock(s, form, ctl) {
    var goalSel = form.querySelector('[name="goal_id"]');
    if (goalSel) goalSel.addEventListener('change', function () { ctl.collect(); ctl.saveDraft(); ctl.render(); });
    var date = form.querySelector('[name="date"]');
    date.addEventListener('change', function () {
      /* A date in another registration year: that year's goals. */
      ctl.collect();
      var y = cpdYear(s.v.date || todayISO());
      goalsFor(y).then(function (g) {
        if (st.sheet !== s) return;
        s.goals = g;
        if (s.v.goal_id && !g.some(function (x) { return x.id === s.v.goal_id; })) s.v.goal_id = '';
        ctl.render();
      }).catch(function () {});
    });
    var saveGoal = form.querySelector('[data-save-goal]');
    if (saveGoal) saveGoal.addEventListener('click', function () {
      ctl.collect();
      s.savingGoal = true;
      ctl.render();
      var year = cpdYear(s.v.date || todayISO());
      api('/api/goals', { method: 'POST', body: { text: s.v.learning_goal.trim().slice(0, 300), cpd_year: year } }).then(function (g) {
        s.savingGoal = false;
        s.goals = s.goals.concat([g]);
        if (st.year === year && st.goals && st.goals !== s.goals) st.goals = st.goals.concat([g]);
        s.v.goal_id = g.id;
        ctl.saveDraft();
        if (st.sheet === s) ctl.render();
      }).catch(function (err) {
        s.savingGoal = false;
        s.error = err.message;
        if (st.sheet === s) ctl.render();
      });
    });
  }

  /* ctl: { collect, render, remove } */
  function bindSheetActions(el, s, ctl) {
    var del = el.querySelector('[data-delete]');
    if (del) del.addEventListener('click', function () { ctl.collect(); s.confirmDelete = true; ctl.render(); });
    var no = el.querySelector('[data-delete-no]');
    if (no) no.addEventListener('click', function () { s.confirmDelete = false; ctl.render(); });
    var yes = el.querySelector('[data-delete-yes]');
    if (yes) yes.addEventListener('click', ctl.remove);
  }

  /* ── goal sheet ─────────────────────────────────────── */

  function openGoal(id) {
    var g = id ? st.goals.filter(function (x) { return x.id === id; })[0] : null;
    openSheet({ type: 'goal', id: id, text: g ? g.text : '', status: g ? g.status : 'active', error: '' }, '');
    renderGoalSheet();
  }

  function renderGoalSheet() {
    var s = st.sheet;
    var statuses = [['active', 'Active'], ['met', 'Met'], ['dropped', 'Dropped']];
    setHTML($('sheet'), '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head"><h2 id="sheet-title">' + (s.id ? 'Learning goal' : 'New learning goal') + '</h2>' +
        '<button class="icon-btn" data-close type="button" aria-label="Close">' + ico('plus', 'rot45') + '</button></div>' +
      '<form class="form" id="goal-form" novalidate>' +
        reqField('Goal for ' + esc(yearLabel(st.year)), 'text', '<textarea name="text" rows="3" maxlength="300" autofocus placeholder="' + w('e.g. Get confident reading paediatric ECGs', 'e.g. Update how I assess falls risk') + '">' + esc(s.text) + '</textarea>', 'Write the goal first.') +
        '<p class="hint">Think about gaps in your practice, your patients’ needs, new evidence, or what your ' + w('service', 'workplace') + ' is focusing on.</p>' +
        (s.id ? '<fieldset><legend>Status</legend><div class="chips">' + statuses.map(function (x) {
          var on = s.status === x[0];
          return '<button class="chip' + (on ? ' is-on' : '') + '" data-status="' + x[0] + '" type="button" aria-pressed="' + on + '">' + x[1] + '</button>';
        }).join('') + '</div></fieldset>' : '') +
        (s.error ? '<p class="notice notice-warn" role="alert">' + esc(s.error) + '</p>' : '') +
        '<div class="sheet-actions">' +
          (s.id ? (s.confirmDelete
            ? '<button class="btn btn-danger" data-delete-yes type="button">Delete goal</button><button class="btn" data-delete-no type="button">Keep</button>'
            : '<button class="btn btn-quiet" data-delete type="button">Delete</button>') : '') +
          (s.confirmDelete ? '' :
            '<span class="spacer"></span>' +
            '<button class="btn" data-close type="button">Cancel</button>' +
            '<button class="btn btn-primary" type="submit">Save</button>') +
        '</div>' +
      '</form>');

    var el = $('sheet'), form = $('goal-form');
    var check = bindChecks(form, s.touched || (s.touched = {}));
    var text = form.querySelector('[name="text"]');
    text.addEventListener('input', function () { s.text = text.value; });
    el.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeSheet(false); }); });
    el.querySelectorAll('[data-status]').forEach(function (b) {
      b.addEventListener('click', function () { s.status = b.getAttribute('data-status'); renderGoalSheet(); });
    });
    var del = el.querySelector('[data-delete]');
    if (del) del.addEventListener('click', function () { s.confirmDelete = true; renderGoalSheet(); });
    var no = el.querySelector('[data-delete-no]');
    if (no) no.addEventListener('click', function () { s.confirmDelete = false; renderGoalSheet(); });
    var yes = el.querySelector('[data-delete-yes]');
    if (yes) yes.addEventListener('click', function () {
      api('/api/goals/' + encodeURIComponent(s.id), { method: 'DELETE' })
        .then(function () { closeSheet(false); return loadYear(); })
        .catch(function (err) { s.error = err.message; renderGoalSheet(); });
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!check()) return;
      var req = s.id
        ? api('/api/goals/' + encodeURIComponent(s.id), { method: 'PATCH', body: { text: s.text, status: s.status } })
        : api('/api/goals', { method: 'POST', body: { text: s.text, cpd_year: st.year } });
      req.then(function () { closeSheet(false); return loadYear(); })
        .catch(function (err) { s.error = err.message; renderGoalSheet(); });
    });
  }

  /* ── PD quiz (plan phase 3) ─────────────────────────── */

  /* greg publishes a quiz with each PD brief: data/quizzes/<id>.json
     (answers included; it's self-directed CPD) and data/quizzes/index.json.
     Anyone can take it. Signed in, the attempt is logged as CPD once; the
     API grades from the same file. A run (answers, time, the log form) is
     kept in sessionStorage so it survives the sign-in round trip. */
  var QUIZ_KEY = 'pp:quiz:';   /* + quiz id */
  /* Finished results on this device, { quiz id: { score, total, date } }:
     a signed-out reader's result survives closing the browser. A logged
     attempt from the CPD tracker wins over it. */
  var RESULTS_KEY = 'pp:quiz-results';
  var QUIZ_MIN = 5, QUIZ_MAX = 60;
  var SEGMENT_MAX = 900;       /* one timing stretch counts at most 15 min (a sleeping laptop) */
  var LETTERS = 'ABCD';

  var qz = {
    index: null,      /* [{ id, span, count, est_minutes }], newest first */
    quizzes: {},      /* id → quiz */
    attempts: null,   /* quiz_id → { score, total, entry_id }, signed in only */
    id: null,         /* quiz on screen, or 'all' for the list */
    error: '',
    run: null,        /* { id, pos (-1 = intro), answers, seconds, done, v (log form), saving, error, saved } */
    goals: null,
    clock: null       /* performance.now() when the current timing stretch began */
  };

  function loadQuizIndex() {
    return fetch('data/quizzes/index.json?t=' + Date.now(), { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('index.json ' + r.status);
      return r.json();
    }).then(function (d) {
      qz.index = (d && d.quizzes) || [];
    }).catch(function () {
      qz.index = [];
    }).then(function () {
      renderQuizCard();
      if (PP.state.tab === 'quiz') showQuiz();
    });
  }

  function loadQuizFile(id) {
    if (qz.quizzes[id]) return Promise.resolve(qz.quizzes[id]);
    return fetch('data/quizzes/' + encodeURIComponent(id) + '.json?t=' + Date.now(), { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('That quiz isn’t available.');
      return r.json();
    }).then(function (q) {
      qz.quizzes[id] = q;
      return q;
    });
  }

  function loadAttempts() {
    if (!st.user) return Promise.resolve();
    return api('/api/quiz/attempts').then(function (r) {
      var map = {};
      r.attempts.forEach(function (a) { map[a.quiz_id] = a; });
      qz.attempts = map;
      renderQuizCard();
      if (PP.state.tab === 'quiz') renderQuiz();
    }).catch(function (err) {
      /* Still let them try to save: a retake answers 409 with the first result. */
      if (err.status === 401) return;
      qz.attempts = qz.attempts || {};
      if (PP.state.tab === 'quiz') renderQuiz();
    });
  }

  function localResults() {
    try { return JSON.parse(localStorage.getItem(RESULTS_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function saveLocalResult(id, s, n) {
    var m = localResults();
    m[id] = { score: s, total: n, date: todayISO() };
    try { localStorage.setItem(RESULTS_KEY, JSON.stringify(m)); } catch (e) {}
  }
  /* { score, total, logged } from the account, else from this device. */
  function resultFor(id) {
    var a = attemptFor(id);
    if (a) return { score: a.score, total: a.total, logged: true };
    var l = localResults()[id];
    return l && typeof l.score === 'number' ? { score: l.score, total: l.total, logged: false, date: l.date } : null;
  }

  /* A logged attempt whose CPD entry still exists. */
  function attemptFor(id) {
    var a = st.user && qz.attempts && qz.attempts[id];
    return a && a.entry_id ? a : null;
  }

  function quizIdFromHash() {
    var m = /^#quiz=([\w-]+)$/.exec(location.hash || '');
    return m ? m[1] : '';
  }

  /* onShow('quiz'), and again once the index arrives. */
  function showQuiz() {
    var want = quizIdFromHash() || (qz.index && qz.index[0] ? qz.index[0].id : '');
    if (want === 'all' || !want) { pauseClock(); qz.id = want || null; qz.error = ''; renderQuiz(); return; }
    if (qz.run && qz.run.id === want) { qz.id = want; renderQuiz(); resumeClock(); return; }
    pauseClock();
    qz.id = want; qz.run = null; qz.error = '';
    renderQuiz();
    loadQuizFile(want).then(function (quiz) {
      if (qz.id !== want) return;
      qz.run = restoreRun(quiz);
      renderQuiz();
      resumeClock();
    }).catch(function (err) {
      if (qz.id !== want) return;
      qz.error = err.message;
      renderQuiz();
    });
  }

  /* ── run state ── */

  function defaultGoal(quiz) {
    /* "Stroke & neuro" → "stroke", so the list reads cleanly. */
    var t = [];
    quiz.questions.forEach(function (x) {
      var s = String(x.topic || '').split(/\s*[&(]/)[0].trim().toLowerCase();
      if (s && s !== 'other' && t.indexOf(s) === -1) t.push(s);
    });
    t = t.slice(0, 5);
    var list = t.length > 1 ? t.slice(0, -1).join(', ') + ' and ' + t[t.length - 1] : (t[0] || 'prehospital care');
    return 'Update my knowledge of recent prehospital research on ' + list + '.';
  }

  function newRun(quiz) {
    return {
      id: quiz.id, pos: -1, answers: [], seconds: 0, done: false,
      v: { minutes: QUIZ_MIN, group: false, with_whom: '', learning_goal: defaultGoal(quiz), goal_id: '',
        reflection_learned: '', reflection_practice: '', reflection_next: '' }
    };
  }

  function restoreRun(quiz) {
    var r;
    try { r = JSON.parse(sessionStorage.getItem(QUIZ_KEY + quiz.id) || 'null'); } catch (e) { r = null; }
    var n = quiz.questions.length;
    if (!r || r.id !== quiz.id || !Array.isArray(r.answers) || r.answers.length > n || !r.v) return newRun(quiz);
    r.pos = Math.max(-1, Math.min(n - 1, +r.pos || 0));
    r.seconds = +r.seconds || 0;
    r.done = !!r.done && r.answers.length === n;
    return r;
  }

  function saveRun() {
    var r = qz.run;
    if (!r) return;
    try {
      sessionStorage.setItem(QUIZ_KEY + r.id, JSON.stringify({ id: r.id, pos: r.pos, answers: r.answers, seconds: Math.round(r.seconds), done: r.done, v: r.v }));
    } catch (e) {}
  }

  /* The timer runs while a question is on screen and the tab is visible. */
  function tickClock() {
    if (qz.clock == null || !qz.run) return;
    var now = performance.now();
    qz.run.seconds += Math.min(SEGMENT_MAX, (now - qz.clock) / 1000);
    qz.clock = now;
  }
  function resumeClock() {
    var r = qz.run;
    if (r && r.pos >= 0 && !r.done && !document.hidden && PP.state.tab === 'quiz' && qz.clock == null) qz.clock = performance.now();
  }
  function pauseClock() {
    if (qz.clock == null) return;
    tickClock();
    qz.clock = null;
    saveRun();
  }

  /* Actual time, rounded up to the next 5 minutes, 5 min – 1 h (as the API does). */
  function quizMinutes(seconds) {
    return Math.min(QUIZ_MAX, Math.max(QUIZ_MIN, Math.ceil(seconds / 60 / 5) * 5));
  }

  /* ── PD-tab card ── */

  /* Question 1 sits on the card: picking an answer opens the quiz at that
     answer, with its explanation. A quiz in progress shows "Carry on"; a
     finished one shows the score. Timer and CPD logging are unchanged. */
  var cardQuizFailed = {};
  function renderQuizCard() {
    var slot = $('quiz-slot');
    if (!slot) return;
    var q = qz.index && qz.index[0];
    slot.hidden = !q;
    if (!q) { slot.replaceChildren(); return; }
    var res = resultFor(q.id);
    var quiz = qz.quizzes[q.id];
    if (!quiz && !res && !cardQuizFailed[q.id]) {
      loadQuizFile(q.id).then(renderQuizCard, function () { cardQuizFailed[q.id] = true; });
    }
    var run = quiz ? (qz.run && qz.run.id === q.id ? qz.run : restoreRun(quiz)) : null;
    var kicker = '<span class="panel-kicker panel-kicker-accent">' + ico('quiz') + 'Quiz on this brief · ' + esc(q.span) + '</span>';
    var past = qz.index.length > 1 ? '<a class="quiz-past-link" href="#quiz=all">Past quizzes ' + ico('chev-right') + '</a>' : '';

    if (res || (run && run.done)) {
      if (!res) res = { score: score(quiz, run), total: quiz.questions.length, logged: false };
      setHTML(slot, '<a class="brief-card quiz-card" href="#quiz">' + kicker +
          '<span class="brief-card-title"><span class="quiz-done">' + ico('check') + 'Done · ' + res.score + '/' + res.total + '</span></span>' +
          '<span class="brief-card-lead">' + (res.logged ? 'Logged to your CPD.'
            : st.user ? 'Not logged as CPD yet.' : 'Sign in to log it as CPD.') + '</span>' +
          '<span class="brief-card-go">Review it' + ico('arrow') + '</span>' +
        '</a>' + past);
      return;
    }
    if (run && run.answers.length && !run.done) {
      setHTML(slot, '<a class="brief-card quiz-card" href="#quiz">' + kicker +
          '<span class="brief-card-title">' + run.answers.length + ' of ' + quiz.questions.length + ' answered</span>' +
          '<span class="brief-card-lead">Pick up where you left off.</span>' +
          '<span class="brief-card-go">Carry on' + ico('arrow') + '</span>' +
        '</a>' + past);
      return;
    }
    if (quiz && quiz.questions && quiz.questions.length) {
      var q1 = quiz.questions[0];
      setHTML(slot, '<div class="brief-card quiz-card">' + kicker +
          '<span class="quiz-card-sub">Question 1 of ' + quiz.questions.length + ' · about ' + esc(q.est_minutes) + ' min · answer to start</span>' +
          '<p class="quiz-card-q" id="quiz-card-q">' + esc(q1.question) + '</p>' +
          '<div class="quiz-opts" role="group" aria-labelledby="quiz-card-q">' +
            q1.options.map(function (o, j) {
              return '<button class="quiz-opt" data-card-opt="' + j + '" type="button">' +
                '<span class="quiz-letter" aria-hidden="true">' + LETTERS[j] + '</span>' +
                '<span class="quiz-opt-text">' + esc(o) + '</span><span class="quiz-mark"></span></button>';
            }).join('') +
          '</div>' +
          '<span class="quiz-card-sub">Each answer comes with why. Signed in, the quiz is logged as CPD.</span>' +
        '</div>' + past);
      slot.querySelectorAll('[data-card-opt]').forEach(function (b) {
        b.addEventListener('click', function () {
          var r = qz.run && qz.run.id === quiz.id ? qz.run : restoreRun(quiz);
          r.pos = 0; r.answers = [+b.getAttribute('data-card-opt')]; r.seconds = 0; r.done = false; r.saved = null; r.error = '';
          qz.run = r;
          saveRun();
          location.hash = 'quiz=' + quiz.id;
        });
      });
      return;
    }
    /* Quiz file not here (yet): the plain card. */
    setHTML(slot, '<a class="brief-card quiz-card" href="#quiz">' + kicker +
        '<span class="brief-card-title">' + esc(q.count) + ' questions on the brief’s papers</span>' +
        '<span class="brief-card-lead">About ' + esc(q.est_minutes) + ' minutes. Each answer comes with why. Signed in, it’s logged as CPD.</span>' +
        '<span class="brief-card-go">Take the quiz' + ico('arrow') + '</span>' +
      '</a>' + past);
  }

  /* ── quiz view ── */

  function renderQuiz() {
    var root = $('quiz-body');
    if (!root) return;
    PP.renderKicker();
    if (!qz.index) { setHTML(root, loadingHTML()); return; }
    if (qz.id === 'all') { renderQuizList(root); return; }
    if (!qz.id) {
      setHTML(root, '<div class="empty-state">' + ico('quiz', 'empty-ico') + '<h2>No quiz yet</h2><p>A new short quiz comes with each PD brief issue, every 4 days.</p></div>');
      return;
    }
    if (qz.error) {
      setHTML(root, '<div class="empty-state"><h2>Quiz unavailable</h2><p>' + esc(qz.error) + '</p></div>' +
        (qz.index.length ? '<p class="quiz-foot"><a href="#quiz=all">All quizzes</a></p>' : ''));
      return;
    }
    var quiz = qz.quizzes[qz.id], r = qz.run;
    if (!quiz || !r) { setHTML(root, loadingHTML()); return; }
    if (r.done) renderResults(root, quiz, r);
    else if (r.pos < 0) renderIntro(root, quiz);
    else renderQuestion(root, quiz, r);
  }

  function renderQuizList(root) {
    setHTML(root, '<div class="section-head"><h2>Past quizzes</h2><span class="muted-flag">' + qz.index.length + '</span></div>' +
      (qz.index.length ? '<div class="quiz-list">' + qz.index.map(function (q) {
        var a = resultFor(q.id);
        return '<a class="quiz-row" href="#quiz=' + esc(q.id) + '">' +
          '<span class="quiz-row-main"><span class="quiz-row-title">' + esc(q.span) + '</span>' +
          '<span class="entry-meta">' + q.count + ' questions · about ' + esc(q.est_minutes) + ' min</span></span>' +
          (a ? '<span class="pill pill-met">' + ico('check') + a.score + '/' + a.total + '</span>' : '') +
          ico('chev-right', 'entry-chev') + '</a>';
      }).join('') + '</div>' : '<p class="empty">No quizzes yet.</p>'));
  }

  function quizHeadHTML(quiz, sub) {
    return '<header class="brief-head">' +
      '<p class="panel-kicker panel-kicker-accent">' + ico('quiz') + 'PD quiz</p>' +
      '<h2 class="brief-title">' + esc(quiz.span) + '</h2>' +
      '<p class="brief-sub">' + esc(sub) + '</p></header>';
  }

  function renderIntro(root, quiz) {
    var a = attemptFor(quiz.id);
    var local = a ? null : resultFor(quiz.id);
    setHTML(root, quizHeadHTML(quiz, quiz.questions.length + ' questions · about ' + quiz.est_minutes + ' min') +  /* esc'd in quizHeadHTML */
      '<p class="quiz-lead">One question per paper from this period’s PD brief. Each answer shows why, with a link to the paper.</p>' +
      (a ? '<p class="notice">' + ico('check') + ' You’ve logged this quiz: ' + a.score + '/' + a.total + '. A retake isn’t logged again.</p>'
        : local ? '<p class="notice">' + ico('check') + ' You scored ' + local.score + '/' + local.total + ' on this device' +
          (local.date ? ' on ' + esc(niceDate(local.date)) : '') + '.' + (st.user ? '' : ' Sign in before you take it again to log it as CPD.') + '</p>' : '') +
      '<button class="btn btn-primary btn-add" data-quiz-start type="button">' + (a || local ? 'Take it again' : 'Start') + '</button>' +
      '<p class="fine">Your time is counted while a question is on screen, for your CPD log.' +
        (qz.index.length > 1 ? ' <a href="#quiz=all">Past quizzes</a>' : '') + '</p>');
    root.querySelector('[data-quiz-start]').addEventListener('click', function () {
      var r = qz.run;
      r.pos = 0; r.answers = []; r.seconds = 0; r.done = false;
      saveRun();
      resumeClock();
      renderQuiz();
      focusQuestion();
    });
  }

  function dotsHTML(quiz, r) {
    return '<ol class="quiz-dots" aria-label="Question ' + (r.pos + 1) + ' of ' + quiz.questions.length + '">' +
      quiz.questions.map(function (x, i) {
        var a = r.answers[i];
        var cls = a == null ? (i === r.pos ? 'is-now' : '') : (a === x.answer ? 'is-right' : 'is-wrong');
        return '<li class="' + cls + '"' + (i === r.pos ? ' aria-current="step"' : '') + '></li>';
      }).join('') + '</ol>';
  }

  function renderQuestion(root, quiz, r) {
    var q = quiz.questions[r.pos], picked = r.answers[r.pos], answered = picked != null;
    var last = r.pos === quiz.questions.length - 1;
    var right = answered && picked === q.answer;
    setHTML(root, '<div class="quiz-top">' + dotsHTML(quiz, r) + '<span class="quiz-count">' + (r.pos + 1) + ' / ' + quiz.questions.length + '</span></div>' +
      '<p class="quiz-paper">' + esc(q.topic) + ' · ' + esc(q.short_title) + '</p>' +
      '<h2 class="quiz-q" id="quiz-q" tabindex="-1">' + esc(q.question) + '</h2>' +
      '<div class="quiz-opts" role="group" aria-labelledby="quiz-q">' +
        q.options.map(function (o, j) {
          var cls = !answered ? '' : j === q.answer ? ' is-right' : j === picked ? ' is-wrong' : ' is-dim';
          var mark = !answered ? '' : j === q.answer ? ico('check') + '<span class="sr-only">Correct answer</span>'
            : j === picked ? ico('x') + '<span class="sr-only">Your answer, wrong</span>' : '';
          return '<button class="quiz-opt' + cls + '" data-opt="' + j + '" type="button"' + (answered ? ' disabled' : '') + '>' +
            '<span class="quiz-letter" aria-hidden="true">' + LETTERS[j] + '</span>' +
            '<span class="quiz-opt-text">' + esc(o) + '</span>' +
            '<span class="quiz-mark">' + mark + '</span></button>';
        }).join('') +
      '</div>' +
      (answered
        ? '<div class="quiz-why" role="status">' +
            '<p class="quiz-verdict ' + (right ? 'is-right' : 'is-wrong') + '" id="quiz-verdict" tabindex="-1">' +
              ico(right ? 'check' : 'x') + (right ? 'Correct' : 'Not quite. It’s ' + LETTERS[q.answer] + '.') + '</p>' +
            '<p>' + esc(q.explanation) + '</p>' +
            '<a class="quiz-read" href="#paper=' + esc(encodeURIComponent(q.paper_id)) + '">' + ico('feed') + 'Read the paper</a>' +
          '</div>' +
          '<div class="quiz-nav"><span class="spacer"></span><button class="btn btn-primary" data-quiz-next type="button">' + (last ? 'See results' : 'Next') + ico('chev-right') + '</button></div>'
        : ''));

    root.querySelectorAll('[data-opt]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (r.answers[r.pos] != null) return;
        tickClock();
        r.answers[r.pos] = +b.getAttribute('data-opt');
        saveRun();
        renderQuiz();
        var v = $('quiz-verdict');
        if (v) v.focus({ preventScroll: true });
      });
    });
    var next = root.querySelector('[data-quiz-next]');
    if (next) next.addEventListener('click', function () {
      tickClock();
      if (last) {
        pauseClock();
        r.done = true;
        saveLocalResult(quiz.id, score(quiz, r), quiz.questions.length);
        r.v.minutes = quizMinutes(r.seconds);
        r.saved = null; r.error = '';
      } else {
        r.pos++;
      }
      saveRun();
      renderQuiz();
      window.scrollTo(0, 0);
      if (!last) focusQuestion();
    });
  }

  function focusQuestion() {
    var h = $('quiz-q');
    if (h) h.focus({ preventScroll: true });
  }

  function score(quiz, r) {
    return r.answers.reduce(function (n, a, i) { return n + (a === quiz.questions[i].answer ? 1 : 0); }, 0);
  }

  function renderResults(root, quiz, r) {
    var n = quiz.questions.length, s = score(quiz, r);
    var recap = quiz.questions.map(function (q, i) {
      var a = r.answers[i], ok = a === q.answer;
      return '<li class="' + (ok ? 'is-right' : 'is-wrong') + '">' +
        '<span class="quiz-recap-mark">' + ico(ok ? 'check' : 'x') + '<span class="sr-only">' + (ok ? 'Right' : 'Wrong') + '</span></span>' +
        '<div><p class="quiz-recap-q">' + esc(q.question) + '</p>' +
        (ok ? '' : '<p class="quiz-recap-a">You said ' + LETTERS[a] + ': ' + esc(q.options[a]) + '</p>') +
        '<p class="quiz-recap-a"><b>' + LETTERS[q.answer] + ': ' + esc(q.options[q.answer]) + '</b></p>' +
        '<p class="quiz-recap-why">' + esc(q.explanation) + ' <a href="#paper=' + esc(encodeURIComponent(q.paper_id)) + '">Read the paper</a></p></div></li>';
    }).join('');
    setHTML(root, quizHeadHTML(quiz, 'Your result') +
      '<div class="quiz-score"><span class="quiz-score-n">' + s + '<span>/' + n + '</span></span>' +
        '<span class="quiz-score-line">' + esc(scoreLine(s, n)) + '</span></div>' +
      '<details class="quiz-recap"><summary>Your answers</summary><ol>' + recap + '</ol></details>' +
      '<div id="quiz-log">' + logBlockHTML(quiz, r, s) + '</div>' +
      '<div class="quiz-nav"><button class="btn" data-quiz-again type="button">Try again</button>' +
        (qz.index.length > 1 ? '<a class="link-btn" href="#quiz=all">Past quizzes</a>' : '') + '</div>');
    root.querySelector('[data-quiz-again]').addEventListener('click', function () {
      r.pos = 0; r.answers = []; r.seconds = 0; r.done = false; r.saved = null; r.error = '';
      saveRun();
      resumeClock();
      renderQuiz();
      window.scrollTo(0, 0);
      focusQuestion();
    });
    bindLogBlock(quiz, r);
  }

  function scoreLine(s, n) {
    if (s === n) return 'All of them. Nicely done.';
    if (s >= n * 0.75) return 'Solid. The recap shows the ones that got away.';
    if (s >= n * 0.5) return 'Over half. The explanations are worth a look.';
    return 'A tough set. The explanations and papers are the useful part.';
  }

  /* The log-to-CPD block under the results. */
  function logBlockHTML(quiz, r, s) {
    var a = attemptFor(quiz.id);
    if (a) {
      return '<article class="panel quiz-logged">' +
        '<span class="done-ico">' + ico('check') + '</span>' +
        '<div><h3>' + (r.saved ? 'Saved to your CPD log' : 'Already in your CPD log') + '</h3>' +
        '<p class="panel-lead">' + (r.saved
          ? 'Logged · ' + esc(dur(r.saved.minutes)) + ', score ' + a.score + '/' + a.total + '.'
          : 'Logged with your first result, ' + a.score + '/' + a.total + '. Retakes aren’t logged again.') + '</p>' +
        '<button class="btn" data-go-cpd type="button">Open CPD</button></div></article>';
    }
    if (!st.checked) return loadingHTML();
    if (st.apiDown && !st.user) return downHTML();
    if (!st.user) return signInHTML('Sign in to save this to your CPD log', '#quiz=' + quiz.id);
    if (!qz.attempts) return loadingHTML();

    var v = r.v;
    var goals = (qz.goals || []).filter(function (g) { return g.status === 'active' || g.id === v.goal_id; });
    return '<article class="panel">' +
      '<span class="panel-kicker panel-kicker-accent">' + ico('log') + 'Log to my CPD</span>' +
      '<form class="form" id="quiz-form" novalidate>' +
        '<div class="field"><span class="label">Time spent</span><div class="stepper">' +
          '<span class="step"><button type="button" data-qstep="-5" aria-label="5 minutes less"' + (v.minutes <= QUIZ_MIN ? ' disabled' : '') + '>' + ico('minus') + '</button>' +
          '<output aria-live="polite">' + esc(dur(v.minutes)) + '</output>' +
          '<button type="button" data-qstep="5" aria-label="5 minutes more"' + (v.minutes >= QUIZ_MAX ? ' disabled' : '') + '>' + ico('plus') + '</button></span>' +
        '</div></div>' +
        '<p class="hint">From the timer, rounded up to 5 minutes. Quiz time only; reflection doesn’t count toward the 30 hours.</p>' +
        '<label class="switch-row"><input type="checkbox" name="group" role="switch"' + (v.group ? ' checked' : '') + '>' +
          '<span class="switch" aria-hidden="true"></span><span><b>Done as a group?</b>' +
          '<span class="hint">With other practitioners, it counts toward your 8 interactive hours.</span></span></label>' +
        (v.group ? reqField('Who with? <span class="opt">roles, not names</span>', 'with_whom', '<input name="with_whom" maxlength="200" enterkeyhint="next" value="' + esc(v.with_whom) + '" placeholder="e.g. station PD session, crew partner">', WHO_MSG, 'q-') : '') +
        '<fieldset><legend><label for="q-learning_goal">Learning goal</label></legend>' +
          '<textarea name="learning_goal" id="q-learning_goal" rows="2" maxlength="4000">' + esc(v.learning_goal) + '</textarea>' +
          (goals.length ? '<label class="field"><span class="label">Link to one of my goals <span class="opt">optional</span></span>' +
            '<select name="goal_id"><option value="">None</option>' + goals.map(function (g) {
              return '<option value="' + esc(g.id) + '"' + (g.id === v.goal_id ? ' selected' : '') + '>' + esc(g.text) + '</option>';
            }).join('') + '</select></label>' : '') +
        '</fieldset>' +
        '<fieldset><legend>Reflection <span class="opt">needed for a complete entry</span></legend>' +
          field('Which answer surprised you?', '<textarea name="reflection_learned" rows="2" maxlength="4000">' + esc(v.reflection_learned) + '</textarea>') +
          field('Does it change anything you do?', '<textarea name="reflection_practice" rows="2" maxlength="4000">' + esc(v.reflection_practice) + '</textarea>') +
          field('Anything to follow up? <span class="opt">optional</span>', '<textarea name="reflection_next" rows="2" maxlength="4000">' + esc(v.reflection_next) + '</textarea>') +
        '</fieldset>' +
        '<p class="notice notice-warn" id="pii-warn" hidden>That looks like it might identify a patient (a name, date of birth or record number). Please remove it.</p>' +
        '<p class="fine">Don’t include patient-identifying details.</p>' +
        (r.error ? '<p class="notice notice-warn" role="alert">' + esc(r.error) + '</p>' : '') +
        '<button class="btn btn-primary btn-add" type="submit"' + (r.saving ? ' disabled' : '') + '>' + (r.saving ? 'Saving…' : 'Save to my CPD log · ' + s + '/' + quiz.questions.length) + '</button>' +
      '</form></article>';
  }

  function bindLogBlock(quiz, r) {
    var box = $('quiz-log');
    var go = box.querySelector('[data-go-cpd]');
    if (go) go.addEventListener('click', function () {
      var y = cpdYear(todayISO());
      if (st.year !== y) { st.year = y; st.summary = st.entries = st.goals = null; loadYear(); }
      PP.setTab('cpd');
    });
    var form = $('quiz-form');
    if (!form) return;
    r.check = bindChecks(form, r.touched || (r.touched = {}));
    if (!qz.goals) {
      goalsFor(cpdYear(todayISO())).then(function (g) {
        qz.goals = g;
        if (g.length && qz.run === r && $('quiz-form')) rerenderLog(quiz, r);
      }).catch(function () {});
    }
    form.querySelectorAll('[data-qstep]').forEach(function (b) {
      b.addEventListener('click', function () {
        collectQuiz(r);
        var d = +b.getAttribute('data-qstep');
        r.v.minutes = Math.max(QUIZ_MIN, Math.min(QUIZ_MAX, r.v.minutes + d));
        saveRun();
        rerenderLog(quiz, r);
        var again = $('quiz-form').querySelector('[data-qstep="' + d + '"]');
        if (again && !again.disabled) again.focus();
      });
    });
    var group = form.querySelector('[name="group"]');
    group.addEventListener('change', function () {
      collectQuiz(r);
      saveRun();
      rerenderLog(quiz, r);
      if (r.v.group) $('quiz-form').querySelector('[name="with_whom"]').focus();
    });
    form.addEventListener('input', function () { collectQuiz(r); saveRun(); checkPII(); });
    form.addEventListener('change', function (e) { if (e.target.name === 'goal_id') { collectQuiz(r); saveRun(); } });
    form.addEventListener('submit', function (e) { e.preventDefault(); saveQuiz(quiz, r); });
    checkPII();
  }

  function rerenderLog(quiz, r) {
    setHTML($('quiz-log'), logBlockHTML(quiz, r, score(quiz, r)));
    bindLogBlock(quiz, r);
  }

  function collectQuiz(r) {
    var form = $('quiz-form'), v = r.v;
    ['with_whom', 'learning_goal', 'goal_id', 'reflection_learned', 'reflection_practice', 'reflection_next'].forEach(function (n) {
      var f = form.querySelector('[name="' + n + '"]');
      if (f) v[n] = f.value;
    });
    v.group = form.querySelector('[name="group"]').checked;
  }

  function saveQuiz(quiz, r) {
    collectQuiz(r);
    var v = r.v;
    if (r.check && !r.check()) return;
    r.saving = true; r.error = '';
    rerenderLog(quiz, r);
    var goal = v.goal_id ? (qz.goals || []).filter(function (g) { return g.id === v.goal_id; })[0] : null;
    api('/api/quiz/' + encodeURIComponent(quiz.id) + '/attempt', { method: 'POST', body: {
      answers: r.answers, seconds: v.minutes * 60, group: !!v.group, with_whom: v.group ? v.with_whom : null,
      learning_goal: v.learning_goal || (goal ? goal.text : ''), goal_id: v.goal_id || null,
      reflection_learned: v.reflection_learned, reflection_practice: v.reflection_practice, reflection_next: v.reflection_next
    } }).then(function (res) {
      qz.attempts = qz.attempts || {};
      qz.attempts[quiz.id] = { quiz_id: quiz.id, score: res.score, total: res.total, entry_id: res.entry_id };
      r.saving = false;
      r.saved = res;
      saveRun();
      if (res.cpd_year === st.year || !st.entries) loadYear();
      renderQuizCard();
      if (qz.run === r) rerenderLog(quiz, r);
    }).catch(function (err) {
      r.saving = false;
      if (err.status === 409 && err.data && err.data.entry_id) {
        qz.attempts = qz.attempts || {};
        qz.attempts[quiz.id] = { quiz_id: quiz.id, score: err.data.score, total: err.data.total, entry_id: err.data.entry_id };
        renderQuizCard();
      } else if (err.status === 401) {
        render();
      } else {
        r.error = err.message;
      }
      if (qz.run === r && $('quiz-log')) rerenderLog(quiz, r);
    });
  }

  /* ── Account view ───────────────────────────────────── */

  function renderAccount() {
    if (!MAIN) { renderAccountBoard(); return; }
    var root = $('account-body');
    if (!st.checked) { setHTML(root, loadingHTML()); return; }
    if (st.apiDown && !st.user) { setHTML(root, downHTML()); return; }
    if (!st.user) { setHTML(root, signInHTML('Sign in to track your CPD')); st.loginError = ''; return; }
    var u = st.user;
    setHTML(root, '<article class="panel account-card">' +
        '<span class="avatar avatar-lg" aria-hidden="true">' + esc(initial(u)) + '</span>' +
        '<div class="account-id"><span class="account-name">' + esc(u.name || 'Your account') + '</span>' +
          '<span class="account-email">' + esc(u.email || '') + '</span>' +
          '<span class="account-prov">' + providerLogo(u.provider) + 'Signed in with ' + esc(PROVIDER_NAMES[u.provider] || u.provider) + '</span></div>' +
      '</article>' +

      '<article class="panel">' +
        '<span class="panel-kicker panel-kicker-accent">Yearly targets</span>' +
        targetRow('target_hours', 'Total CPD', u.target_hours, 1, 60) +
        targetRow('target_interactive_hours', 'Interactive', u.target_interactive_hours, 0, 30) +
        '<p class="hint">The Board asks for 30 h a year, 8 h of it interactive. Registered part-way through the year? It’s 7.5 h for every 3 months left in the period, and first-time registrants are exempt in their first period.</p>' +
      '</article>' +

      '<article class="panel">' +
        '<span class="panel-kicker">Your data</span>' +
        '<a class="btn" href="' + esc(API + '/api/export.json') + '">' + ico('download') + 'Download all my data (JSON)</a>' +
        '<p class="hint">Everything you’ve logged, every year, and your saved papers (' + PP.savedIds().length + ' synced to this account).' + otherProviderNote(u) + '</p>' +
        '<button class="btn" id="btn-signout" type="button">Sign out</button>' +
      '</article>' +

      '<article class="panel danger-zone">' +
        '<span class="panel-kicker">Delete account</span>' +
        (st.deleting
          ? '<p class="panel-lead">This permanently deletes your account, goals and every entry. Download your data first if you need it for an audit.</p>' +
            '<label class="label" for="delete-confirm">Type <b>DELETE</b> to confirm</label>' +
            '<input id="delete-confirm" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done">' +
            '<div class="sheet-actions"><button class="btn" id="delete-cancel" type="button">Cancel</button>' +
            '<button class="btn btn-danger" id="delete-go" type="button" disabled>Delete my account</button></div>' +
            '<p class="notice notice-warn" id="delete-error" hidden></p>'
          : '<p class="hint">Removes everything we hold about you.</p><button class="btn btn-quiet" id="delete-start" type="button">Delete my account…</button>') +
      '</article>' +
      '<p class="fine"><a href="privacy.html">Privacy</a> · Questions: newsletter@paramedicpapers.com</p>');

    root.querySelectorAll('[data-target]').forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-target'), d = +b.getAttribute('data-d');
        var lim = key === 'target_hours' ? [1, 60] : [0, 30];
        var next = Math.max(lim[0], Math.min(lim[1], u[key] + d));
        if (next === u[key]) return;
        var body = {}; body[key] = next;
        u[key] = next;
        renderAccount();
        api('/api/me', { method: 'PATCH', body: body }).then(function (me) { st.user = me; renderChrome(); })
          .catch(function () { u[key] -= d; renderAccount(); });
      });
    });
    $('btn-signout').addEventListener('click', function () {
      api('/auth/logout', { method: 'POST' }).catch(function () {}).then(function () {
        st.user = null; st.summary = st.entries = st.goals = null; qz.attempts = null;
        dropLogged();
        dropSavedBase();
        render();
      });
    });
    var start = $('delete-start');
    if (start) start.addEventListener('click', function () { st.deleting = true; renderAccount(); $('delete-confirm').focus(); });
    var input = $('delete-confirm');
    if (input) {
      input.addEventListener('input', function () { $('delete-go').disabled = input.value.trim() !== 'DELETE'; });
      $('delete-cancel').addEventListener('click', function () { st.deleting = false; renderAccount(); });
      $('delete-go').addEventListener('click', function () {
        $('delete-go').disabled = true;
        api('/api/me', { method: 'DELETE', body: { confirm: 'DELETE' } }).then(function () {
          clearDraft();
          st.user = null; st.summary = st.entries = st.goals = null; st.deleting = false;
          dropLogged();
          dropSavedBase();
          render();
        }).catch(function (err) {
          $('delete-error').textContent = err.message;
          $('delete-error').hidden = false;
          $('delete-go').disabled = false;
        });
      });
    }
  }

  /* Journal Club: registrations (nursing), board targets, no saved papers. */
  function renderAccountBoard() {
    var root = $('account-body');
    if (!st.checked) { setHTML(root, loadingHTML()); return; }
    if (st.apiDown && !st.user) { setHTML(root, downHTML()); return; }
    if (!st.user) { setHTML(root, signInHTML('Sign in to log your CPD')); st.loginError = ''; return; }
    var u = st.user;
    var regs = BOARD.registrations;
    var contact = SITE.cpd.contact_email ? ' · Questions: <a href="mailto:' + esc(SITE.cpd.contact_email) + '">' + esc(SITE.cpd.contact_email) + '</a>' : '';
    setHTML(root, '<article class="panel account-card">' +
        '<span class="avatar avatar-lg" aria-hidden="true">' + esc(initial(u)) + '</span>' +
        '<div class="account-id"><span class="account-name">' + esc(u.name || 'Your account') + '</span>' +
          '<span class="account-email">' + esc(u.email || '') + '</span>' +
          '<span class="account-prov">' + providerLogo(u.provider) + 'Signed in with ' + esc(PROVIDER_NAMES[u.provider] || u.provider) + '</span></div>' +
      '</article>' +

      (regs ? registrationsHTML(u) : '') +

      '<article class="panel">' +
        '<span class="panel-kicker panel-kicker-accent">Yearly targets</span>' +
        (regs
          ? targetRow('target_hours', Object.keys(u.registration_targets || {}).length > 1 ? 'Hours per registration' : 'Total CPD', u.hours_per_registration || BOARD.target_hours, 1, 60)
          : targetRow('target_hours', 'Total CPD', u.target_hours, 1, 60)) +
        targetRow('target_interactive_hours', 'Interactive', u.target_interactive_hours, 0, 30) +
        '<p class="hint">' + esc(targetHint()) + '</p>' +
      '</article>' +

      '<article class="panel">' +
        '<span class="panel-kicker">Your data</span>' +
        '<a class="btn" href="' + esc(API + '/api/export.json') + '">' + ico('download') + 'Download all my data (JSON)</a>' +
        '<p class="hint">Everything you’ve logged on ' + esc(SITE.name) + ', every year.' + otherProviderNote(u) + '</p>' +
        '<button class="btn" id="btn-signout" type="button">Sign out</button>' +
      '</article>' +

      '<article class="panel danger-zone">' +
        '<span class="panel-kicker">Delete account</span>' +
        (st.deleting
          ? '<p class="panel-lead">This permanently deletes your account, goals and every entry, on every Journal Club site you’ve used. Download your data first if you need it for an audit.</p>' +
            '<label class="label" for="delete-confirm">Type <b>DELETE</b> to confirm</label>' +
            '<input id="delete-confirm" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done">' +
            '<div class="sheet-actions"><button class="btn" id="delete-cancel" type="button">Cancel</button>' +
            '<button class="btn btn-danger" id="delete-go" type="button" disabled>Delete my account</button></div>' +
            '<p class="notice notice-warn" id="delete-error" hidden></p>'
          : '<p class="hint">Removes everything we hold about you.</p><button class="btn btn-quiet" id="delete-start" type="button">Delete my account…</button>') +
      '</article>' +
      '<p class="fine"><a href="/privacy.html">Privacy</a>' + contact + '</p>');

    root.querySelectorAll('[data-target]').forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-target'), d = +b.getAttribute('data-d');
        var lim = key === 'target_hours' ? [1, 60] : [0, 30];
        var field = key === 'target_hours' && regs ? 'hours_per_registration' : key;
        var cur = u[field] || (field === 'hours_per_registration' ? BOARD.target_hours : 0);
        var next = Math.max(lim[0], Math.min(lim[1], cur + d));
        if (next === cur) return;
        var body = {}; body[key] = next;
        u[field] = next;
        renderAccount();
        patchMe(body, function () { u[field] = cur; renderAccount(); });
      });
    });
    root.querySelectorAll('[data-reg]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-reg'), set = settingsOf(u);
        var on = set.registrations.indexOf(k) !== -1;
        if (on && set.registrations.length === 1) return;   /* keep at least one */
        set.registrations = on ? set.registrations.filter(function (x) { return x !== k; }) : set.registrations.concat([k]);
        /* An endorsement needs its registration. */
        set.endorsements = set.endorsements.filter(function (e) { return set.registrations.indexOf(BOARD.endorsements[e].adds_to) !== -1; });
        saveSettings(set);
      });
    });
    root.querySelectorAll('[data-endorse]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-endorse'), set = settingsOf(u);
        var on = set.endorsements.indexOf(k) !== -1;
        set.endorsements = on ? set.endorsements.filter(function (x) { return x !== k; }) : set.endorsements.concat([k]);
        saveSettings(set);
      });
    });
    $('btn-signout').addEventListener('click', function () {
      api('/auth/logout', { method: 'POST' }).catch(function () {}).then(function () {
        st.user = null; st.summary = st.entries = st.goals = null;
        dropLogged();
        st.loggedEps = null;
        render();
      });
    });
    var start = $('delete-start');
    if (start) start.addEventListener('click', function () { st.deleting = true; renderAccount(); $('delete-confirm').focus(); });
    var input = $('delete-confirm');
    if (input) {
      input.addEventListener('input', function () { $('delete-go').disabled = input.value.trim() !== 'DELETE'; });
      $('delete-cancel').addEventListener('click', function () { st.deleting = false; renderAccount(); });
      $('delete-go').addEventListener('click', function () {
        $('delete-go').disabled = true;
        api('/api/me', { method: 'DELETE', body: { confirm: 'DELETE' } }).then(function () {
          clearDraft();
          st.user = null; st.summary = st.entries = st.goals = null; st.deleting = false;
          dropLogged();
          st.loggedEps = null;
          render();
        }).catch(function (err) {
          $('delete-error').textContent = err.message;
          $('delete-error').hidden = false;
          $('delete-go').disabled = false;
        });
      });
    }
  }

  function patchMe(body, undo) {
    api('/api/me', { method: 'PATCH', body: body }).then(function (me) {
      st.user = me;
      renderAccount();
      renderChrome();
      /* Targets and registrations change the CPD view's rings. */
      if (st.summary) refreshSummary().then(render, function () {});
    }).catch(function (err) { if (undo) undo(err); });
  }

  function settingsOf(u) {
    var s = u.settings || {};
    return { registrations: (s.registrations || Object.keys(u.registration_targets || {})).slice(), endorsements: (s.endorsements || []).slice() };
  }

  function saveSettings(set) {
    var u = st.user, before = u.settings;
    u.settings = set;
    renderAccount();
    patchMe({ settings: set }, function (err) { u.settings = before; renderAccount(); toast(err.message); });
  }

  /* Nursing: which registrations you hold, and endorsements that add hours. */
  function registrationsHTML(u) {
    var set = settingsOf(u);
    var chip = function (attr, k, label, on, disabled) {
      return '<button class="chip' + (on ? ' is-on' : '') + '" ' + attr + '="' + esc(k) + '" type="button" aria-pressed="' + on + '"' + (disabled ? ' disabled' : '') + '>' + esc(label) + '</button>';
    };
    var regs = Object.keys(BOARD.registrations).map(function (k) { return chip('data-reg', k, BOARD.registrations[k].label, set.registrations.indexOf(k) !== -1); }).join('');
    var ends = Object.keys(BOARD.endorsements || {}).map(function (k) {
      var e = BOARD.endorsements[k];
      return chip('data-endorse', k, e.label + ' (+' + e.hours + ' h)', set.endorsements.indexOf(k) !== -1, set.registrations.indexOf(e.adds_to) === -1);
    }).join('');
    var t = u.registration_targets || {};
    return '<article class="panel">' +
      '<span class="panel-kicker panel-kicker-accent">Your registration</span>' +
      '<div class="form reg-form">' +
        '<fieldset><legend>Registered as</legend><div class="chips">' + regs + '</div></fieldset>' +
        (ends ? '<fieldset><legend>Endorsements <span class="opt">optional</span></legend><div class="chips">' + ends + '</div></fieldset>' : '') +
      '</div>' +
      '<p class="hint">' + esc(Object.keys(t).map(function (k) { return regLabel(k) + ': ' + t[k] + ' h'; }).join(' · ')) +
        ' a registration period. Each registration needs its own hours; an activity relevant to both counts for both.</p>' +
      '</article>';
  }

  /* The board's rules in one line, for the targets panel (cpd/src/boards.js). */
  function targetHint() {
    var b = BOARD.board;
    var yr = shortDate(yearRange(st.year).start).replace(/ \d{4}$/, '') + ' – ' + shortDate(yearRange(st.year).end).replace(/ \d{4}$/, '');
    if (b === 'nursing') {
      return 'The Board asks for at least 20 h of CPD per registration period (' + yr + '), plus 10 h for a nurse practitioner or scheduled medicines endorsement. ' +
        'Registered part-way through the period? Set the hours per registration pro rata (5 h for up to 3 months, rising to 20 h for 9–12 months). There’s no interactive minimum; set one if your employer asks.';
    }
    if (b === 'physio') {
      return 'The Board asks for at least 20 h of CPD a year (' + yr + '). Registered part-way through the year? It’s 5 h for every 3 months left in the period. ' +
        'There’s no interactive minimum; set one if your employer asks.';
    }
    return 'The Board asks for ' + BOARD.target_hours + ' h a year (' + yr + ').';
  }

  function targetRow(key, label, val, min, max) {
    return '<div class="target-row"><span class="target-label">' + esc(label) + '</span>' +
      '<span class="step"><button type="button" data-target="' + key + '" data-d="-1" aria-label="Lower ' + esc(label) + ' target"' + (val <= min ? ' disabled' : '') + '>' + ico('minus') + '</button>' +
      '<output aria-live="polite">' + val + ' h</output>' +
      '<button type="button" data-target="' + key + '" data-d="1" aria-label="Raise ' + esc(label) + ' target"' + (val >= max ? ' disabled' : '') + '>' + ico('plus') + '</button></span></div>';
  }
})();
