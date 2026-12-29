(function () {
  var STORAGE_KEY = 'rm_xls_license';
  var state = { workbooks: [], errorRows: [], flat: [], result: null, selectedKeys: [] };
  var $ = function (id) { return document.getElementById(id); };

  function track(name, params) {
    if (typeof window.gtag === 'function') window.gtag('event', name, params || {});
  }
  function readCode() {
    try { return localStorage.getItem(STORAGE_KEY) || ''; } catch (e) { return ''; }
  }
  function writeCode(code) {
    try {
      if (code) localStorage.setItem(STORAGE_KEY, code);
      else localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
  }
  function baseName(name) {
    return String(name || '').replace(/\.[^.]+$/, '');
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }
  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function cellValue(cell) {
    if (cell === null || cell === undefined) return '';
    if (typeof cell === 'object') return cell.value === undefined || cell.value === null ? '' : cell.value;
    return cell;
  }
  function gridToRows(grid) {
    return (grid || []).map(function (row) {
      return (row || []).map(cellValue);
    });
  }
  function sheetFromXlsWorksheet(ws) {
    var grid = [];
    if (!ws || !ws['!ref']) return grid;
    var range = XLSX.utils.decode_range(ws['!ref']);
    var maxCols = 0;
    for (var r = range.s.r; r <= range.e.r; r++) {
      var row = [];
      for (var c = range.s.c; c <= range.e.c; c++) {
        var cell = ws[XLSX.utils.encode_cell({ r: r, c: c })];
        if (cell) {
          var val = cell.t === 'e' ? (cell.w || cell.v) : (cell.v === undefined ? '' : cell.v);
          var obj = { value: val, formula: cell.f || '', type: cell.t };
          if (cell.t === 'e') obj.error = cell.v;
          row[c - range.s.c] = obj;
        } else {
          row[c - range.s.c] = '';
        }
      }
      if (row.length > maxCols) maxCols = row.length;
      grid.push(row);
    }
    return grid;
  }

  async function loadOne(file) {
    var lower = file.name.toLowerCase();
    var wb = { fileName: file.name, sheets: [] };
    if (lower.endsWith('.csv')) {
      var text = await file.text();
      var rows = ExcelCore.parseCsv(text);
      wb.sheets.push({ name: baseName(file.name), rows: rows });
      return { workbook: wb, errors: [] };
    }
    if (lower.endsWith('.xlsx')) {
      var bytes = new Uint8Array(await file.arrayBuffer());
      var sheetsMap = await ExcelCore.parseXlsx(bytes);
      var names = Object.keys(sheetsMap);
      if (!names.length) throw new Error('未找到工作表');
      var report = ExcelCore.scanFormulaErrors(sheetsMap);
      names.forEach(function (name) { wb.sheets.push({ name: name, rows: gridToRows(sheetsMap[name]) }); });
      var errs = report.errors.map(function (e) {
        e.fileName = file.name;
        return e;
      });
      return { workbook: wb, errors: errs };
    }
    if (lower.endsWith('.xls')) {
      if (typeof XLSX === 'undefined') throw new Error('XLS 解析组件未加载');
      var buf = new Uint8Array(await file.arrayBuffer());
      var xlsWb = XLSX.read(buf, { type: 'array', cellFormula: true, cellDates: false });
      if (!xlsWb.SheetNames || !xlsWb.SheetNames.length) throw new Error('未找到工作表');
      var scanSheets = {};
      xlsWb.SheetNames.forEach(function (name) {
        var grid = sheetFromXlsWorksheet(xlsWb.Sheets[name]);
        scanSheets[name] = grid;
        wb.sheets.push({ name: name, rows: gridToRows(grid) });
      });
      var rep = ExcelCore.scanFormulaErrors(scanSheets);
      var list = rep.errors.map(function (e) {
        e.fileName = file.name;
        return e;
      });
      return { workbook: wb, errors: list };
    }
    throw new Error('不支持的文件格式，仅支持 .xlsx / .xls / .csv');
  }

  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var workbooks = [], errorRows = [], parseErrors = [];
    for (var i = 0; i < files.length; i++) {
      try {
        var loaded = await loadOne(files[i]);
        workbooks.push(loaded.workbook);
        errorRows = errorRows.concat(loaded.errors);
      } catch (err) {
        parseErrors.push(files[i].name + '：' + (err && err.message ? err.message : '读取失败'));
      }
    }
    state.workbooks = workbooks;
    state.errorRows = errorRows;
    state.parseErrors = parseErrors;
    state.flat = [];
    var multiFiles = workbooks.length > 1;
    workbooks.forEach(function (wb) {
      wb.sheets.forEach(function (sh) {
        state.flat.push({
          name: multiFiles ? wb.fileName + ' / ' + sh.name : sh.name,
          sheetName: sh.name,
          fileName: wb.fileName,
          rows: sh.rows
        });
      });
    });
    renderParseErrors();
    renderErrors();
    populateSheetSelect();
    state.selectedKeys = [];
    buildKeyBoxes();
    updateScopeUi();
    runClean();
    track('tool_try_parse', { tool: 'excel-cleaner', files: files.length, sheets: state.flat.length, errors: errorRows.length, failed: parseErrors.length });
  }

  function renderParseErrors() {
    var box = $('parseErrors');
    if (!state.parseErrors || !state.parseErrors.length) { box.classList.add('hidden'); box.textContent = ''; return; }
    box.classList.remove('hidden');
    box.textContent = '';
    var title = document.createElement('div');
    title.textContent = '以下文件未能读取：';
    box.appendChild(title);
    var ul = document.createElement('ul');
    ul.className = 'error-list';
    state.parseErrors.forEach(function (msg) {
      var li = document.createElement('li');
      li.textContent = msg;
      ul.appendChild(li);
    });
    box.appendChild(ul);
  }

  function renderErrors() {
    var tbody = $('errorTable').querySelector('tbody');
    tbody.textContent = '';
    var errs = state.errorRows || [];
    $('statErrorCount').textContent = String(errs.length);
    var types = [];
    errs.forEach(function (e) { if (types.indexOf(e.errorType) < 0) types.push(e.errorType); });
    $('statErrorTypes').textContent = types.length ? types.join('、') : '—';
    if (!errs.length) {
      $('noErrors').classList.toggle('hidden', !state.flat.length);
      return;
    }
    $('noErrors').classList.add('hidden');
    errs.forEach(function (e) {
      var tr = document.createElement('tr');
      var vals = [e.fileName || '', e.sheet, e.cell, e.errorType, e.formula || '（静态错误值）', String(e.rawValue === undefined ? '' : e.rawValue), e.causeHint, e.fixSuggestion];
      vals.forEach(function (v, idx) {
        var td = document.createElement('td');
        td.textContent = v;
        if (idx === 4 || idx === 6 || idx === 7 || idx === 0) td.className = 'wrap-text';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  function populateSheetSelect() {
    var sel = $('sheetSelect');
    sel.textContent = '';
    state.flat.forEach(function (sh, i) {
      var opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = sh.name;
      sel.appendChild(opt);
    });
    if (sel.options.length) sel.value = '0';
  }

  function isMergeScope() {
    return $('mergeAll').checked && state.flat.length > 1;
  }
  function updateScopeUi() {
    var merge = isMergeScope();
    var sel = $('sheetSelect');
    sel.style.display = (!merge && state.flat.length > 1) ? 'inline-block' : 'none';
    $('mergeAll').disabled = state.flat.length <= 1;
  }
  function scopeHeaders() {
    if (!state.flat.length) return [];
    if (isMergeScope()) {
      var merged = ExcelCore.mergeSheets(state.flat.map(function (s) { return { name: s.name, rows: s.rows }; }), {});
      return merged.headers.filter(function (h) { return h !== '来源表'; });
    }
    var idx = parseInt($('sheetSelect').value, 10) || 0;
    var sh = state.flat[idx] || state.flat[0];
    var seen = [];
    (sh.rows[0] || []).forEach(function (h) {
      var name = String(h === null || h === undefined ? '' : h).trim();
      if (name !== '' && seen.indexOf(name) < 0) seen.push(name);
    });
    return seen;
  }
  function buildKeyBoxes() {
    var box = $('keyColumnBoxes');
    box.textContent = '';
    var headers = scopeHeaders();
    if (!headers.length) {
      var hint = document.createElement('span');
      hint.className = 'muted';
      hint.textContent = '导入文件后可选择';
      box.appendChild(hint);
      return;
    }
    state.selectedKeys = state.selectedKeys.filter(function (k) { return headers.indexOf(k) >= 0; });
    if (!state.selectedKeys.length) state.selectedKeys = [headers[0]];
    headers.forEach(function (h) {
      var label = document.createElement('label');
      label.className = 'check';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = h;
      cb.checked = state.selectedKeys.indexOf(h) >= 0;
      cb.addEventListener('change', function () {
        var checked = [];
        box.querySelectorAll('input[type=checkbox]:checked').forEach(function (x) { checked.push(x.value); });
        state.selectedKeys = checked;
      });
      label.appendChild(cb);
      label.appendChild(document.createTextNode(h));
      box.appendChild(label);
    });
  }

  function runClean() {
    if (!state.flat.length) {
      renderEmptyPreview();
      updateLicenseUi();
      return;
    }
    var headers = scopeHeaders();
    var keys = state.selectedKeys.filter(function (k) { return headers.indexOf(k) >= 0; });
    if (!keys.length && headers.length) keys = [headers[0]];
    var opts = { header: true, keyColumns: keys, duplicateAction: $('dupAction').value };
    var result;
    if (isMergeScope()) {
      opts.sheets = state.flat.map(function (s) { return { name: s.name, rows: s.rows }; });
      result = ExcelCore.cleanAndDeduplicate([], opts);
    } else {
      var idx = parseInt($('sheetSelect').value, 10) || 0;
      var sh = state.flat[idx] || state.flat[0];
      result = ExcelCore.cleanAndDeduplicate(sh.rows, opts);
    }
    state.result = result;
    renderStats();
    renderPreview();
    updateLicenseUi();
  }
  function renderEmptyPreview() {
    $('statTrimmed').textContent = '0';
    $('statDates').textContent = '0';
    $('statPhones').textContent = '0';
    $('statInvalidPhones').textContent = '0';
    $('statDupRemoved').textContent = '0';
    $('statCleanRows').textContent = '0';
    $('invalidPhoneNotice').classList.add('hidden');
    var table = $('previewTable');
    table.querySelector('thead').textContent = '';
    var tbody = table.querySelector('tbody');
    tbody.textContent = '';
    var tr = document.createElement('tr');
    var td = document.createElement('td');
    td.className = 'muted';
    td.textContent = '导入表格并点击「开始清洗并预览」后，这里显示清洗结果。';
    tr.appendChild(td);
    tbody.appendChild(tr);
    $('previewNote').textContent = '';
  }
  function renderStats() {
    var r = state.result;
    $('statTrimmed').textContent = String(r.trimmedCellCount);
    $('statDates').textContent = String(r.normalizedDateCount);
    $('statPhones').textContent = String(r.normalizedPhoneCount);
    $('statInvalidPhones').textContent = String(r.invalidPhoneCells.length);
    $('statDupRemoved').textContent = String(r.removedDuplicateCount);
    $('statCleanRows').textContent = String(r.cleanedRows.length);
    var warn = $('invalidPhoneNotice');
    if (r.invalidPhoneCells.length) {
      warn.classList.remove('hidden');
      warn.textContent = '发现非 11 位异常手机号 ' + r.invalidPhoneCells.length + ' 个：' +
        r.invalidPhoneCells.map(function (x) { return x.column + ' ' + x.value + '（第 ' + x.row + ' 行）'; }).join('；');
    } else {
      warn.classList.add('hidden');
      warn.textContent = '';
    }
  }
  function renderPreview() {
    var r = state.result;
    var table = $('previewTable');
    var thead = table.querySelector('thead');
    var tbody = table.querySelector('tbody');
    thead.textContent = '';
    tbody.textContent = '';
    var trHead = document.createElement('tr');
    r.headers.forEach(function (h) {
      var th = document.createElement('th');
      th.textContent = h;
      trHead.appendChild(th);
    });
    thead.appendChild(trHead);
    var invalidMap = {};
    r.invalidPhoneCells.forEach(function (x) { invalidMap[x.columnIndex + '\u0001' + x.value] = true; });
    var dupSet = {};
    if (r.duplicateAction === 'highlight') r.duplicateRowIndexes.forEach(function (i) { dupSet[i] = true; });
    var limit = Math.min(r.cleanedRows.length, 200);
    for (var i = 0; i < limit; i++) {
      var row = r.cleanedRows[i];
      var tr = document.createElement('tr');
      if (dupSet[i]) tr.className = 'duplicate';
      for (var c = 0; c < r.headers.length; c++) {
        var td = document.createElement('td');
        var v = row[c] === undefined || row[c] === null ? '' : row[c];
        td.textContent = String(v);
        if (invalidMap[c + '\u0001' + v]) td.className = 'invalid-phone';
        if (/^\d+(\.\d+)?$/.test(String(v)) && String(v).length > 6) td.className += ' num';
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    var notes = [];
    if (r.cleanedRows.length > 200) notes.push('仅预览前 200 行，导出会包含按额限制的全部结果。');
    if (r.duplicateAction === 'highlight' && r.duplicateRows.length) notes.push('已高亮 ' + r.duplicateRows.length + ' 行重复记录。');
    if (r.duplicateAction === 'remove' && r.removedDuplicateCount) notes.push('已删除 ' + r.removedDuplicateCount + ' 行重复记录。');
    if (r.sourceSheets && r.sourceSheets.length) notes.push('已合并 ' + r.sourceSheets.length + ' 张表：' + r.sourceSheets.join('、'));
    $('previewNote').textContent = notes.join(' ');
  }

  function showUnlock(msg) {
    var box = $('unlockMessage');
    box.textContent = msg;
    box.classList.remove('hidden');
    $('licenseInput').focus();
  }
  function hideUnlock() {
    $('unlockMessage').classList.add('hidden');
    $('unlockMessage').textContent = '';
  }
  function exportXlsx() {
    if (!state.result || !state.flat.length) return;
    if (typeof XLSX === 'undefined') { showUnlock('导出组件加载失败，请刷新页面重试。'); return; }
    var r = state.result;
    var total = r.cleanedRows.length;
    var code = readCode();
    var allow = InvoiceLicense.getExportAllowance('excel', total, code);
    if (allow.requiresUnlock) {
      track('tool_unlock_prompt', { tool: 'excel-cleaner', total: allow.total });
      showUnlock(allow.message);
    } else if (!allow.unlocked) {
      track('tool_export_free', { tool: 'excel-cleaner', exported: allow.exportCount });
    }
    var rows = r.cleanedRows.slice(0, allow.exportCount);
    var aoa = [r.headers.slice()].concat(rows.map(function (row) {
      return r.headers.map(function (_, i) { return row[i] === undefined || row[i] === null ? '' : row[i]; });
    }));
    var ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = r.headers.map(function (h) {
      var len = String(h || '').length;
      return { wch: Math.max(12, Math.min(36, len * 2 + 6)) };
    });
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '清洗结果');
    var out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    download(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), '清洗结果_' + today() + '.xlsx');
  }

  function updateLicenseUi() {
    var code = readCode();
    var status = $('licenseStatus');
    var input = $('licenseInput');
    if (code) {
      var res = InvoiceLicense.validateLicense(code, 'excel');
      if (res.valid) {
        status.textContent = '已激活：' + res.prefix + '（完整导出不限行数）';
        status.className = 'license-status ok';
        input.value = code;
        var total = state.result ? state.result.cleanedRows.length : 0;
        $('exportHint').textContent = '已解锁：可导出全部 ' + total + ' 行清洗结果。';
        hideUnlock();
        return;
      }
    }
    status.textContent = '当前为免费版';
    status.className = 'license-status';
    $('exportHint').textContent = '免费版导出前 50 行，激活后解锁完整导出。';
  }
  function activate() {
    var input = $('licenseInput');
    var code = input.value.trim().toUpperCase();
    var errBox = $('licenseError');
    errBox.classList.add('hidden');
    var res = InvoiceLicense.validateLicense(code, 'excel');
    if (!res.valid) {
      errBox.textContent = res.reason === 'wrong_product'
        ? '这个激活码不适用于本工具：Excel 清洗工具需要 RM-XLS 或 RM-ALL 前缀。'
        : '激活码无效，请检查是否完整输入（格式：RM-XLS-XXXX-XXXX-XXXX）。';
      errBox.classList.remove('hidden');
      return;
    }
    writeCode(code);
    updateLicenseUi();
    hideUnlock();
  }
  function clearLicense() {
    writeCode('');
    $('licenseInput').value = '';
    $('licenseError').classList.add('hidden');
    updateLicenseUi();
  }

  function init() {
    var drop = $('dropzone');
    var input = $('fileInput');
    drop.addEventListener('click', function (e) { if (e.target !== input) input.click(); });
    input.addEventListener('change', function () {
      handleFiles(input.files);
      input.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('drag'); });
    });
    drop.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
    });
    $('mergeAll').addEventListener('change', function () {
      updateScopeUi();
      state.selectedKeys = [];
      buildKeyBoxes();
      if (state.flat.length) runClean();
    });
    $('sheetSelect').addEventListener('change', function () {
      state.selectedKeys = [];
      buildKeyBoxes();
      if (state.flat.length) runClean();
    });
    $('btnRunClean').addEventListener('click', runClean);
    $('btnExportXlsx').addEventListener('click', exportXlsx);
    $('btnActivate').addEventListener('click', activate);
    $('btnClearLicense').addEventListener('click', clearLicense);
    $('licenseInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') activate(); });
    renderEmptyPreview();
    updateLicenseUi();
  }
  document.addEventListener('DOMContentLoaded', init);
})();
