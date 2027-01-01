(function () {
  var STORAGE_KEY = 'rm_bil_license';
  var state = { parsed: [], result: null };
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
  function today() {
    var d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }
  function fmtMoney(n) {
    var v = Number(n || 0);
    if (!isFinite(v)) v = 0;
    return v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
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
  function showParseErrors(messages) {
    var box = $('parseErrors');
    if (!messages.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = '<strong>部分文件未能解析：</strong><ul class="error-list">' +
      messages.map(function (m) { return '<li>' + escapeHtml(m) + '</li>'; }).join('') + '</ul>';
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function showUnlock(msg) {
    var box = $('unlockMessage');
    box.textContent = msg || '';
    if (msg) box.classList.remove('hidden');
    else box.classList.add('hidden');
  }
  function hideUnlock() { showUnlock(''); }
  function parseRulesText(text) {
    var rules = {};
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (!line || line.charAt(0) === '#') return;
      var m = /^([^=:：]+)[=:：](.+)$/.exec(line);
      if (!m) return;
      var category = m[1].trim();
      var words = m[2].split(/[,，;；|]+/).map(function (w) { return w.trim(); }).filter(Boolean);
      if (category && words.length) rules[category] = (rules[category] || []).concat(words);
    });
    return rules;
  }
  async function parseOneFile(file) {
    var lower = file.name.toLowerCase();
    if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
      var bytes = new Uint8Array(await file.arrayBuffer());
      return await BillCore.parseBillFile({ name: file.name, bytes: bytes });
    }
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      if (typeof XLSX === 'undefined') throw new Error('Excel 解析组件未加载，请刷新页面重试');
      var buf = new Uint8Array(await file.arrayBuffer());
      var wb = XLSX.read(buf, { type: 'array', cellDates: true });
      if (!wb.SheetNames || !wb.SheetNames.length) throw new Error('未找到工作表');
      var sheetName = wb.SheetNames[0];
      var ws = wb.Sheets[sheetName];
      var rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
      return BillCore.parseBankStatement(rows, file.name, { sheetName: sheetName });
    }
    throw new Error('不支持的文件格式，仅支持 .csv / .xlsx / .xls');
  }
  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var parsed = [], errors = [];
    for (var i = 0; i < files.length; i++) {
      try {
        var res = await parseOneFile(files[i]);
        parsed.push(res);
      } catch (e) {
        errors.push(files[i].name + '：' + (e && e.message ? e.message : String(e)));
      }
    }
    showParseErrors(errors);
    if (parsed.length) {
      state.parsed = state.parsed.concat(parsed);
      track('tool_import', { tool: 'bill-reconcile', files: parsed.length });
      runReconcile();
    }
  }
  function runReconcile() {
    if (!state.parsed.length) {
      state.result = null;
      renderStats();
      renderPreview();
      renderSummary();
      return;
    }
    var threshold = parseFloat($('largeThreshold').value);
    if (!isFinite(threshold) || threshold < 0) threshold = 5000;
    var hours = parseFloat($('dupWindowHours').value);
    if (!isFinite(hours) || hours < 0) hours = 24;
    var options = {
      customRules: parseRulesText($('customRules').value),
      largeAmountThreshold: threshold,
      suspectedDuplicateWindowHours: hours
    };
    state.result = BillCore.mergeTransactions(state.parsed, options);
    renderStats();
    renderPreview();
    renderSummary();
  }
  function renderStats() {
    var r = state.result;
    $('statTotal').textContent = r ? r.totalCount : 0;
    $('statUnique').textContent = r ? r.uniqueCount : 0;
    $('statDup').textContent = r ? r.duplicateCount : 0;
    $('statLarge').textContent = r ? r.largeAmountCount : 0;
    $('statSusp').textContent = r ? r.suspectedDuplicateCount : 0;
    $('statIncome').textContent = r ? fmtMoney(r.income) : '0.00';
    $('statExpense').textContent = r ? fmtMoney(r.expense) : '0.00';
    $('statNet').textContent = r ? fmtMoney(r.net) : '0.00';
    var filesText = '';
    if (r && r.files) filesText = r.files.map(function (f) { return f.fileName + '（' + f.count + ' 笔）'; }).join('、');
    $('fileSummary').textContent = filesText ? '已合并文件：' + filesText : '尚未导入账单';
  }
  function renderPreview() {
    var table = $('previewTable');
    var thead = table.querySelector('thead');
    var tbody = table.querySelector('tbody');
    thead.innerHTML = '';
    tbody.innerHTML = '';
    if (!state.result || !state.result.rows.length) {
      $('previewNote').textContent = '导入账单或点击「一键加载示例账单」后可查看对账预览。';
      return;
    }
    var sheets = BillCore.buildWorkbookSheets(state.result);
    var detail = sheets['对账明细'];
    var headers = detail[0];
    var rows = detail.slice(1, 201);
    var trh = document.createElement('tr');
    headers.forEach(function (h) { var th = document.createElement('th'); th.textContent = h; trh.appendChild(th); });
    thead.appendChild(trh);
    rows.forEach(function (row) {
      var tr = document.createElement('tr');
      if (row[12] === '是' || row[14]) tr.className = 'duplicate';
      row.forEach(function (cell, idx) {
        var td = document.createElement('td');
        td.textContent = cell === null || cell === undefined ? '' : String(cell);
        if (idx === 7) td.className = 'num';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    $('previewNote').textContent = '预览前 ' + rows.length + ' 行（共 ' + state.result.totalCount + ' 行）；导出完整 4 个工作表需激活或免费导出前 50 行。';
  }
  function renderSummary() {
    var catHead = $('categoryHead');
    var catBody = $('categoryBody');
    var monBody = $('monthlyBody');
    catHead.innerHTML = '';
    catBody.innerHTML = '';
    monBody.innerHTML = '';
    if (!state.result) return;
    var sheets = BillCore.buildWorkbookSheets(state.result);
    var cat = sheets['分类汇总'];
    var trh = document.createElement('tr');
    cat[0].forEach(function (h) { var th = document.createElement('th'); th.textContent = h; trh.appendChild(th); });
    catHead.appendChild(trh);
    cat.slice(1).forEach(function (row) {
      var tr = document.createElement('tr');
      row.forEach(function (cell, idx) {
        var td = document.createElement('td');
        td.textContent = idx >= 3 ? fmtMoney(cell) : String(cell);
        if (idx >= 2) td.className = 'num';
        tr.appendChild(td);
      });
      catBody.appendChild(tr);
    });
    var mon = sheets['月度收支'];
    mon.slice(1).forEach(function (row) {
      var tr = document.createElement('tr');
      row.forEach(function (cell, idx) {
        var td = document.createElement('td');
        td.textContent = idx >= 2 ? fmtMoney(cell) : String(cell);
        if (idx >= 1) td.className = 'num';
        tr.appendChild(td);
      });
      monBody.appendChild(tr);
    });
  }
  function exportXlsx() {
    if (!state.result || !state.result.rows.length) return;
    if (typeof XLSX === 'undefined') { showUnlock('导出组件加载失败，请刷新页面重试。'); return; }
    var full = state.result;
    var total = full.rows.length;
    var code = readCode();
    var allow = InvoiceLicense.getExportAllowance('bill', total, code);
    if (allow.requiresUnlock) {
      track('tool_unlock_prompt', { tool: 'bill-reconcile', total: allow.total });
      showUnlock(allow.message);
    } else if (!allow.unlocked) {
      track('tool_export_free', { tool: 'bill-reconcile', exported: allow.exportCount });
    }
    var exportRows = full.rows.slice(0, allow.exportCount);
    var sheets = BillCore.buildWorkbookSheets(full, { rows: exportRows });
    var wb = XLSX.utils.book_new();
    BillCore.SHEET_NAMES.forEach(function (name) {
      var aoa = sheets[name];
      var ws = XLSX.utils.aoa_to_sheet(aoa);
      var widths = [];
      aoa[0].forEach(function (h, col) {
        var maxLen = String(h || '').length;
        for (var r = 1; r < Math.min(aoa.length, 60); r++) {
          var len = String(aoa[r][col] === undefined || aoa[r][col] === null ? '' : aoa[r][col]).length;
          if (len > maxLen) maxLen = len;
        }
        widths.push({ wch: Math.max(10, Math.min(36, maxLen * 1.8 + 4)) });
      });
      ws['!cols'] = widths;
      XLSX.utils.book_append_sheet(wb, ws, name);
    });
    var out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    download(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), '账单对账结果_' + today() + '.xlsx');
  }
  function updateLicenseUi() {
    var code = readCode();
    var status = $('licenseStatus');
    var input = $('licenseInput');
    if (code) {
      var res = InvoiceLicense.validateLicense(code, 'bill');
      if (res.valid) {
        status.textContent = '已激活：' + res.prefix + '（完整导出，不限行数）';
        status.className = 'license-status ok';
        input.value = code;
        return;
      }
    }
    status.textContent = '当前为免费版（导出前 50 行）';
    status.className = 'license-status';
    if (input) input.value = '';
  }
  function activate() {
    var input = $('licenseInput');
    var err = $('licenseError');
    err.classList.add('hidden');
    err.textContent = '';
    var code = String(input.value || '').trim().toUpperCase();
    if (!code) {
      err.textContent = '请输入激活码。';
      err.classList.remove('hidden');
      return;
    }
    var res = InvoiceLicense.validateLicense(code, 'bill');
    if (!res.valid) {
      err.textContent = '激活码无效或与当前工具不匹配（需要 RM-BIL 或 RM-ALL 前缀）。';
      err.classList.remove('hidden');
      return;
    }
    writeCode(code);
    hideUnlock();
    updateLicenseUi();
    track('tool_activate', { tool: 'bill-reconcile', prefix: res.prefix });
  }
  function clearLicense() {
    writeCode('');
    $('licenseInput').value = '';
    $('licenseError').classList.add('hidden');
    hideUnlock();
    updateLicenseUi();
  }
  function demoTime(baseMs, i) {
    var d = new Date(baseMs + i * 18 * 3600 * 1000);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
  }
  function csvLine(cells) {
    return cells.map(function (v) {
      var s = String(v == null ? '' : v);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',');
  }
  function pad4(n) { var s = String(n); while (s.length < 4) s = '0' + s; return s; }
  function buildDemo() {
    var base = Date.UTC(2026, 11, 1, 8, 0, 0);
    var wxItems = [
      ['示例早餐店', '早餐套餐', '18.50'], ['示例餐厅', '午餐', '42.00'], ['示例地铁', '地铁乘车', '5.00'],
      ['示例文具店', '办公用品', '126.80'], ['示例同事', '转账', '200.00'], ['示例快餐', '午餐', '28.00'],
      ['示例火锅店', '晚餐', '188.00'], ['示例便利店', '饮料', '9.90'], ['示例早餐店', '早餐', '15.00'],
      ['示例商旅酒店', '酒店住宿', '6800.00'], ['示例面馆', '午餐', '26.00'], ['示例打印店', '打印复印', '36.00'],
      ['中国移动', '话费充值', '100.00'], ['示例奶茶', '奶茶', '16.00'], ['示例外卖', '美团外卖', '39.80'],
      ['示例超市', '日用品', '76.40'], ['云打印服务', '打印', '68.00'], ['云打印服务', '打印', '68.00'],
      ['示例滴滴', '滴滴出行', '45.50'], ['示例早餐店', '早餐', '17.00'], ['示例餐厅', '午餐', '58.00'],
      ['示例高铁', '火车票', '553.50'], ['示例奶茶', '奶茶', '21.00'], ['示例文具店', '墨盒', '89.00'],
      ['示例快餐', '午餐', '31.00'], ['示例火锅店', '晚餐', '168.00'], ['示例朋友', '红包', '88.00'],
      ['示例便利店', '早餐', '12.00'], ['示例咖啡', '咖啡', '32.00']
    ];
    var wxRows = wxItems.map(function (it, i) {
      return [demoTime(base, i), i === 4 ? '转账' : '商户消费', it[0], it[1], '支出', it[2], '零钱',
        i === 4 ? '对方已收钱' : '支付成功', 'WXDEMO' + pad4(i + 1), 'MD' + pad4(i + 1), ''];
    });
    wxRows.push(wxRows[1].slice());
    var wxText = ['微信支付账单明细', '微信昵称：[示例用户]', '共30笔记录',
      '------微信支付账单明细列表--------------------',
      csvLine(['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'])
    ].concat(wxRows.map(csvLine)).join('\n');

    var aliItems = [
      ['示例超市', '日用品', '66.00', '支出'], ['示例餐厅', '午餐', '48.00', '支出'], ['示例地铁', '地铁', '6.00', '支出'],
      ['示例科技', '办公设备', '12800.00', '支出'], ['示例酒店', '住宿', '520.00', '支出'], ['中国联通', '话费', '50.00', '支出'],
      ['示例早餐店', '早餐', '20.00', '支出'], ['示例外卖', '美团外卖', '35.50', '支出'], ['示例公司', '工资', '9800.00', '收入'],
      ['示例商店', '订单退款', '120.00', '收入'], ['示例咖啡', '咖啡', '28.00', '支出'], ['示例滴滴', '打车', '52.00', '支出'],
      ['示例打印店', '打印', '40.00', '支出'], ['示例书店', '图书', '85.00', '支出'], ['示例火锅', '晚餐', '210.00', '支出'],
      ['示例早餐店', '早餐', '16.00', '支出'], ['示例便利店', '饮料', '9.50', '支出'], ['示例快餐', '午餐', '33.00', '支出'],
      ['示例奶茶', '奶茶', '19.00', '支出'], ['示例移动', '宽带', '80.00', '支出'], ['示例文具', '纸张', '55.00', '支出'],
      ['示例餐厅', '晚餐', '96.00', '支出'], ['示例民宿', '民宿住宿', '680.00', '支出']
    ];
    var aliRows = aliItems.map(function (it, i) {
      var tm = demoTime(base, i);
      return ['ALIDEMO' + pad4(i + 1), 'AD' + pad4(i + 1), tm, tm, tm, '支付宝', '即时到账', it[0], it[1],
        it[2], it[3], '交易成功', '0.00', '0.00', '', '支付宝余额'];
    });
    aliRows.push(aliRows[1].slice());
    var aliText = ['支付宝（中国）网络技术有限公司  电子客户回单', '账号：[示例用户]', '',
      csvLine(['交易号', '商家订单号', '交易创建时间', '付款时间', '最近修改时间', '交易来源地', '类型', '交易对方', '商品名称', '金额（元）', '收/支', '交易状态', '服务费（元）', '成功退款（元）', '备注', '资金状态'])
    ].concat(aliRows.map(csvLine)).concat(['------------------------------------------------------------------------------------', '共24笔记录', '已收入：10040.00元', '已支出：14548.50元']).join('\n');

    var bankRows = [
      ['2026-12-02 09:00:00', '示例公司', '工资代发', '收入', '12000.00', '银行转账', '成功', 'BANKDEMO001', ''],
      ['2026-12-03 14:00:00', '示例文具店', '办公用品', '支出', '126.80', '银行卡', '成功', 'WXDEMO0004', '跨渠道重复示例'],
      ['2026-12-05 09:00:00', '示例房东', '房租', '支出', '3500.00', '银行转账', '成功', 'BANKDEMO002', ''],
      ['2026-12-06 11:30:00', '示例电力', '电费', '支出', '180.00', '代扣', '成功', 'BANKDEMO003', ''],
      ['2026-12-07 09:15:00', '示例中国移动', '话费', '支出', '100.00', '代扣', '成功', 'BANKDEMO004', ''],
      ['2026-12-09 14:00:00', '示例供应商', '办公采购', '支出', '2600.00', '银行转账', '成功', 'BANKDEMO005', ''],
      ['2026-12-10 10:00:00', '示例银行', '利息', '收入', '12.35', '结息', '成功', 'BANKDEMO006', ''],
      ['2026-12-11 16:00:00', '示例报销', '差旅报销', '收入', '800.00', '银行转账', '成功', 'BANKDEMO007', ''],
      ['2026-12-12 09:00:00', '示例航空', '机票', '支出', '1280.00', '银行卡', '成功', 'BANKDEMO008', ''],
      ['2026-12-13 12:00:00', '示例餐厅', '餐费', '支出', '66.00', '银行卡', '成功', 'BANKDEMO009', ''],
      ['2026-12-14 15:00:00', '示例科技办公', '电脑采购', '支出', '12800.00', '银行转账', '成功', 'BANKDEMO010', ''],
      ['2026-12-15 09:00:00', '示例电信', '宽带费', '支出', '120.00', '代扣', '成功', 'BANKDEMO011', ''],
      ['2026-12-16 10:00:00', '示例云服务', '云服务续费', '支出', '68.00', '银行卡', '成功', '', ''],
      ['2026-12-16 10:00:00', '示例云服务', '云服务续费', '支出', '68.00', '银行卡', '成功', '', ''],
      ['2026-12-17 11:00:00', '示例酒店', '酒店住宿', '支出', '780.00', '银行卡', '成功', 'BANKDEMO013', ''],
      ['2026-12-18 09:30:00', '示例地铁', '地铁充值', '支出', '100.00', '银行卡', '成功', 'BANKDEMO014', ''],
      ['2026-12-19 13:00:00', '示例书店', '图书采购', '支出', '210.00', '银行卡', '成功', 'BANKDEMO015', ''],
      ['2026-12-20 16:00:00', '示例退款商户', '退款', '收入', '200.00', '银行卡', '成功', 'BANKDEMO016', '']
    ];
    var bankAoa = [['交易日期', '交易对方', '摘要', '收支类型', '交易金额', '支付方式', '交易状态', '交易单号', '备注']].concat(bankRows);
    var wxParsed = BillCore.parseBillText(wxText, '示例微信账单.csv');
    var aliParsed = BillCore.parseBillText(aliText, '示例支付宝账单.csv');
    var bankParsed = BillCore.parseBankStatement(bankAoa, '示例银行账单.xlsx', { sheetName: '交易明细' });
    return [wxParsed, aliParsed, bankParsed];
  }
  function loadDemo() {
    state.parsed = buildDemo();
    showParseErrors([]);
    $('customRules').value = '';
    $('largeThreshold').value = '5000';
    $('dupWindowHours').value = '24';
    track('tool_demo_load', { tool: 'bill-reconcile' });
    runReconcile();
  }
  function clearAll() {
    state.parsed = [];
    state.result = null;
    showParseErrors([]);
    hideUnlock();
    renderStats();
    renderPreview();
    renderSummary();
  }
  function init() {
    var dropzone = $('dropzone');
    var fileInput = $('fileInput');
    dropzone.addEventListener('click', function () { fileInput.click(); });
    dropzone.addEventListener('dragover', function (e) { e.preventDefault(); dropzone.classList.add('drag'); });
    dropzone.addEventListener('dragleave', function () { dropzone.classList.remove('drag'); });
    dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      dropzone.classList.remove('drag');
      handleFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener('change', function () {
      handleFiles(fileInput.files);
      fileInput.value = '';
    });
    $('btnLoadDemo').addEventListener('click', loadDemo);
    $('btnReconcile').addEventListener('click', runReconcile);
    $('btnClear').addEventListener('click', clearAll);
    $('btnExportXlsx').addEventListener('click', exportXlsx);
    $('btnActivate').addEventListener('click', activate);
    $('btnClearLicense').addEventListener('click', clearLicense);
    $('licenseInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') activate(); });
    updateLicenseUi();
    renderStats();
    renderPreview();
    renderSummary();
  }
  init();
})();
