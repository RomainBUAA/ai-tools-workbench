/* UI wiring for index.html. All math lives in tools.js. */
(function () {
  'use strict';
  var T = window.SiteTools, S = window.Site;
  var $ = function (id) { return document.getElementById(id); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  /* ================= TOOL 1: COST ================= */
  function costCfg() {
    return {
      requests: Number($('c-req').value) || 0,
      inputTokens: Number($('c-in').value) || 0,
      outputTokens: Number($('c-out').value) || 0,
      cachedFrac: (Number($('c-cache').value) || 0) / 100
    };
  }

  var lastRows = [];

  function renderCost() {
    var cfg = costCfg();
    var rows = T.compareAll(cfg);
    lastRows = rows;
    var body = $('c-body');
    var best = rows.length && rows[0].monthly > 0 ? rows[0].monthly : -1;

    body.innerHTML = rows.map(function (r) {
      var isBest = best > 0 && r.monthly === best;
      return '<tr' + (isBest ? ' class="best"' : '') + '>' +
        '<td>' + T.escapeHtml(r.name) + '</td>' +
        '<td style="color:var(--fg-soft)">' + T.escapeHtml(r.vendor) + '</td>' +
        '<td class="num">' + T.money(r.perRequest) + '</td>' +
        '<td class="num"><strong>' + T.money(r.monthly) + '</strong></td>' +
        '<td class="num">' + T.money(r.yearly) + '</td>' +
        '<td class="num">' + Math.round(r.inputShare * 100) + '%</td>' +
        '<td>' + (r.cachingSupported
          ? '<span class="badge ' + (r.cachingApplied ? 'ok' : 'neutral') + '">' + (r.cachingApplied ? 'applied' : 'ready') + '</span>'
          : '<span class="badge neutral">none</span>') + '</td>' +
      '</tr>';
    }).join('');

    var monthlyTokens = cfg.requests * (cfg.inputTokens + cfg.outputTokens);
    if (rows.length && rows[0].monthly > 0) {
      $('c-stat-cheap').textContent = T.money(rows[0].monthly);
      $('c-stat-delta').textContent = T.money(rows[rows.length - 1].monthly - rows[0].monthly);
    } else {
      $('c-stat-cheap').textContent = '$0';
      $('c-stat-delta').textContent = '$0';
    }
    $('c-stat-tokens').textContent = T.num(monthlyTokens);
  }

  function costTableText() {
    var cfg = costCfg();
    var head = ['Model', 'Vendor', 'Per request', 'Monthly', 'Yearly', 'Input share'].join('\t');
    var lines = lastRows.map(function (r) {
      return [r.name, r.vendor, T.money(r.perRequest), T.money(r.monthly), T.money(r.yearly), Math.round(r.inputShare * 100) + '%'].join('\t');
    });
    return 'LLM API cost estimate (USD)\n' +
      'Workload: ' + T.num(cfg.requests) + ' req/mo, ' + T.num(cfg.inputTokens) + ' in + ' + T.num(cfg.outputTokens) + ' out tokens, cache hit ' + Math.round(cfg.cachedFrac * 100) + '%\n\n' +
      head + '\n' + lines.join('\n');
  }

  function initCost() {
    ['c-req', 'c-in', 'c-out'].forEach(function (id) {
      $(id).addEventListener('input', renderCost);
    });
    $('c-cache').addEventListener('input', function () {
      $('c-cache-val').textContent = this.value + '%';
      renderCost();
    });
    $('c-estimate').addEventListener('click', function () {
      var txt = $('c-sample').value;
      var msg = $('c-estimate-msg');
      msg.hidden = false;
      if (!txt.trim()) {
        msg.className = 'err';
        msg.textContent = 'Paste a sample prompt first.';
        return;
      }
      var n = T.estimateTokens(txt);
      $('c-in').value = n;
      msg.className = 'okmsg';
      msg.textContent = 'Estimated ' + T.num(n) + ' input tokens (' + T.num(txt.length) + ' chars). Approximate, ±5–15%.';
      renderCost();
    });
    $('c-copy').addEventListener('click', function () {
      var btn = this;
      S.copyText(costTableText()).then(function () { S.flash(btn, 'Copied table'); })
        .catch(function () { S.flash(btn, 'Copy failed'); });
    });
    renderCost();
  }

  /* ================= TOOL 2: PROMPT ================= */
  var varValues = {};

  function renderVars() {
    var tpl = $('p-tpl').value;
    var names = T.extractVariables(tpl);
    var box = $('p-vars');
    var existing = {};
    $$('#p-vars input').forEach(function (i) { existing[i.dataset.k] = i.value; });

    box.innerHTML = '';
    if (!names.length) {
      box.innerHTML = '<span style="font-size:12.5px;color:var(--fg-faint)">No <code>{{variables}}</code> found yet.</span>';
    }
    names.forEach(function (name) {
      var wrap = document.createElement('label');
      wrap.className = 'fld';
      wrap.style.marginBottom = '0';
      var span = document.createElement('span');
      span.textContent = name;
      var input = document.createElement('input');
      input.type = 'text';
      input.dataset.k = name;
      input.value = varValues[name] !== undefined ? varValues[name] : (existing[name] || '');
      input.placeholder = 'value for ' + name;
      input.addEventListener('input', function () {
        varValues[name] = this.value;
        renderPreview();
      });
      wrap.appendChild(span);
      wrap.appendChild(input);
      box.appendChild(wrap);
    });
    renderPreview();
  }

  function renderPreview() {
    var tpl = $('p-tpl').value;
    var out = T.fillTemplate(tpl, varValues);
    $('p-preview').textContent = out || '(empty)';
    var tok = T.estimateTokens(out);
    $('p-tok').textContent = T.num(tok) + ' tokens';
    $('p-chars').textContent = T.num(out.length) + ' chars';
  }

  function initPrompt() {
    $('p-tpl').value = 'You are a {{role}}.\nAnswer for {{audience}} in a {{tone}} tone.\nKeep the reply under {{max_words}} words.\n\nQuestion: {{question}}';
    varValues = { role: 'senior support engineer', audience: 'non-technical customers', tone: 'calm and direct', max_words: '120', question: 'How do I rotate my API key?' };
    renderVars();
    $('p-tpl').addEventListener('input', renderVars);
    $('p-copy').addEventListener('click', function () {
      var btn = this;
      S.copyText($('p-preview').textContent).then(function () { S.flash(btn, 'Copied'); });
    });
  }

  /* ================= TOOL 2b: DIFF ================= */
  function renderDiff() {
    var a = $('d-a').value, b = $('d-b').value;
    var only = $('d-only').checked;
    var out = $('d-out');
    var res = T.diffLines(a, b);

    if (res.tooLarge) {
      out.innerHTML = '<div style="padding:14px;color:var(--bad);font-size:13px">Inputs are too large to diff safely in the browser (over ~2000 × 2000 lines). Trim them first.</div>';
      return;
    }
    if (!a && !b) {
      out.innerHTML = '<div style="padding:14px;color:var(--fg-faint);font-size:13px">Paste two prompt versions above.</div>';
      return;
    }

    out.innerHTML = res.rows.map(function (r) {
      if (only && r.t === 'same') return '';
      var sign = r.t === 'add' ? '+' : r.t === 'del' ? '−' : ' ';
      var ln = (r.na || r.nb || '');
      return '<div class="diff-line ' + r.t + '">' +
        '<span class="ln">' + ln + '</span>' +
        '<span class="tx">' + sign + ' ' + T.escapeHtml(r.a) + '</span>' +
      '</div>';
    }).join('') || '<div style="padding:14px;color:var(--fg-faint);font-size:13px">No differences.</div>';

    $('d-added').textContent = '+' + res.added;
    $('d-removed').textContent = '−' + res.removed;
    var ta = T.estimateTokens(a), tb = T.estimateTokens(b);
    var delta = tb - ta;
    $('d-tok').textContent = 'Δ ' + (delta > 0 ? '+' : '') + T.num(delta) + ' tokens';
  }

  function initDiff() {
    $('d-a').value = 'Summarise the customer email in three bullet points.\nUse British spelling.\nReturn plain text.';
    $('d-b').value = 'Summarise the customer email in up to five bullet points.\nUse British spelling and keep each bullet under 20 words.\nReturn plain text.\nIf the email contains a refund request, flag it first.';
    ['d-a', 'd-b'].forEach(function (id) { $(id).addEventListener('input', renderDiff); });
    $('d-only').addEventListener('change', renderDiff);
    renderDiff();
  }

  /* ================= TOOL 3: JSON ================= */
  function initJson() {
    $('j-in').value = '{"meta":{"generated":"2026-11-28","count":2},"items":[{"id":1,"name":"alpha","tags":["a","b"]},{"id":2,"name":"beta","tags":[]}]}';

    function doFormat(mode) {
      var r = T.jsonFormat($('j-in').value, mode);
      if (r.ok) {
        $('j-out').textContent = r.out;
        $('j-out').style.color = '';
        $('j-msg').className = 'badge ok';
        $('j-msg').textContent = 'valid · ' + T.num(r.bytes) + ' bytes';
      } else {
        $('j-out').textContent = '';
        $('j-msg').className = 'badge bad';
        $('j-msg').textContent = 'invalid: ' + r.error;
      }
    }

    $('j-pretty').addEventListener('click', function () { doFormat('pretty'); });
    $('j-min').addEventListener('click', function () { doFormat('min'); });
    $('j-validate').addEventListener('click', function () {
      var r = T.jsonFormat($('j-in').value, 'pretty');
      if (r.ok) {
        var v = JSON.parse($('j-in').value);
        var st = T.jsonPathCount(v);
        $('j-msg').className = 'badge ok';
        $('j-msg').textContent = 'valid · ' + T.num(st.nodes) + ' nodes · depth ' + st.maxDepth + ' · ' + T.num(st.keys) + ' keys';
        $('j-out').textContent = 'Valid JSON.\n\nNodes: ' + st.nodes + '\nMax depth: ' + st.maxDepth + '\nObject keys: ' + st.keys + '\nSize: ' + T.num(r.bytes) + ' bytes';
      } else {
        $('j-msg').className = 'badge bad';
        $('j-msg').textContent = 'invalid: ' + r.error;
        $('j-out').textContent = '';
      }
    });
    $('j-copy').addEventListener('click', function () {
      var btn = this;
      S.copyText($('j-out').textContent || $('j-in').value).then(function () { S.flash(btn, 'Copied'); });
    });
    $('j-dl').addEventListener('click', function () {
      var r = T.jsonFormat($('j-in').value, 'pretty');
      if (!r.ok) { $('j-msg').className = 'badge bad'; $('j-msg').textContent = 'invalid: ' + r.error; return; }
      S.download('data.json', r.out, 'application/json');
    });
    $('j-in').addEventListener('input', function () {
      var r = T.jsonFormat($('j-in').value, 'pretty');
      $('j-msg').className = 'badge ' + (r.ok ? 'ok' : 'bad');
      $('j-msg').textContent = r.ok ? 'valid' : 'parsing…';
    });
    doFormat('pretty');
  }

  /* ================= TOOL 3b: CSV ================= */
  function initCsv() {
    $('csv-in').value = '[{"name":"alpha","users":12,"plan":"free"},{"name":"beta","users":3,"plan":"pro, annual"}]';

    $('csv-to').addEventListener('click', function () {
      var r = T.jsonToCsv($('csv-in').value);
      if (!r.ok) { $('csv-msg').className = 'badge bad'; $('csv-msg').textContent = r.error; return; }
      $('csv-out').value = r.out;
      $('csv-msg').className = 'badge ok';
      $('csv-msg').textContent = r.rows + ' rows × ' + r.cols + ' cols';
    });
    $('csv-from').addEventListener('click', function () {
      var r = T.csvToJson($('csv-in').value);
      if (!r.ok) { $('csv-msg').className = 'badge bad'; $('csv-msg').textContent = r.error; return; }
      $('csv-out').value = r.out;
      $('csv-msg').className = 'badge ok';
      $('csv-msg').textContent = r.rows + ' rows → JSON';
    });
    $('csv-copy').addEventListener('click', function () {
      var btn = this;
      S.copyText($('csv-out').value).then(function () { S.flash(btn, 'Copied'); });
    });
    $('csv-dl').addEventListener('click', function () {
      var v = $('csv-out').value;
      if (!v) { $('csv-msg').className = 'badge bad'; $('csv-msg').textContent = 'nothing to download'; return; }
      var isJson = v.trim().charAt(0) === '[' || v.trim().charAt(0) === '{';
      S.download(isJson ? 'data.json' : 'data.csv', v, isJson ? 'application/json' : 'text/csv');
    });
  }

  /* ================= TOOL 3c: REGEX ================= */
  function initRegex() {
    $('re-in').value = 'Contact alice@example.com or bob.smith+tag@mail.co.uk today.\nSecond line: invalid@, ok@site.io';

    function flags() {
      return ['g', 'i', 'm', 's'].filter(function (f) {
        var el = $('f-' + f);
        /* g is forced on by regexMatches; show state from checkbox */
        return el && el.checked;
      }).join('');
    }
    var lastMatches = [];
    function run() {
      var pat = $('re-pat').value;
      var text = $('re-in').value;
      var r = T.regexMatches(pat, flags().replace('g', ''), text);
      if (!r.ok) {
        $('re-msg').className = 'badge bad';
        $('re-msg').textContent = 'invalid regex: ' + r.error;
        $('re-out').innerHTML = T.escapeHtml(text);
        $('re-detail').textContent = '';
        lastMatches = [];
        return;
      }
      lastMatches = r.hits;
      $('re-msg').className = 'badge ' + (r.hits.length ? 'ok' : 'neutral');
      $('re-msg').textContent = r.hits.length + ' match' + (r.hits.length === 1 ? '' : 'es');
      $('re-out').innerHTML = T.highlight(text, r.hits);
      $('re-detail').textContent = r.hits.length
        ? r.hits.map(function (h, i) {
            return '#' + (i + 1) + '  @' + h.index + '  "' + h.text + '"' +
              (h.groups.length ? '\n    groups: ' + JSON.stringify(h.groups) : '');
          }).join('\n')
        : 'No matches.';
    }
    ['re-pat', 're-in'].forEach(function (id) { $(id).addEventListener('input', run); });
    ['f-g', 'f-i', 'f-m', 'f-s'].forEach(function (id) { $(id).addEventListener('change', run); });
    $('re-copy').addEventListener('click', function () {
      var btn = this;
      S.copyText(lastMatches.map(function (h) { return h.text; }).join('\n')).then(function () { S.flash(btn, 'Copied'); });
    });
    run();
  }

  /* ================= TABS ================= */
  function initTabs() {
    var tabs = $$('.tabs [role="tab"]');
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        tabs.forEach(function (t) {
          t.setAttribute('aria-selected', 'false');
          var p = document.getElementById(t.getAttribute('aria-controls'));
          if (p) p.hidden = true;
        });
        tab.setAttribute('aria-selected', 'true');
        var panel = document.getElementById(tab.getAttribute('aria-controls'));
        if (panel) panel.hidden = false;
      });
    });
  }

  /* ================= PICKS ================= */
  function renderPicks(data) {
    var root = $('picks-root');
    if (!data || !data.categories) {
      root.innerHTML = '<div class="notice"><strong>Could not load aff_links.json.</strong> Serve the folder over HTTP (for example <code>python3 -m http.server</code>) so the browser can fetch the link map.</div>';
      return;
    }
    root.innerHTML = data.categories.map(function (cat) {
      return '<div class="cat">' +
        '<h3>' + T.escapeHtml(cat.title) + '</h3>' +
        '<p>' + T.escapeHtml(cat.blurb) + '</p>' +
        '<div class="cards">' +
        cat.tools.map(function (t) {
          var url = S.href(t);
          var isAff = !!(t.affiliateUrl && t.affiliateUrl.trim());
          return '<div class="card">' +
            '<h4>' + T.escapeHtml(t.name) + '</h4>' +
            '<div class="price">' + T.escapeHtml(t.pricing) + '</div>' +
            '<div class="for">' + T.escapeHtml(t.bestFor) + '</div>' +
            '<div class="comm">' + T.escapeHtml(t.commission) + '</div>' +
            '<a class="btn sm" data-aff="' + T.escapeHtml(t.name) + '" data-cta="picks_card" href="' + T.escapeHtml(url) + '" rel="' + (isAff ? 'sponsored ' : '') + 'noopener nofollow" target="_blank">' +
              (isAff ? 'Visit site · aff →' : 'Visit official site →') + '</a>' +
          '</div>';
        }).join('') +
        '</div></div>';
    }).join('');

    if (data.disclosure && data.disclosure.ftc) {
      var note = document.getElementById('disclosure-short');
      if (note) note.setAttribute('title', data.disclosure.ftc);
    }
  }

  /* ================= BOOT ================= */
  document.addEventListener('DOMContentLoaded', function () {
    initCost();
    initPrompt();
    initDiff();
    initTabs();
    initJson();
    initCsv();
    initRegex();
    S.loadAff(renderPicks);
  });
})();
