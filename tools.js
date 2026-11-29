/* Pure calculation core. No DOM access here so it can be unit-tested in node. */
(function (root) {
  'use strict';

  /* ---------------- pricing table (USD per 1M tokens) ----------------
     Sources are listed per model so a reviewer can re-check them.
     cachedIn = price per 1M cached-input tokens (0 when the vendor has no caching). */
  var MODELS = [
    { id: 'gpt-4.1',      name: 'GPT-4.1',           vendor: 'OpenAI',    in: 2.00,  out: 8.00,  cachedIn: 0.50,  caching: true,  src: 'https://developers.openai.com/api/docs/pricing' },
    { id: 'gpt-4o',       name: 'GPT-4o',            vendor: 'OpenAI',    in: 2.50,  out: 10.00, cachedIn: 1.25,  caching: true,  src: 'https://developers.openai.com/api/docs/pricing' },
    { id: 'o3-mini',      name: 'o3-mini',           vendor: 'OpenAI',    in: 1.10,  out: 4.40,  cachedIn: 0.55,  caching: true,  src: 'https://developers.openai.com/api/docs/pricing' },
    { id: 'claude-sonnet',name: 'Claude Sonnet 4.5', vendor: 'Anthropic', in: 3.00,  out: 15.00, cachedIn: 0.30,  caching: true,  src: 'https://www.anthropic.com/news/claude-sonnet-4-5' },
    { id: 'claude-haiku', name: 'Claude 3.5 Haiku',  vendor: 'Anthropic', in: 0.80,  out: 4.00,  cachedIn: 0.08,  caching: true,  src: 'https://www.anthropic.com/news/3-5-models-and-computer-use' },
    { id: 'gemini-2.5-pro',  name: 'Gemini 2.5 Pro',   vendor: 'Google',  in: 1.25,  out: 10.00, cachedIn: 0.31,  caching: true,  src: 'https://ai.google.dev/gemini-api/docs/pricing' },
    { id: 'gemini-2.5-flash',name: 'Gemini 2.5 Flash', vendor: 'Google',  in: 0.30,  out: 2.50,  cachedIn: 0.075, caching: true,  src: 'https://ai.google.dev/gemini-api/docs/pricing' },
    { id: 'deepseek-flash',  name: 'deepseek-flash',  vendor: 'DeepSeek',  in: 0.15,  out: 0.60,  cachedIn: 0.003, caching: true,  src: 'https://api-docs.deepseek.com/quick_start/pricing' },
    { id: 'deepseek-v4-pro', name: 'deepseek-v4-pro', vendor: 'DeepSeek',  in: 0.66,  out: 1.98,  cachedIn: 0.022, caching: true,  src: 'https://api-docs.deepseek.com/quick_start/pricing' },
    { id: 'qwen-plus',    name: 'Qwen-Plus',         vendor: 'Alibaba',   in: 0.40,  out: 1.20,  cachedIn: 0,     caching: false, src: 'https://www.alibabacloud.com/help/en/model-studio/billing-for-model-studio' }
  ];

  /* ---------------- token estimation ----------------
     Heuristic, documented in the UI. English ~4 chars/token, CJK ~1.5 chars/token,
     code is denser. We blend by character class instead of pretending to be exact. */
  function estimateTokens(text) {
    if (!text) return 0;
    var cjk = 0, codeish = 0, other = 0;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c >= 0x2e80 && c <= 0x9fff) cjk++;
      else if (c >= 0x3000 && c <= 0x30ff) cjk++;
      else if (c >= 0xac00 && c <= 0xd7af) cjk++;
      else if (c >= 0xff00 && c <= 0xffef) cjk++;
      else if ('{}[]();<>=+*/\\|&!$#@`~^%'.indexOf(text[i]) !== -1) codeish++;
      else other++;
    }
    var words = (text.match(/[A-Za-z0-9_]+/g) || []).length;
    var wordTokens = words * 1.32;              /* ~0.75 words per token on prose */
    var punctTokens = (other + codeish) / 4.2;  /* spaces and punctuation ride along */
    var cjkTokens = cjk * 0.68;                 /* CJK ~1.5 chars per token */
    var est = wordTokens + punctTokens + cjkTokens;
    return Math.max(text.length ? 1 : 0, Math.round(est));
  }

  /* ---------------- cost model ---------------- */
  function monthlyCost(m, cfg) {
    var req = Math.max(0, cfg.requests || 0);
    var inTok = Math.max(0, cfg.inputTokens || 0);
    var outTok = Math.max(0, cfg.outputTokens || 0);
    var cachedFrac = m.caching ? Math.min(1, Math.max(0, cfg.cachedFrac || 0)) : 0;

    var freshIn = inTok * (1 - cachedFrac);
    var cachedIn = inTok * cachedFrac;
    var inCost = (freshIn / 1e6) * m.in + (cachedIn / 1e6) * (m.cachedIn || 0);
    var outCost = (outTok / 1e6) * m.out;
    var perRequest = inCost + outCost;

    return {
      id: m.id,
      name: m.name,
      vendor: m.vendor,
      perRequest: perRequest,
      monthly: perRequest * req,
      yearly: perRequest * req * 12,
      inputShare: perRequest > 0 ? inCost / perRequest : 0,
      cachingApplied: m.caching && cachedFrac > 0,
      cachingSupported: !!m.caching
    };
  }

  function compareAll(cfg) {
    var rows = MODELS.map(function (m) { return monthlyCost(m, cfg); });
    rows.sort(function (a, b) { return a.monthly - b.monthly; });
    return rows;
  }

  /* ---------------- prompt templating ---------------- */
  function extractVariables(tpl) {
    var out = [], seen = {};
    var re = /\{\{\s*([A-Za-z0-9_.\-]+)\s*\}\}/g, m;
    while ((m = re.exec(tpl || '')) !== null) {
      if (!seen[m[1]]) { seen[m[1]] = 1; out.push(m[1]); }
    }
    return out;
  }

  function fillTemplate(tpl, vars) {
    return (tpl || '').replace(/\{\{\s*([A-Za-z0-9_.\-]+)\s*\}\}/g, function (all, k) {
      return (vars && vars[k] !== undefined && vars[k] !== '') ? vars[k] : all;
    });
  }

  /* ---------------- line diff (LCS) ---------------- */
  function diffLines(a, b) {
    var A = (a || '').split('\n'), B = (b || '').split('\n');
    var n = A.length, m = B.length;
    /* guard: keep the table bounded so the page never freezes */
    if (n * m > 4000000) {
      return { rows: [], tooLarge: true };
    }
    var dp = new Array(n + 1);
    for (var i = 0; i <= n; i++) dp[i] = new Uint32Array(m + 1);
    for (i = n - 1; i >= 0; i--) {
      for (var j = m - 1; j >= 0; j--) {
        dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    var rows = [], ai = 0, bi = 0, added = 0, removed = 0;
    while (ai < n && bi < m) {
      if (A[ai] === B[bi]) { rows.push({ t: 'same', a: A[ai] }); ai++; bi++; }
      else if (dp[ai + 1][bi] >= dp[ai][bi + 1]) { rows.push({ t: 'del', a: A[ai] }); ai++; removed++; }
      else { rows.push({ t: 'add', a: B[bi] }); bi++; added++; }
    }
    while (ai < n) { rows.push({ t: 'del', a: A[ai++] }); removed++; }
    while (bi < m) { rows.push({ t: 'add', a: B[bi++] }); added++; }

    /* annotate line numbers for both sides */
    var la = 0, lb = 0;
    rows.forEach(function (r) {
      if (r.t === 'same') { r.na = ++la; r.nb = ++lb; }
      else if (r.t === 'del') { r.na = ++la; r.nb = null; }
      else { r.na = null; r.nb = ++lb; }
    });
    return { rows: rows, added: added, removed: removed, tooLarge: false };
  }

  /* ---------------- JSON ---------------- */
  function jsonFormat(text, mode) {
    var v;
    try { v = JSON.parse(text); }
    catch (e) { return { ok: false, error: e.message }; }
    var indent = mode === 'min' ? 0 : 2;
    var out = (mode === 'min') ? JSON.stringify(v) : JSON.stringify(v, null, indent);
    return { ok: true, out: out, bytes: new TextEncoder().encode(out).length };
  }

  function jsonPathCount(v) {
    var count = 0, depth = 0, keys = 0;
    (function walk(x, d) {
      count++;
      if (d > depth) depth = d;
      if (x && typeof x === 'object') {
        if (Array.isArray(x)) x.forEach(function (c) { walk(c, d + 1); });
        else Object.keys(x).forEach(function (k) { keys++; walk(x[k], d + 1); });
      }
    })(v, 0);
    return { nodes: count, maxDepth: depth, keys: keys };
  }

  /* ---------------- CSV ---------------- */
  function csvEscape(v) {
    var s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function jsonToCsv(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { return { ok: false, error: e.message }; }
    if (!Array.isArray(data)) {
      if (data && typeof data === 'object') {
        var k0 = Object.keys(data);
        var allArr = k0.length > 0 && k0.every(function (k) { return Array.isArray(data[k]); });
        if (allArr) {
          /* flatten {col: [..]} into rows */
          var len = Math.min.apply(null, k0.map(function (k) { return data[k].length; }));
          var rows0 = [];
          for (var r = 0; r < len; r++) {
            var o = {};
            k0.forEach(function (k) { o[k] = data[k][r]; });
            rows0.push(o);
          }
          data = rows0;
        } else {
          data = [data];
        }
      } else {
        return { ok: false, error: 'Top-level JSON must be an array of objects (or one object).' };
      }
    }
    if (data.length === 0) return { ok: true, out: '', rows: 0 };
    if (typeof data[0] !== 'object' || data[0] === null) {
      return { ok: false, error: 'Array items must be objects to become CSV rows.' };
    }
    var cols = [];
    data.forEach(function (row) {
      Object.keys(row).forEach(function (k) { if (cols.indexOf(k) === -1) cols.push(k); });
    });
    var lines = [cols.map(csvEscape).join(',')];
    data.forEach(function (row) {
      lines.push(cols.map(function (c) {
        var v = row[c];
        if (v && typeof v === 'object') v = JSON.stringify(v);
        return csvEscape(v);
      }).join(','));
    });
    return { ok: true, out: lines.join('\n'), rows: data.length, cols: cols.length };
  }

  function parseCsvLine(line) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (q) {
        if (ch === '"') {
          if (line[i + 1] === '"') { cur += '"'; i++; }
          else q = false;
        } else cur += ch;
      } else {
        if (ch === '"') q = true;
        else if (ch === ',') { out.push(cur); cur = ''; }
        else cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  function csvToJson(text) {
    var lines = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    if (!lines.length) return { ok: false, error: 'Empty input.' };
    var head = parseCsvLine(lines[0]);
    if (head.length < 1 || (head.length === 1 && !head[0].trim())) {
      return { ok: false, error: 'First line must be a comma-separated header.' };
    }
    var rows = [];
    for (var i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '') continue;
      var cells = parseCsvLine(lines[i]);
      var o = {};
      head.forEach(function (h, k) {
        var v = cells[k] === undefined ? '' : cells[k];
        if (v !== '' && v.trim() !== '' && !isNaN(Number(v)) && /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v.trim())) {
          o[h.trim()] = Number(v);
        } else {
          o[h.trim()] = v;
        }
      });
      rows.push(o);
    }
    return { ok: true, out: JSON.stringify(rows, null, 2), rows: rows.length };
  }

  /* ---------------- regex ---------------- */
  function regexMatches(pattern, flags, text) {
    if (!pattern) return { ok: false, error: 'Pattern is empty.' };
    var re;
    try { re = new RegExp(pattern, flags.indexOf('g') === -1 ? flags + 'g' : flags); }
    catch (e) { return { ok: false, error: e.message }; }
    var hits = [], m, guard = 0;
    while ((m = re.exec(text)) !== null) {
      hits.push({ index: m.index, text: m[0], groups: m.slice(1) });
      if (m[0] === '') re.lastIndex++;
      if (++guard > 10000) break;
    }
    return { ok: true, hits: hits };
  }

  function highlight(text, hits) {
    if (!hits || !hits.length) return escapeHtml(text);
    var out = '', pos = 0;
    hits.forEach(function (h) {
      if (h.index < pos) return;
      out += escapeHtml(text.slice(pos, h.index));
      out += '<mark class="match">' + escapeHtml(h.text) + '</mark>';
      pos = h.index + h.text.length;
    });
    out += escapeHtml(text.slice(pos));
    return out;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- helpers ---------------- */
  function money(n) {
    if (n === 0) return '$0';
    if (n < 0.01) return '$' + n.toFixed(5);
    if (n < 1) return '$' + n.toFixed(4);
    if (n < 100) return '$' + n.toFixed(2);
    return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  function num(n) { return Number(n).toLocaleString('en-US'); }

  var api = {
    MODELS: MODELS,
    estimateTokens: estimateTokens,
    monthlyCost: monthlyCost,
    compareAll: compareAll,
    extractVariables: extractVariables,
    fillTemplate: fillTemplate,
    diffLines: diffLines,
    jsonFormat: jsonFormat,
    jsonPathCount: jsonPathCount,
    jsonToCsv: jsonToCsv,
    csvToJson: csvToJson,
    regexMatches: regexMatches,
    highlight: highlight,
    escapeHtml: escapeHtml,
    money: money,
    num: num
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SiteTools = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
