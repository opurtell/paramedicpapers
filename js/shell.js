/* ==========================================================
   Paramedic Papers — app frame for the static pages
   (body.pp-shell: about, support, privacy, 404, and the paper, topic,
   daily and episode pages greg builds). Wires the masthead's back button
   and theme toggle. Without JS the back button is a plain link to Today
   and the toggle stays hidden. No innerHTML anywhere (Trusted Types).
   ========================================================== */
(function () {
  'use strict';

  /* Back: return to the previous page when it was on this site (the
     installed app has no browser back button), otherwise open Today. */
  var back = document.querySelector('[data-pp-back]');
  if (back) {
    back.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return;
      var same = false;
      try { same = !!document.referrer && new URL(document.referrer).origin === location.origin; } catch (err) {}
      if (same && history.length > 1) { e.preventDefault(); history.back(); }
    });
  }

  /* Theme toggle: same rules as the dashboard (js/app.js bindTheme).
     pp:theme holds 'light' or 'dark' only when it differs from the device. */
  var KEY = 'pp:theme';
  var BAR = { light: '#FBFAF8', dark: '#121417' };
  var DEVICE_DARK = window.matchMedia('(prefers-color-scheme: dark)');
  var btn = document.querySelector('[data-pp-theme]');
  function device() { return DEVICE_DARK.matches ? 'dark' : 'light'; }
  function shown() { return document.documentElement.getAttribute('data-theme') || device(); }
  function saved() {
    try { var t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : null; } catch (e) { return null; }
  }
  function apply(pick) {
    var root = document.documentElement;
    if (pick) root.setAttribute('data-theme', pick); else root.removeAttribute('data-theme');
    var scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.content = pick || 'light dark';
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) {
      m.content = BAR[pick || (/dark/.test(m.media) ? 'dark' : 'light')];
    });
    if (!btn) return;
    var dark = shown() === 'dark';
    var label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    var use = btn.querySelector('use');
    if (use) use.setAttribute('href', '/icons.svg#hi-' + (dark ? 'sun' : 'moon'));
  }
  if (btn) {
    btn.hidden = false;
    apply(saved());
    btn.addEventListener('click', function () {
      var want = shown() === 'dark' ? 'light' : 'dark';
      var pick = want === device() ? null : want;
      try { if (pick) localStorage.setItem(KEY, pick); else localStorage.removeItem(KEY); } catch (e) {}
      apply(pick);
    });
    DEVICE_DARK.addEventListener('change', function () { apply(document.documentElement.getAttribute('data-theme')); });
    window.addEventListener('storage', function (e) { if (e.key === KEY || e.key === null) apply(saved()); });
  }
})();
