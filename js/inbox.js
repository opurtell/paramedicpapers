/* Owner inbox (inbox.html, 2 Jan 2027). Lists greg's pipeline notices from
   api.paramedicpapers.com/api/admin/inbox. The API checks the Google sign-in
   and the owner's email server-side; this file holds nothing private.
   Builds the DOM with textContent only (no HTML from data). */
(function () {
  'use strict';
  var API = (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
    ? 'http://localhost:8787' : 'https://api.paramedicpapers.com';
  var root = document.getElementById('root');
  var sub = document.getElementById('sub');
  var filters = document.getElementById('filters');
  var markAll = document.getElementById('markall');
  var source = '';
  var fmt = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Sydney', weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false
  });

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'include';
    return fetch(API + path, opts).then(function (r) {
      if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
      return r.json();
    });
  }

  function message(text, link) {
    root.replaceChildren();
    var box = el('div', 'msg', text);
    if (link) { box.appendChild(document.createTextNode(' ')); var a = el('a', null, link[0]); a.href = link[1]; box.appendChild(a); }
    root.appendChild(box);
  }

  function markRead(body) {
    return api('/api/admin/inbox/read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
  }

  function renderFilters(data) {
    filters.replaceChildren();
    var all = [{ source: '', n: data.sources.reduce(function (t, s) { return t + s.n; }, 0), unread: data.unread }]
      .concat(data.sources);
    all.forEach(function (s) {
      var b = el('button', 'chip', s.source || 'All');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(s.source === source));
      if (s.unread) b.appendChild(el('span', 'n', String(s.unread) + ' new'));
      b.addEventListener('click', function () { source = s.source; load(); });
      filters.appendChild(b);
    });
    markAll.hidden = !data.unread;
  }

  function card(n) {
    var c = el('article', 'notice ' + n.level + (n.read ? '' : ' unread'));
    var meta = el('div', 'meta');
    meta.appendChild(el('span', 'src', n.source));
    meta.appendChild(el('time', null, fmt.format(new Date(n.created))));
    if (n.level !== 'info') meta.appendChild(el('span', 'tag', n.level === 'alert' ? 'needs attention' : 'warning'));
    if (n.telegram) meta.appendChild(el('span', 'tag', 'also on Telegram'));
    if (!n.read) meta.appendChild(el('span', 'tag', 'new'));
    c.appendChild(meta);
    c.appendChild(el('p', 'text', n.text));
    if (n.link && /^https:\/\//.test(n.link)) {
      var a = el('a', null, n.link.replace(/^https:\/\//, ''));
      a.href = n.link; a.rel = 'noopener';
      c.appendChild(a);
    }
    return c;
  }

  function render(data, append) {
    if (!append) root.replaceChildren();
    var old = root.querySelector('.more');
    if (old) old.remove();
    if (!data.notices.length && !append) { message('Nothing here yet.'); return; }
    data.notices.forEach(function (n) { root.appendChild(card(n)); });
    if (data.notices.length === 100) {
      var more = el('button', 'more', 'Older notices');
      more.type = 'button';
      more.addEventListener('click', function () {
        var last = data.notices[data.notices.length - 1].id;
        api('/api/admin/inbox?limit=100&before=' + last + (source ? '&source=' + encodeURIComponent(source) : ''))
          .then(function (d) { render(d, true); });
      });
      root.appendChild(more);
    }
    // Opening the page reads what it shows.
    var unread = data.notices.filter(function (n) { return !n.read; }).map(function (n) { return n.id; });
    if (unread.length) markRead({ ids: unread }).catch(function () {});
  }

  function load() {
    api('/api/admin/inbox?limit=100' + (source ? '&source=' + encodeURIComponent(source) : ''))
      .then(function (data) {
        sub.textContent = data.unread ? data.unread + ' new since you last looked.' : 'All caught up.';
        renderFilters(data);
        render(data, false);
      })
      .catch(function (e) {
        filters.replaceChildren();
        if (e.status === 401) { sub.textContent = 'Not signed in.'; message('Sign in with Google on the Account page, then come back.', ['Account', '/#account']); }
        else if (e.status === 403) { sub.textContent = ''; message('This page is only available to the site owner.'); }
        else { sub.textContent = ''; message("Couldn't load the inbox (" + e.message + '). Try again in a minute.'); }
      });
  }

  markAll.addEventListener('click', function () {
    markRead({ all: true }).then(load).catch(function () {});
  });
  load();
})();
