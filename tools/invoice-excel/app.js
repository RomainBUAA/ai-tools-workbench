(function () {
  var STORAGE_KEY = 'rm_inv_license';
  var state = { records: [], errors: [], summary: null };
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
  function money(n) {
    return '¥' + (Number(n) || 0).toFixed(2);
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
  function csvEscape(v) {
    var s = v === null || v === undefined ? '' : String(v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  async function parseOne(file, bytes, text) {
    var name = file.name;
    var lower = name.toLowerCase();
    if (lower.endsWith('.xml')) return InvoiceCore.parseInvoiceXml(text !== null ? text : await file.text(), name);
    if (lower.endsWith('.ofd')) {
      var entries = await InvoiceCore.unzipEntries(bytes || new Uint8Array(await file.arrayBuffer()));
      return InvoiceCore.parseInvoiceOfdEntries(entries, name);
    }
    if (lower.endsWith('.pdf')) {
      var pdfBytes = bytes || new Uint8Array(await file.arrayBuffer());
      var pdfText = await InvoiceCore.extractPdfText(pdfBytes);
      return InvoiceCore.parseInvoicePlainText(pdfText, 'pdf', name);
    }
    throw new Error('不支持的文件格式，仅支持 .xml / .ofd / .pdf');
  }

  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var records = [], errors = [];
    for (var i = 0; i < files.length; i++) {
      try {
        var rec = await parseOne(files[i], null, null);
        if (!rec.invoiceNumber && !rec.totalAmount) {
          errors.push(files[i].name + '：未识别到发票号码或金额，请确认文件内容');
        }
        records.push(rec);
      } catch (err) {
        errors.push(files[i].name + '：' + (err && err.message ? err.message : '解析失败'));
      }
    }
    state.records = records;
    state.errors = errors;
    state.summary = InvoiceCore.summarizeInvoices(records);
    render();
    track('tool_try_parse', { tool: 'invoice-excel', files: files.length, ok: records.length, failed: errors.length });
  }

  function renderErrors() {
    var box = $('parseErrors');
    if (!state.errors.length) { box.classList.add('hidden'); box.textContent = ''; return; }
    box.classList.remove('hidden');
    box.textContent = '';
    var title = document.createElement('div');
    title.textContent = '以下文件未能解析：';
    box.appendChild(title);
    var ul = document.createElement('ul');
    ul.className = 'error-list';
    state.errors.forEach(function (msg) {
      var li = document.createElement('li');
      li.textContent = msg;
      ul.appendChild(li);
    });
    box.appendChild(ul);
  }

  function renderTable() {
    var table = $('invoiceTable');
    var thead = table.querySelector('thead');
    var tbody = table.querySelector('tbody');
    thead.textContent = '';
    tbody.textContent = '';
    var summary = state.summary;
    if (!summary || !summary.rows.length) {
      var trh = document.createElement('tr');
      InvoiceCore.FINANCE_HEADERS.forEach(function (h) {
        var th = document.createElement('th');
        th.textContent = h;
        trh.appendChild(th);
      });
      thead.appendChild(trh);
      var tr = document.createElement('tr');
      var td = document.createElement('td');
      td.colSpan = InvoiceCore.FINANCE_HEADERS.length;
      td.className = 'muted';
      td.textContent = '还没有导入发票，拖入文件后这里会显示明细与合计。';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }
    var aoa = InvoiceCore.toFinanceTable(summary);
    var trHead = document.createElement('tr');
    aoa[0].forEach(function (h) {
      var th = document.createElement('th');
      th.textContent = h;
      trHead.appendChild(th);
    });
    thead.appendChild(trHead);
    summary.rows.forEach(function (rec, idx) {
      var tr = document.createElement('tr');
      if (rec.isDuplicate) tr.className = 'duplicate';
      var values = aoa[idx + 1];
      values.forEach(function (v, ci) {
        var td = document.createElement('td');
        td.textContent = v === null || v === undefined ? '' : String(v);
        var header = aoa[0][ci];
        if (header === '不含税金额' || header === '税额' || header === '价税合计') {
          td.className = 'num';
          td.textContent = (Number(v) || 0).toFixed(2);
        }
        if (header === '文件名' || header === '项目名称' || header === '购方名称' || header === '销方名称') td.className += ' wrap-text';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  function render() {
    var s = state.summary || InvoiceCore.summarizeInvoices([]);
    $('statTotal').textContent = String(s.totalCount);
    $('statUnique').textContent = String(s.uniqueCount);
    $('statDup').textContent = String(s.duplicateCount);
    $('statTotalWithTax').textContent = money(s.totalAmountWithTax);
    $('statAllWithTax').textContent = money(s.allFilesTotalWithTax);
    if (s.duplicateCount > 0) {
      $('duplicateNote').textContent = '发现重复发票：' + s.duplicateInvoiceNumbers.join('、') + '（表格中标红）。去重合计只统计首次出现的一张。';
    } else {
      $('duplicateNote').textContent = '重复发票会在表格中标红。';
    }
    renderErrors();
    renderTable();
    updateLicenseUi();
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

  function buildExportTable() {
    var full = state.summary;
    var code = readCode();
    var allow = InvoiceLicense.getExportAllowance('invoice', full.totalCount, code);
    if (allow.requiresUnlock) {
      track('tool_unlock_prompt', { tool: 'invoice-excel', total: allow.total });
      showUnlock(allow.message);
    } else if (!allow.unlocked) {
      track('tool_export_free', { tool: 'invoice-excel', exported: allow.exportCount });
    }
    var rows = full.rows.slice(0, allow.exportCount);
    var subset = Object.assign({}, full, { rows: rows });
    return { aoa: InvoiceCore.toFinanceTable(subset), allow: allow };
  }

  function exportXlsx() {
    if (!state.summary || !state.records.length) return;
    if (typeof XLSX === 'undefined') { showUnlock('导出组件加载失败，请刷新页面重试。'); return; }
    var built = buildExportTable();
    var ws = XLSX.utils.aoa_to_sheet(built.aoa);
    ws['!cols'] = [{ wch: 6 }, { wch: 26 }, { wch: 8 }, { wch: 8 }, { wch: 22 }, { wch: 12 }, { wch: 26 }, { wch: 22 }, { wch: 26 }, { wch: 22 }, { wch: 30 }, { wch: 12 }, { wch: 10 }, { wch: 12 }];
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '发票报销汇总');
    var out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    download(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), '发票报销汇总_' + today() + '.xlsx');
  }

  function exportCsv() {
    if (!state.summary || !state.records.length) return;
    var built = buildExportTable();
    var lines = built.aoa.map(function (row) { return row.map(csvEscape).join(','); });
    var csv = '\ufeff' + lines.join('\r\n') + '\r\n';
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), '发票报销汇总_' + today() + '.csv');
  }

  function updateLicenseUi() {
    var code = readCode();
    var status = $('licenseStatus');
    var input = $('licenseInput');
    if (code) {
      var res = InvoiceLicense.validateLicense(code, 'invoice');
      if (res.valid) {
        status.textContent = '已激活：' + res.prefix + '（无限批量导出）';
        status.className = 'license-status ok';
        input.value = code;
        $('exportHint').textContent = '已解锁：不限文件份数，可导出全部 ' + state.records.length + ' 份。';
        hideUnlock();
        return;
      }
    }
    status.textContent = '当前为免费版';
    status.className = 'license-status';
    $('exportHint').textContent = '免费版单次可导出前 3 份文件，激活后不限份数。';
  }

  function activate() {
    var input = $('licenseInput');
    var code = input.value.trim().toUpperCase();
    var errBox = $('licenseError');
    errBox.classList.add('hidden');
    var res = InvoiceLicense.validateLicense(code, 'invoice');
    if (!res.valid) {
      var msg = res.reason === 'wrong_product'
        ? '这个激活码不适用于本工具：发票工具需要 RM-INV 或 RM-ALL 前缀。'
        : '激活码无效，请检查是否完整输入（格式：RM-INV-XXXX-XXXX-XXXX）。';
      errBox.textContent = msg;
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
    $('btnExportXlsx').addEventListener('click', exportXlsx);
    $('btnExportCsv').addEventListener('click', exportCsv);
    $('btnActivate').addEventListener('click', activate);
    $('btnClearLicense').addEventListener('click', clearLicense);
    $('licenseInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') activate(); });
    render();
  }
  document.addEventListener('DOMContentLoaded', init);
})();
