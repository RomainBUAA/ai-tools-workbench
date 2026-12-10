/**
 * Small, framework-free helpers shared by every page.
 * Loaded with `defer`, after tools.js.
 */
(function () {
  'use strict';

  /* ---------- theme ---------- */
  var KEY = 'aitools-theme';
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    var btn = document.querySelector('[data-theme-toggle]');
    if (btn) {
      btn.textContent = t === 'dark' ? '☀' : '☾';
      btn.setAttribute('aria-label', t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    }
  }
  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(KEY); } catch (e) {}
    var t = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    applyTheme(t);
    var btn = document.querySelector('[data-theme-toggle]');
    if (btn) {
      btn.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        try { localStorage.setItem(KEY, next); } catch (e) {}
      });
    }
  }

  /* ---------- mobile menu ---------- */
  function initMenu() {
    var btn = document.querySelector('[data-menu-toggle]');
    var nav = document.getElementById('top-nav');
    if (!btn || !nav) return;
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.addEventListener('click', function (e) {
      if (e.target.tagName === 'A') { nav.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); }
    });
  }

  /* ---------- copy to clipboard with fallback ---------- */
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); resolve(); }
      catch (e) { reject(e); }
      finally { document.body.removeChild(ta); }
    });
  }

  function flash(btn, msg) {
    if (!btn) return;
    var old = btn.textContent;
    btn.textContent = msg || 'Copied';
    btn.disabled = true;
    setTimeout(function () { btn.textContent = old; btn.disabled = false; }, 1400);
  }

  /* ---------- download helper ---------- */
  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* ---------- affiliate links: read aff_links.json once ---------- */
  var affCache = null;
  function loadAff(cb) {
    if (affCache) { cb(affCache); return; }
    fetch('aff_links.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) { affCache = d; cb(d); })
      .catch(function () { cb(null); });
  }

  function href(tool) {
    return (tool.affiliateUrl && tool.affiliateUrl.trim()) ? tool.affiliateUrl.trim() : tool.officialUrl;
  }

  /* ---------- year stamp ---------- */
  function initYear() {
    document.querySelectorAll('[data-year]').forEach(function (el) { el.textContent = '2026'; });
  }

  /* ---------- analytics: outbound & affiliate click tracking ---------- */
  function trackEvent(name, params) {
    if (typeof window.gtag === 'function') {
      try {
        window.gtag('event', name, params || {});
      } catch (e) {}
    }
  }

  function initTracking() {
    function handleLink(e) {
      if (e.type === 'auxclick' && e.button !== 1) return;
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var rawHref = a.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(rawHref)) return;
      var parsed;
      try { parsed = new URL(rawHref); } catch (err) { return; }
      if (parsed.hostname === window.location.hostname) return;
      var rel = (a.getAttribute('rel') || '').toLowerCase();
      var isAff = rel.indexOf('sponsored') !== -1 ||
        /[?&](?:via|fpr|sa|ref|aff)=/i.test(rawHref) ||
        parsed.hostname === 'try.elevenlabs.io';
      var toolName = a.getAttribute('data-aff') || a.getAttribute('data-tool') || parsed.hostname;
      var ctaSlot = a.getAttribute('data-cta') || 'home_link';
      trackEvent(isAff ? 'affiliate_click' : 'outbound_click', {
        tool_name: toolName,
        is_affiliate: isAff ? 'yes' : 'no',
        link_url: rawHref,
        link_domain: parsed.hostname,
        page_path: window.location.pathname,
        cta_slot: ctaSlot,
        cta_text: (a.textContent || '').trim().slice(0, 60),
        transport_type: 'beacon'
      });
    }
    document.addEventListener('click', handleLink, true);
    document.addEventListener('auxclick', handleLink, true);
  }

  /* ---------- deep link: scroll to hash target after load ---------- */
  document.addEventListener('DOMContentLoaded', function () {
    initTheme();
    initMenu();
    initYear();
    initTracking();
  });

  window.Site = {
    copyText: copyText,
    flash: flash,
    download: download,
    loadAff: loadAff,
    href: href,
    trackEvent: trackEvent
  };
})();
