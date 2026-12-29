(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./unzip.js'));
  else root.ExcelCore = factory(root.RMUnzip);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (RMUnzip) {
  var ERROR_TYPES = ['#REF!', '#N/A', '#VALUE!', '#DIV/0!', '#NAME?', '#NUM!', '#NULL!'];
  var ERROR_TOKEN_RE = /(#REF!|#N\/A|#VALUE!|#DIV\/0!|#NAME\?|#NUM!|#NULL!)/;
  var ERROR_HINTS = {
    '#REF!': {
      causeHint: '公式引用的单元格或区域已失效，常见于删除行、列或复制公式后引用丢失。',
      fixSuggestion: '检查公式中的引用区域，重新选择有效单元格；不需要旧的引用时直接删除该部分。'
    },
    '#N/A': {
      causeHint: 'VLOOKUP、XLOOKUP、MATCH 等查找函数找不到匹配值。',
      fixSuggestion: '核对查找值的拼写和空格，确认查找区域包含目标值，或给公式套上 IFERROR 显示为空。'
    },
    '#VALUE!': {
      causeHint: '公式参数类型不对，常见于数字和文本、空白或错误单元格直接参与计算。',
      fixSuggestion: '检查参与运算的单元格，把文本数字转成数值或去掉空白/错误值后再计算。'
    },
    '#DIV/0!': {
      causeHint: '除数为 0 或除数单元格为空白。',
      fixSuggestion: '把公式改为 IFERROR(分子/分母, 0)，或先确保分母不为 0。'
    },
    '#NAME?': {
      causeHint: '函数名拼写错误，或公式里用到了未定义的名称。',
      fixSuggestion: '检查函数名拼写（如 SUM、IF、VLOOKUP），中文或含空格的名称需要加引号。'
    },
    '#NUM!': {
      causeHint: '数值超出 Excel 可计算范围，或公式数字参数无效（如负数开平方）。',
      fixSuggestion: '检查数值大小和正负号，调整公式参数或改用更合适的函数。'
    },
    '#NULL!': {
      causeHint: '公式里两个不相交的区域用了空格交集运算符。',
      fixSuggestion: '检查引用区域的冒号和空格写法，确保区域有重叠，或改用逗号分隔参数。'
    }
  };
  function cellValue(cell) {
    if (cell === null || cell === undefined) return '';
    if (typeof cell !== 'object') return cell;
    if ('value' in cell) return cell.value === null || cell.value === undefined ? '' : cell.value;
    if ('v' in cell) return cell.v === null || cell.v === undefined ? '' : cell.v;
    if ('w' in cell) return cell.w === null || cell.w === undefined ? '' : cell.w;
    return '';
  }
  function cellFormula(cell) {
    if (cell && typeof cell === 'object') {
      if (cell.formula) return String(cell.formula);
      if (cell.f) return String(cell.f);
    }
    if (typeof cell === 'string' && cell.charAt(0) === '=') return cell.slice(1);
    return '';
  }
  function colName(index) {
    var n = index + 1, s = '';
    while (n > 0) {
      var r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }
  function formulaText(f) {
    if (!f) return '';
    return f.charAt(0) === '=' ? f : '=' + f;
  }
  function scanFormulaErrors(sheets) {
    var errors = [], errorTypes = [], byType = {};
    var names = sheets && typeof sheets === 'object' ? Object.keys(sheets) : [];
    for (var s = 0; s < names.length; s++) {
      var sheet = names[s];
      var grid = sheets[sheet];
      if (!Array.isArray(grid)) continue;
      for (var r = 0; r < grid.length; r++) {
        var row = grid[r];
        if (!Array.isArray(row)) continue;
        for (var c = 0; c < row.length; c++) {
          var cell = row[c];
          if (cell === null || cell === undefined || cell === '') continue;
          var val = cellValue(cell);
          var f = cellFormula(cell);
          var valStr = typeof val === 'string' ? val.trim() : String(val);
          var m = ERROR_TOKEN_RE.exec(valStr);
          if (!m && f) m = ERROR_TOKEN_RE.exec(f);
          if (!m) continue;
          var errorType = m[1].toUpperCase();
          var hints = ERROR_HINTS[errorType] || { causeHint: '公式计算出错。', fixSuggestion: '检查公式引用和参数。' };
          var item = {
            sheet: sheet,
            cell: colName(c) + (r + 1),
            errorType: errorType,
            formula: formulaText(f),
            rawValue: val === undefined ? '' : val,
            causeHint: hints.causeHint,
            fixSuggestion: hints.fixSuggestion
          };
          errors.push(item);
          byType[errorType] = (byType[errorType] || 0) + 1;
          if (errorTypes.indexOf(errorType) < 0) errorTypes.push(errorType);
        }
      }
    }
    return { errorCount: errors.length, totalErrors: errors.length, errorTypes: errorTypes, byType: byType, errors: errors };
  }

  function decodeXml(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(parseInt(d, 10)); })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  function attrs(tag) {
    var out = {}, re = /([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/g, m;
    while ((m = re.exec(tag))) out[m[1]] = decodeXml(m[2]);
    return out;
  }
  function colIndexFromRef(ref) {
    var m = /^([A-Z]+)/i.exec(String(ref || ''));
    if (!m) return -1;
    var s = m[1].toUpperCase(), n = 0;
    for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }
  function resolveZipPath(baseDir, target) {
    if (!target) return '';
    var t = target.replace(/\\/g, '/');
    if (t.charAt(0) === '/') return t.slice(1);
    var parts = (baseDir ? baseDir.split('/') : []).concat(t.split('/'));
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p || p === '.') continue;
      if (p === '..') out.pop();
      else out.push(p);
    }
    return out.join('/');
  }
  function parseSharedStrings(xml) {
    var list = [];
    if (!xml) return list;
    var siRe = /<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g, m;
    while ((m = siRe.exec(xml))) {
      var chunk = m[1], tRe = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g, tm, text = '';
      while ((tm = tRe.exec(chunk))) text += decodeXml(tm[1]);
      list.push(text);
    }
    return list;
  }
  async function parseXlsx(input) {
    var entries = await RMUnzip.unzipEntries(input);
    var files = {};
    for (var i = 0; i < entries.length; i++) files[entries[i].path] = entries[i].data;
    var decode = RMUnzip.decodeUtf8;
    var wbPath = 'xl/workbook.xml';
    var wbXml = files[wbPath] ? decode(files[wbPath]) : '';
    if (!wbXml) throw new Error('XLSX 缺少 workbook.xml');
    var relsPath = 'xl/_rels/workbook.xml.rels';
    var relsXml = files[relsPath] ? decode(files[relsPath]) : '';
    var relMap = {}, rm, rRe = /<(?:\w+:)?Relationship\b[^>]*>/g;
    while ((rm = rRe.exec(relsXml))) {
      var a = attrs(rm[0]);
      if (a.Id && a.Target) relMap[a.Id] = a.Target;
    }
    var shared = files['xl/sharedStrings.xml'] ? parseSharedStrings(decode(files['xl/sharedStrings.xml'])) : [];
    var sheets = {}, sm, sRe = /<(?:\w+:)?sheet\b[^>]*\/?>/g;
    while ((sm = sRe.exec(wbXml))) {
      var sa = attrs(sm[0]);
      if (!sa.name) continue;
      var rid = sa['r:id'] || sa.id || '';
      var target = relMap[rid];
      if (!target) continue;
      var path = resolveZipPath('xl', target);
      if (!files[path]) continue;
      sheets[sa.name] = parseSheetXml(decode(files[path]), shared);
    }
    return sheets;
  }
  function parseSheetXml(xml, shared) {
    var rows = [];
    var rowRe = /<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g, rm;
    while ((rm = rowRe.exec(xml))) {
      var cells = [];
      var cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g, cm;
      var seq = 0;
      while ((cm = cellRe.exec(rm[1]))) {
        var ca = attrs('<c ' + cm[1] + '>');
        var body = cm[2] || '';
        var col = ca.r ? colIndexFromRef(ca.r) : seq;
        if (col < 0) col = seq;
        seq = col + 1;
        while (cells.length <= col) cells.push('');
        var t = ca.t || 'n';
        var fMatch = /<(?:\w+:)?f\b[^>]*>([\s\S]*?)<\/(?:\w+:)?f>/.exec(body);
        var formula = fMatch ? decodeXml(fMatch[1]).trim() : '';
        var val = '';
        if (t === 'inlineStr') {
          var isM = /<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/.exec(body);
          var src = isM ? isM[1] : body;
          var tRe = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g, tm;
          while ((tm = tRe.exec(src))) val += decodeXml(tm[1]);
        } else {
          var vM = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body);
          var raw = vM ? decodeXml(vM[1]) : '';
          if (t === 's') {
            var idx = parseInt(raw, 10);
            val = isFinite(idx) && shared[idx] !== undefined ? shared[idx] : '';
          } else if (t === 'b') val = raw === '1';
          else if (t === 'e' || t === 'str') val = raw;
          else if (raw === '') val = '';
          else {
            var num = Number(raw);
            val = isFinite(num) ? num : raw;
          }
        }
        if (val !== '' || formula) {
          var obj = { value: val, formula: formula, type: t };
          if (t === 'e') obj.error = val;
          cells[col] = obj;
        }
      }
      rows.push(cells);
    }
    return rows;
  }
  function parseCsv(text) {
    var s = String(text === undefined || text === null ? '' : text).replace(/^\ufeff/, '');
    var delim = ',';
    var firstNl = s.search(/[\r\n]/);
    var firstLine = firstNl >= 0 ? s.slice(0, firstNl) : s;
    if (firstLine.indexOf('\t') >= 0 && firstLine.indexOf(',') < 0) delim = '\t';
    var rows = [], row = [], cell = '', inQuotes = false;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (inQuotes) {
        if (ch === '"') {
          if (s[i + 1] === '"') { cell += '"'; i++; }
          else inQuotes = false;
        } else cell += ch;
      } else if (ch === '"' && cell === '') inQuotes = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch === '\r') {
        if (s[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    if (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
    return rows;
  }

  function trimCell(v) {
    if (typeof v !== 'string') return v;
    var before = v;
    var out = v.replace(/[\u200b-\u200d\ufeff]/g, '').replace(/^[\s\u00a0\u3000\ufeff]+|[\s\u00a0\u3000\ufeff]+$/g, '');
    trimCell._changed = out !== before;
    return out;
  }
  function normalizeDateString(v) {
    if (typeof v !== 'string') return v;
    var m = /^(\d{4})\s*[\/.\-年]\s*(\d{1,2})\s*[\/.\-月]\s*(\d{1,2})\s*日?$/.exec(v.trim());
    if (!m) return v;
    var mo = parseInt(m[2], 10), da = parseInt(m[3], 10);
    if (mo < 1 || mo > 12 || da < 1 || da > 31) return v;
    return m[1] + '-' + String(mo).padStart(2, '0') + '-' + String(da).padStart(2, '0');
  }
  function resolveColumns(headers, spec) {
    var out = [];
    if (!spec) return out;
    var arr = Array.isArray(spec) ? spec : [spec];
    for (var i = 0; i < arr.length; i++) {
      var x = arr[i];
      if (typeof x === 'number' && x >= 0 && x < headers.length) { if (out.indexOf(x) < 0) out.push(x); continue; }
      var idx = headers.indexOf(String(x));
      if (idx >= 0 && out.indexOf(idx) < 0) out.push(idx);
    }
    return out;
  }
  function mergeSheets(sheets, options) {
    var list = Array.isArray(sheets) ? sheets : [];
    var headers = [], rows = [], sources = [];
    for (var i = 0; i < list.length; i++) {
      var sh = list[i] || {};
      var name = sh.name || sh.source || ('Sheet' + (i + 1));
      var shRows = Array.isArray(sh.rows) ? sh.rows : [];
      if (!shRows.length) { sources.push(name); continue; }
      if (options && options.header === false) {
        for (var c = 0; c < (shRows[0] || []).length; c++) if (headers.indexOf(String(c + 1)) < 0) headers.push(String(c + 1));
      } else {
        var shHeaders = (shRows[0] || []).map(function (h) { return String(trimCell(h === null || h === undefined ? '' : h)); });
        for (var h = 0; h < shHeaders.length; h++) {
          if (shHeaders[h] !== '' && headers.indexOf(shHeaders[h]) < 0) headers.push(shHeaders[h]);
        }
      }
      sources.push(name);
    }
    if (headers.indexOf('来源表') < 0) headers.push('来源表');
    for (var s = 0; s < list.length; s++) {
      var sh2 = list[s] || {};
      var name2 = sh2.name || sh2.source || ('Sheet' + (s + 1));
      var sr = Array.isArray(sh2.rows) ? sh2.rows : [];
      if (!sr.length) continue;
      var hasHeader = !(options && options.header === false);
      var shHeads = hasHeader ? (sr[0] || []).map(function (h) { return String(trimCell(h === null || h === undefined ? '' : h)).trim(); }) : headers.filter(function (x) { return x !== '来源表'; });
      var body = hasHeader ? sr.slice(1) : sr;
      for (var r = 0; r < body.length; r++) {
        var srcRow = body[r] || [];
        if (srcRow.every(function (v) { return v === '' || v === null || v === undefined; })) continue;
        var out = [];
        for (var k = 0; k < headers.length; k++) out.push('');
        for (var j = 0; j < srcRow.length; j++) {
          var key = hasHeader ? shHeads[j] : String(j + 1);
          var pos = headers.indexOf(key);
          if (pos >= 0) out[pos] = srcRow[j];
        }
        out[headers.indexOf('来源表')] = name2;
        rows.push(out);
      }
    }
    return { headers: headers, rows: rows, sourceSheets: sources };
  }
  function cleanAndDeduplicate(rows, options) {
    options = options || {};
    var sourceSheets = [];
    var dataRows = Array.isArray(rows) ? rows : [];
    if (Array.isArray(options.sheets) && options.sheets.length) {
      var merged = mergeSheets(options.sheets, options);
      sourceSheets = merged.sourceSheets;
      dataRows = [merged.headers].concat(merged.rows);
    }
    var hasHeader = options.header !== false;
    var rawHeaders = hasHeader ? (dataRows[0] || []).map(function (h) { return String(trimCell(h === null || h === undefined ? '' : h)); }) : [];
    var headers = hasHeader ? rawHeaders : (options.headers ? options.headers.slice() : []);
    var body = hasHeader ? dataRows.slice(1) : dataRows.slice();
    if (!headers.length && body.length) headers = (body[0] || []).map(function (_, i) { return String(i + 1); });

    var dateCols = options.dateColumns ? resolveColumns(headers, options.dateColumns) : null;
    var phoneCols = options.phoneColumns ? resolveColumns(headers, options.phoneColumns) : [];
    if (!phoneCols.length) {
      for (var ph = 0; ph < headers.length; ph++) {
        if (/手机|电话|phone|mobile/i.test(String(headers[ph]))) phoneCols.push(ph);
      }
    }
    var keyCols = options.keyColumns ? resolveColumns(headers, options.keyColumns) : [];
    if (!keyCols.length) {
      for (var kc = 0; kc < headers.length; kc++) keyCols.push(kc);
    }
    var action = options.duplicateAction === 'highlight' ? 'highlight' : 'remove';

    var trimmedCellCount = 0, normalizedDateCount = 0, normalizedPhoneCount = 0;
    var invalidPhoneCells = [], cleanedRows = [], duplicateRows = [], duplicateRowIndexes = [];
    var seen = {};
    for (var r = 0; r < body.length; r++) {
      var src = Array.isArray(body[r]) ? body[r] : [];
      if (src.length === 1 && (src[0] === '' || src[0] === null || src[0] === undefined)) continue;
      var row = [];
      for (var c = 0; c < Math.max(headers.length, src.length); c++) {
        var v = src[c];
        if (typeof v === 'string') {
          var t = trimCell(v);
          if (trimCell._changed) trimmedCellCount++;
          v = t;
        }
        var isDateCol = dateCols ? dateCols.indexOf(c) >= 0 : true;
        if (isDateCol && typeof v === 'string') {
          var nd = normalizeDateString(v);
          if (nd !== v) { normalizedDateCount++; v = nd; }
        }
        if (phoneCols.indexOf(c) >= 0 && v !== null && v !== undefined && v !== '') {
          var orig = String(v);
          var asciiPhone = orig.replace(/[\uff10-\uff19]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xfee0); });
          var cleanedPhone = asciiPhone.replace(/[\s\u00a0\u3000\-()（）]/g, '');
          if (cleanedPhone !== orig) normalizedPhoneCount++;
          if (!/^1[3-9]\d{9}$/.test(cleanedPhone)) {
            invalidPhoneCells.push({
              row: r + (hasHeader ? 2 : 1),
              rowIndex: r + 1,
              column: headers[c] !== undefined ? headers[c] : String(c + 1),
              columnIndex: c,
              value: cleanedPhone,
              rawValue: orig
            });
          }
          v = cleanedPhone;
        }
        row.push(v === null || v === undefined ? '' : v);
      }
      var keyParts = [];
      for (var k = 0; k < keyCols.length; k++) keyParts.push(String(row[keyCols[k]] === undefined ? '' : row[keyCols[k]]));
      var key = keyParts.join('\u0001');
      if (seen[key]) {
        duplicateRows.push(row.slice());
        duplicateRowIndexes.push(r);
        if (action === 'remove') continue;
      } else seen[key] = true;
      cleanedRows.push(row);
    }
    return {
      headers: headers,
      cleanedRows: cleanedRows,
      duplicateRows: duplicateRows,
      duplicateRowIndexes: duplicateRowIndexes,
      removedDuplicateCount: action === 'remove' ? duplicateRows.length : 0,
      trimmedCellCount: trimmedCellCount,
      normalizedDateCount: normalizedDateCount,
      normalizedPhoneCount: normalizedPhoneCount,
      invalidPhoneCells: invalidPhoneCells,
      sourceSheets: sourceSheets,
      originalCount: body.length,
      cleanedCount: cleanedRows.length,
      duplicateAction: action,
      keyColumns: keyCols.map(function (i) { return headers[i] !== undefined ? headers[i] : String(i + 1); })
    };
  }
  return {
    ERROR_TYPES: ERROR_TYPES,
    ERROR_HINTS: ERROR_HINTS,
    scanFormulaErrors: scanFormulaErrors,
    cleanAndDeduplicate: cleanAndDeduplicate,
    mergeSheets: mergeSheets,
    parseXlsx: parseXlsx,
    parseCsv: parseCsv,
    normalizeDateString: normalizeDateString,
    unzipEntries: RMUnzip.unzipEntries
  };
});
