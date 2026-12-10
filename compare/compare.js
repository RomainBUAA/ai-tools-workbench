/* Shared behaviour for /compare/ pages.
   Reads ../aff_links.json once and fills every [data-aff] CTA.
   Falls back to the official URL when affiliateUrl is empty. */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- theme ---------- */
  var KEY = 'aitools-theme';
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    var b = $('[data-theme-toggle]');
    if (b) { b.textContent = t === 'dark' ? '☀' : '☾'; }
  }
  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(KEY); } catch (e) {}
    var t = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    applyTheme(t);
    var b = $('[data-theme-toggle]');
    if (b) b.addEventListener('click', function () {
      var n = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(n);
      try { localStorage.setItem(KEY, n); } catch (e) {}
    });
  }

  /* ---------- mobile menu ---------- */
  function initMenu() {
    var btn = $('[data-menu-toggle]'), nav = $('#top-nav');
    if (!btn || !nav) return;
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  /* ---------- affiliate CTA fill ---------- */
  function buildIndex(data) {
    var map = {};
    if (!data || !data.categories) return map;
    data.categories.forEach(function (c) {
      c.tools.forEach(function (t) { map[t.name] = t; });
    });
    return map;
  }

  function fillCtas(data) {
    var map = buildIndex(data);
    document.querySelectorAll('[data-aff]').forEach(function (el) {
      var tool = map[el.getAttribute('data-aff')];
      if (!tool) return;
      var isAff = !!(tool.affiliateUrl && tool.affiliateUrl.trim());
      var url = isAff ? tool.affiliateUrl.trim() : tool.officialUrl;
      el.setAttribute('href', url);
      el.setAttribute('rel', (isAff ? 'sponsored ' : '') + 'noopener nofollow');
      el.setAttribute('target', '_blank');
      if (isAff) {
        el.textContent = 'Visit ' + tool.name + ' (affiliate) →';
      } else {
        el.textContent = 'Visit ' + tool.name + ' →';
      }
    });
    /* disclose that no affiliate link is active yet, if that is the case */
    var flag = $('#aff-status');
    if (flag) {
      var any = Object.keys(map).some(function (k) {
        return map[k].affiliateUrl && map[k].affiliateUrl.trim();
      });
      flag.textContent = any
        ? 'This page contains affiliate links.'
        : 'No affiliate links are active on this page yet — every button below goes to the vendor\u2019s official site.';
    }
  }

  function initAff() {
    fetch('../aff_links.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(fillCtas)
      .catch(function () {
        /* Keep the static official hrefs already in the HTML; only note the state. */
        var flag = $('#aff-status');
        if (flag) flag.textContent = 'Affiliate link map could not be loaded; buttons point at official vendor sites.';
        document.querySelectorAll('[data-aff]').forEach(function (el) {
          el.setAttribute('rel', 'noopener nofollow');
          el.setAttribute('target', '_blank');
        });
      });
  }

  function trackLink(a) {
    if (typeof window.gtag !== 'function') return;
    var rawHref = a.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(rawHref)) return;
    var parsed;
    try { parsed = new URL(rawHref); } catch (err) { return; }
    if (parsed.hostname === window.location.hostname) return;
    var rel = (a.getAttribute('rel') || '').toLowerCase();
    var isAff = rel.indexOf('sponsored') !== -1 ||
      /[?&](?:via|fpr|sa|ref|aff)=/i.test(rawHref) ||
      parsed.hostname === 'try.elevenlabs.io';
    var toolName = a.getAttribute('data-aff') || parsed.hostname;
    try {
      window.gtag('event', isAff ? 'affiliate_click' : 'outbound_click', {
        tool_name: toolName,
        is_affiliate: isAff ? 'yes' : 'no',
        link_url: rawHref,
        link_domain: parsed.hostname,
        page_path: window.location.pathname,
        cta_slot: a.hasAttribute('data-aff') ? 'compare_cta' : 'compare_link',
        cta_text: (a.textContent || '').trim().slice(0, 60),
        transport_type: 'beacon'
      });
    } catch (e) {}
  }

  function initTracking() {
    function onEvent(e) {
      if (e.type === 'auxclick' && e.button !== 1) return;
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (a) trackLink(a);
    }
    document.addEventListener('click', onEvent, true);
    document.addEventListener('auxclick', onEvent, true);
  }

  document.addEventListener('DOMContentLoaded', function () {
    initTheme();
    initMenu();
    initAff();
    initTracking();
  });
})();
