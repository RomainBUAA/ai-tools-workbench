(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    var rmUnzip = null;
    try { rmUnzip = require('../invoice-core/unzip.js'); } catch (e) {}
    module.exports = factory(rmUnzip);
  } else {
    root.BillCore = factory(root.RMUnzip);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (RMUnzip) {
  var CATEGORIES = ['餐饮', '交通', '办公采购', '差旅', '通讯', '工资转账', '退款', '其他'];
  var DEFAULT_KEYWORD_RULES = [
    { category: '退款', keywords: ['退款', '退货', '退回', '撤销', '返现', '退费'] },
    { category: '餐饮', keywords: ['餐饮', '餐厅', '饭店', '咖啡', '奶茶', '外卖', '美团', '饿了么', '麦当劳', '肯德基', '星巴克', '瑞幸', '火锅', '面馆', '快餐', '食品', '早餐', '午餐', '晚餐'] },
    { category: '交通', keywords: ['滴滴', '出行', '地铁', '公交', '打车', '高铁', '火车', '铁路', '航空', '机票', '加油', '停车', '高速', '出租车', '单车', '交通'] },
    { category: '差旅', keywords: ['酒店', '宾馆', '住宿', '客栈', '民宿', '差旅', '出差'] },
    { category: '通讯', keywords: ['话费', '流量', '宽带', '中国移动', '中国联通', '中国电信', '通讯', '网费', '电话费'] },
    { category: '办公采购', keywords: ['办公', '文具', '打印', '复印', '耗材', '电脑', '显示器', '键盘', '鼠标', '办公用品', '硒鼓', '墨盒', '纸张', '采购', '设备'] },
    { category: '工资转账', keywords: ['工资', '薪资', '代发', '转账', '报销', '借款', '还款', '红包', '奖金'] }
  ];
  var CHANNEL_NAMES = { wechat: '微信支付', alipay: '支付宝', bank: '银行' };
  var DETAIL_HEADERS = ['序号', '来源渠道', '来源文件', '交易时间', '交易对方', '商品说明', '收支类型', '金额', '支付方式', '状态', '交易单号', '分类', '是否重复', '重复于', '异常标记', '异常说明', '去重键'];
  var CATEGORY_HEADERS = ['维度', '名称', '笔数', '收入', '支出', '净额'];
  var ANOMALY_HEADERS = ['类型', '序号', '来源渠道', '来源文件', '交易时间', '交易对方', '商品说明', '金额', '交易单号', '分类', '说明'];
  var MONTHLY_HEADERS = ['月份', '笔数', '收入', '支出', '净额'];

  function round2(n) {
    var v = Number(n);
    if (!isFinite(v)) return 0;
    return Math.round((v + Number.EPSILON) * 100) / 100;
  }
  function stripBom(s) { return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s; }
  function bytesFrom(input) {
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    return null;
  }
  function utf8Fallback(bytes) {
    var out = '', i = 0;
    while (i < bytes.length) {
      var b = bytes[i++];
      if (b < 0x80) out += String.fromCharCode(b);
      else if (b >= 0xC0 && b < 0xE0 && i < bytes.length) {
        out += String.fromCharCode(((b & 31) << 6) | (bytes[i++] & 63));
      } else if (b >= 0xE0 && b < 0xF0 && i + 1 < bytes.length) {
        out += String.fromCharCode(((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63));
      } else if (b >= 0xF0 && i + 2 < bytes.length) {
        var cp = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
        cp -= 0x10000;
        out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 1023));
      } else out += '\ufffd';
    }
    return out;
  }
  function decodeWith(label, bytes, fatal) {
    if (typeof TextDecoder === 'undefined') return null;
    try {
      return new TextDecoder(label, fatal ? { fatal: true } : undefined).decode(bytes);
    } catch (e) { return null; }
  }
  function decodeBytes(input) {
    if (typeof input === 'string') return stripBom(input);
    var bytes = bytesFrom(input);
    if (!bytes) return String(input === null || input === undefined ? '' : input);
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      var u8 = decodeWith('utf-8', bytes.subarray(3), false);
      return stripBom(u8 !== null ? u8 : utf8Fallback(bytes.subarray(3)));
    }
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
      var u16le = decodeWith('utf-16le', bytes.subarray(2), false);
      if (u16le !== null) return u16le;
    }
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
      var u16be = decodeWith('utf-16be', bytes.subarray(2), false);
      if (u16be !== null) return u16be;
    }
    var utf8 = decodeWith('utf-8', bytes, true);
    if (utf8 !== null) return stripBom(utf8);
    var gbk = decodeWith('gbk', bytes, false);
    if (gbk !== null) return stripBom(gbk);
    return stripBom(utf8Fallback(bytes));
  }
  function parseCsvRows(text) {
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
  function normText(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[\u200b-\u200d\ufeff]/g, '').replace(/[\s\u00a0\u3000]+/g, ' ').trim();
  }
  function normHeader(v) {
    return normText(v).replace(/[（(][^）)]*[）)]/g, '').replace(/[\s\u00a0\u3000\/\\_\-:：]/g, '').toLowerCase();
  }
  function findColumn(headers, aliases) {
    var best = -1, bestScore = -1;
    var normalized = headers.map(normHeader);
    for (var a = 0; a < aliases.length; a++) {
      var target = normHeader(aliases[a]);
      if (!target) continue;
      for (var c = 0; c < headers.length; c++) {
        var h = normalized[c];
        var score = -1;
        if (h === target) score = 1000 - a * 10 - c;
        else if (h.indexOf(target) >= 0) score = 500 - a * 10 - c;
        if (score > bestScore) { bestScore = score; best = c; }
      }
    }
    return best;
  }
  function mapColumns(header, spec) {
    var out = {};
    var headers = (header || []).map(function (h) { return normText(h); });
    for (var key in spec) {
      if (!Object.prototype.hasOwnProperty.call(spec, key)) continue;
      out[key] = findColumn(headers, spec[key]);
    }
    return out;
  }
  function rowHasValue(row) {
    if (!Array.isArray(row)) return false;
    for (var i = 0; i < row.length; i++) {
      if (normText(row[i]) !== '') return true;
    }
    return false;
  }
  function parseDateTime(value) {
    if (value === null || value === undefined || value === '') return { text: '', ts: 0 };
    var y, mo, d, h = 0, mi = 0, se = 0;
    if (value instanceof Date && !isNaN(value.getTime())) {
      y = value.getFullYear(); mo = value.getMonth() + 1; d = value.getDate();
      h = value.getHours(); mi = value.getMinutes(); se = value.getSeconds();
    } else if (typeof value === 'number' && isFinite(value) && value >= 20000 && value <= 80000) {
      var ms = Math.round((value - 25569) * 86400000);
      var dt = new Date(ms);
      y = dt.getUTCFullYear(); mo = dt.getUTCMonth() + 1; d = dt.getUTCDate();
      h = dt.getUTCHours(); mi = dt.getUTCMinutes(); se = dt.getUTCSeconds();
    } else {
      var s = normText(value);
      var compact = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?$/.exec(s.replace(/[-/.年]/g, '').replace(/[月日]/g, '').replace(/:/g, '').replace(/[ T]+/g, ''));
      var m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/.exec(s);
      if (m) {
        y = parseInt(m[1], 10); mo = parseInt(m[2], 10); d = parseInt(m[3], 10);
        h = parseInt(m[4] || '0', 10); mi = parseInt(m[5] || '0', 10); se = parseInt(m[6] || '0', 10);
      } else if (compact) {
        y = parseInt(compact[1], 10); mo = parseInt(compact[2], 10); d = parseInt(compact[3], 10);
        h = parseInt(compact[4] || '0', 10); mi = parseInt(compact[5] || '0', 10); se = parseInt(compact[6] || '0', 10);
      } else return { text: '', ts: 0 };
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return { text: '', ts: 0 };
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return {
      text: y + '-' + pad(mo) + '-' + pad(d) + ' ' + pad(h) + ':' + pad(mi) + ':' + pad(se),
      ts: Date.UTC(y, mo - 1, d, h, mi, se)
    };
  }
  function parseAmount(value) {
    if (typeof value === 'number') return isFinite(value) ? round2(value) : 0;
    var s = normText(value).replace(/[¥￥,，\s]/g, '').replace(/元/g, '');
    if (!s) return 0;
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/^[-−]/.test(s)) { neg = !neg; s = s.slice(1); }
    if (/^\+/.test(s)) s = s.slice(1);
    var n = parseFloat(s);
    if (!isFinite(n)) return 0;
    return round2(neg ? -Math.abs(n) : n);
  }
  function normalizeDirection(raw, rawAmount, status) {
    var s = normText(raw).toLowerCase();
    if (/支出|已支出|转出|借|付款|支付|消费/.test(s) && !/收入|已存入|转入|贷|收款/.test(s)) return '支出';
    if (/收入|已存入|转入|贷|收款|入账/.test(s) && !/支出|已支出|转出|借|付款/.test(s)) return '收入';
    if (/不计收支|中性|其他/.test(s)) return rawAmount < 0 ? '支出' : (rawAmount > 0 ? '收入' : '其他');
    if (!s) {
      var st = normText(status);
      if (/退款|退货|已收钱|收款/.test(st) && !/已支付|已支出/.test(st)) return '收入';
      if (/已支付|已支出|付款/.test(st)) return '支出';
    }
    if (rawAmount < 0) return '支出';
    if (rawAmount > 0) return '收入';
    return '其他';
  }
  function makeTransaction(raw, meta) {
    var rawAmount = parseAmount(raw.amountRaw);
    var dir = normalizeDirection(raw.directionRaw, rawAmount, raw.statusRaw);
    var signed = rawAmount;
    if (dir === '支出') signed = -Math.abs(rawAmount);
    else if (dir === '收入') signed = Math.abs(rawAmount);
    var dt = parseDateTime(raw.timeRaw);
    var channel = meta.channel;
    return {
      channel: channel,
      channelName: CHANNEL_NAMES[channel] || channel,
      fileName: meta.fileName || '',
      sourceRow: meta.sourceRow || 0,
      transactionTime: dt.text,
      timestamp: dt.ts,
      counterparty: normText(raw.counterpartyRaw),
      description: normText(raw.descriptionRaw),
      direction: dir,
      amount: round2(signed),
      amountAbs: round2(Math.abs(signed)),
      paymentMethod: normText(raw.methodRaw),
      status: normText(raw.statusRaw),
      transactionId: normText(raw.idRaw),
      category: '',
      isDuplicate: false,
      duplicateOf: '',
      dedupeKey: '',
      dedupeBasis: '',
      largeAmount: false,
      isSuspectedDuplicate: false,
      suspectedDuplicateOf: '',
      anomalyFlags: [],
      anomalyText: '',
      isAnomaly: false
    };
  }
  function findWechatHeader(rows) {
    for (var i = 0; i < Math.min(rows.length, 120); i++) {
      var joined = (rows[i] || []).map(normText).join('|');
      if (joined.indexOf('交易时间') >= 0 && joined.indexOf('金额') >= 0 && (joined.indexOf('收/支') >= 0 || joined.indexOf('收支') >= 0)) return i;
    }
    return -1;
  }
  function findAlipayHeader(rows) {
    for (var i = 0; i < Math.min(rows.length, 120); i++) {
      var joined = (rows[i] || []).map(normText).join('|');
      if ((joined.indexOf('交易创建时间') >= 0 || joined.indexOf('交易时间') >= 0) && joined.indexOf('金额') >= 0 && (joined.indexOf('收/支') >= 0 || joined.indexOf('收支') >= 0 || joined.indexOf('交易号') >= 0)) return i;
    }
    return -1;
  }
  function isFooterRow(row) {
    var cells = (row || []).map(normText).filter(function (x) { return x !== ''; });
    if (!cells.length) return true;
    var joined = cells.join('|');
    if (/^-{3,}/.test(cells[0])) return true;
    if (/^共\s*\d+\s*笔/.test(cells[0])) return true;
    if (/已收入|已支出|导出时间|统计时间|总计/.test(joined) && cells.length <= 6) return true;
    return false;
  }
  function parseWechatRows(rows, fileName) {
    var headerIndex = findWechatHeader(rows);
    if (headerIndex < 0) throw new Error('未找到微信支付账单表头（需要交易时间/金额/收支列）');
    var header = rows[headerIndex].map(normText);
    var cols = mapColumns(header, {
      time: ['交易时间', '交易日期', '时间'],
      counterparty: ['交易对方', '对方'],
      description: ['商品', '商品说明', '商品名称'],
      direction: ['收/支', '收支类型', '收支'],
      amount: ['金额', '金额(元)'],
      method: ['支付方式'],
      status: ['当前状态', '状态'],
      id: ['交易单号', '交易号', '商户单号']
    });
    if (cols.time < 0 || cols.amount < 0) throw new Error('微信支付账单表头缺少交易时间或金额列');
    var transactions = [], skipped = 0;
    for (var i = headerIndex + 1; i < rows.length; i++) {
      var row = rows[i] || [];
      if (!rowHasValue(row)) continue;
      if (isFooterRow(row)) { skipped++; continue; }
      var raw = {
        timeRaw: row[cols.time],
        counterpartyRaw: cols.counterparty >= 0 ? row[cols.counterparty] : '',
        descriptionRaw: cols.description >= 0 ? row[cols.description] : '',
        directionRaw: cols.direction >= 0 ? row[cols.direction] : '',
        amountRaw: row[cols.amount],
        methodRaw: cols.method >= 0 ? row[cols.method] : '',
        statusRaw: cols.status >= 0 ? row[cols.status] : '',
        idRaw: cols.id >= 0 ? row[cols.id] : ''
      };
      var dt = parseDateTime(raw.timeRaw);
      if (!dt.text || normText(raw.amountRaw) === '') { skipped++; continue; }
      transactions.push(makeTransaction(raw, { channel: 'wechat', fileName: fileName || '', sourceRow: i + 1 }));
    }
    return { channel: 'wechat', channelName: CHANNEL_NAMES.wechat, fileName: fileName || '', headers: header, headerRowIndex: headerIndex, columnMap: cols, transactions: transactions, skippedRows: skipped };
  }
  function parseAlipayRows(rows, fileName) {
    var headerIndex = findAlipayHeader(rows);
    if (headerIndex < 0) throw new Error('未找到支付宝账单表头（需要交易时间/金额/收支列）');
    var header = rows[headerIndex].map(normText);
    var cols = mapColumns(header, {
      time: ['交易创建时间', '付款时间', '交易时间', '创建时间'],
      counterparty: ['交易对方', '对方名称', '商家名称'],
      description: ['商品名称', '商品说明', '摘要'],
      direction: ['收/支', '收支类型', '收支'],
      amount: ['金额（元）', '金额(元)', '金额'],
      method: ['收付款方式', '支付方式', '交易来源地', '资金状态'],
      status: ['交易状态', '状态'],
      id: ['交易号', '交易单号', '流水号', '商家订单号']
    });
    if (cols.time < 0 || cols.amount < 0) throw new Error('支付宝账单表头缺少交易时间或金额列');
    var transactions = [], skipped = 0;
    for (var i = headerIndex + 1; i < rows.length; i++) {
      var row = rows[i] || [];
      if (!rowHasValue(row)) continue;
      if (isFooterRow(row)) { skipped++; if (/^-{3,}/.test(normText(row[0])) || /^共\s*\d+\s*笔/.test(normText(row[0]))) break; continue; }
      var raw = {
        timeRaw: row[cols.time],
        counterpartyRaw: cols.counterparty >= 0 ? row[cols.counterparty] : '',
        descriptionRaw: cols.description >= 0 ? row[cols.description] : '',
        directionRaw: cols.direction >= 0 ? row[cols.direction] : '',
        amountRaw: row[cols.amount],
        methodRaw: cols.method >= 0 ? row[cols.method] : '',
        statusRaw: cols.status >= 0 ? row[cols.status] : '',
        idRaw: cols.id >= 0 ? row[cols.id] : ''
      };
      var dt = parseDateTime(raw.timeRaw);
      if (!dt.text || normText(raw.amountRaw) === '') { skipped++; continue; }
      transactions.push(makeTransaction(raw, { channel: 'alipay', fileName: fileName || '', sourceRow: i + 1 }));
    }
    return { channel: 'alipay', channelName: CHANNEL_NAMES.alipay, fileName: fileName || '', headers: header, headerRowIndex: headerIndex, columnMap: cols, transactions: transactions, skippedRows: skipped };
  }
  function findBankHeaderRow(rows) {
    var bestIndex = -1, bestScore = -1, bestCols = null;
    for (var i = 0; i < Math.min(rows.length, 80); i++) {
      var row = rows[i] || [];
      if (row.length < 3) continue;
      var header = row.map(normText);
      var cols = mapColumns(header, {
        time: ['交易时间', '交易日期', '记账日期', '发生时间', '时间', '日期'],
        counterparty: ['交易对方', '对方户名', '对方名称', '商户名称', '收款方', '付款方', '户名'],
        description: ['商品说明', '商品名称', '摘要', '用途', '交易说明', '备注', '商品'],
        direction: ['收支类型', '收/支', '收支', '方向', '借贷标志'],
        amount: ['金额(元)', '交易金额', '发生额', '金额（元）', '金额'],
        method: ['支付方式', '付款方式', '交易渠道', '渠道'],
        status: ['状态', '当前状态', '交易状态'],
        id: ['交易单号', '交易号', '流水号', '交易流水号', '订单号', '商户单号']
      });
      var score = 0;
      if (cols.time >= 0) score += 4;
      if (cols.amount >= 0) score += 4;
      if (cols.counterparty >= 0) score += 2;
      if (cols.description >= 0) score += 2;
      if (cols.direction >= 0) score += 1;
      if (cols.status >= 0) score += 1;
      if (cols.id >= 0) score += 1;
      if (cols.time >= 0 && cols.amount >= 0 && score > bestScore) { bestScore = score; bestIndex = i; bestCols = cols; }
    }
    return { index: bestIndex, cols: bestCols };
  }
  function parseBankRows(rows, fileName, sheetName) {
    var found = findBankHeaderRow(rows);
    if (found.index < 0) throw new Error('未找到银行账单表头（需要交易时间/金额列）');
    var headerIndex = found.index;
    var cols = found.cols;
    var header = (rows[headerIndex] || []).map(normText);
    var transactions = [], skipped = 0;
    for (var i = headerIndex + 1; i < rows.length; i++) {
      var row = rows[i] || [];
      if (!rowHasValue(row)) continue;
      if (isFooterRow(row)) { skipped++; continue; }
      var raw = {
        timeRaw: row[cols.time],
        counterpartyRaw: cols.counterparty >= 0 ? row[cols.counterparty] : '',
        descriptionRaw: cols.description >= 0 ? row[cols.description] : '',
        directionRaw: cols.direction >= 0 ? row[cols.direction] : '',
        amountRaw: row[cols.amount],
        methodRaw: cols.method >= 0 ? row[cols.method] : '',
        statusRaw: cols.status >= 0 ? row[cols.status] : '',
        idRaw: cols.id >= 0 ? row[cols.id] : ''
      };
      var dt = parseDateTime(raw.timeRaw);
      if (!dt.text || normText(raw.amountRaw) === '') { skipped++; continue; }
      var tx = makeTransaction(raw, { channel: 'bank', fileName: fileName || '', sourceRow: i + 1 });
      tx.sheetName = sheetName || '';
      transactions.push(tx);
    }
    return { channel: 'bank', channelName: CHANNEL_NAMES.bank, fileName: fileName || '', sheetName: sheetName || '', headers: header, headerRowIndex: headerIndex, columnMap: cols, transactions: transactions, skippedRows: skipped };
  }
  function decodeXml(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(parseInt(d, 10)); })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  function xmlAttrs(tag) {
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
  function parseSheetRows(xml, shared) {
    var rows = [];
    var rowRe = /<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g, rm;
    while ((rm = rowRe.exec(xml))) {
      var cells = [];
      var cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g, cm;
      var seq = 0;
      while ((cm = cellRe.exec(rm[1]))) {
        var ca = xmlAttrs('<c ' + cm[1] + '>');
        var body = cm[2] || '';
        var col = ca.r ? colIndexFromRef(ca.r) : seq;
        if (col < 0) col = seq;
        seq = col + 1;
        while (cells.length <= col) cells.push('');
        var t = ca.t || 'n';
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
        cells[col] = val;
      }
      rows.push(cells);
    }
    return rows;
  }
  async function parseXlsxRows(input) {
    var bytes = bytesFrom(input);
    if (!bytes) throw new Error('XLSX 输入必须是字节数组');
    if (!RMUnzip || typeof RMUnzip.unzipEntries !== 'function') throw new Error('XLSX 解析组件未加载');
    var entries = await RMUnzip.unzipEntries(bytes);
    var files = {};
    for (var i = 0; i < entries.length; i++) files[entries[i].path] = entries[i].data;
    var decode = RMUnzip.decodeUtf8;
    var wbXml = files['xl/workbook.xml'] ? decode(files['xl/workbook.xml']) : '';
    if (!wbXml) throw new Error('XLSX 缺少 workbook.xml');
    var relsXml = files['xl/_rels/workbook.xml.rels'] ? decode(files['xl/_rels/workbook.xml.rels']) : '';
    var relMap = {}, rm, rRe = /<(?:\w+:)?Relationship\b[^>]*>/g;
    while ((rm = rRe.exec(relsXml))) {
      var a = xmlAttrs(rm[0]);
      if (a.Id && a.Target) relMap[a.Id] = a.Target;
    }
    var shared = files['xl/sharedStrings.xml'] ? parseSharedStrings(decode(files['xl/sharedStrings.xml'])) : [];
    var sheets = [], sm, sRe = /<(?:\w+:)?sheet\b[^>]*\/?>/g;
    while ((sm = sRe.exec(wbXml))) {
      var sa = xmlAttrs(sm[0]);
      if (!sa.name) continue;
      var rid = sa['r:id'] || sa.id || '';
      var target = relMap[rid];
      if (!target) continue;
      var path = resolveZipPath('xl', target);
      if (!files[path]) continue;
      sheets.push({ name: sa.name, rows: parseSheetRows(decode(files[path]), shared) });
    }
    return sheets;
  }
  function parseBankXlsx(input, fileName) {
    return parseXlsxRows(input).then(function (sheets) {
      var firstResult = null;
      for (var i = 0; i < sheets.length; i++) {
        try {
          var parsed = parseBankRows(sheets[i].rows, fileName || '', sheets[i].name);
          if (!firstResult) firstResult = parsed;
          if (parsed.transactions.length) {
            parsed.sheetCount = sheets.length;
            parsed.sheetNames = sheets.map(function (s) { return s.name; });
            return parsed;
          }
        } catch (e) {}
      }
      if (firstResult) {
        firstResult.sheetCount = sheets.length;
        firstResult.sheetNames = sheets.map(function (s) { return s.name; });
        return firstResult;
      }
      throw new Error('银行 XLSX 中未找到可用账单工作表');
    });
  }
  function parseBankStatement(input, fileName, options) {
    if (Array.isArray(input)) return parseBankRows(input, fileName || '', options && options.sheetName);
    if (typeof input === 'string') return parseBankRows(parseCsvRows(input), fileName || '');
    var bytes = bytesFrom(input);
    if (!bytes) return parseBankRows(parseCsvRows(decodeBytes(input)), fileName || '');
    if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4B) return parseBankXlsx(bytes, fileName || '');
    return parseBankRows(parseCsvRows(decodeBytes(bytes)), fileName || '');
  }
  function parseBillText(text, fileName, options) {
    var str = decodeBytes(text);
    var name = String(fileName || '');
    var sample = str.slice(0, 4000) + '\n' + name;
    var rows = parseCsvRows(str);
    if (/微信支付账单|微信支付|wechat/i.test(sample) || findWechatHeader(rows) >= 0 && /商户单号|微信/.test(sample)) return parseWechatRows(rows, name);
    if (/支付宝|alipay/i.test(sample) || findAlipayHeader(rows) >= 0 && /商家订单号|支付宝/.test(sample)) return parseAlipayRows(rows, name);
    return parseBankRows(rows, name);
  }
  function parseWechatCsv(input, fileName) {
    var text = decodeBytes(input);
    return parseBillText(text, fileName || 'wechat_bill.csv', { channel: 'wechat' });
  }
  function parseAlipayCsv(input, fileName) {
    var text = decodeBytes(input);
    return parseBillText(text, fileName || 'alipay_bill.csv', { channel: 'alipay' });
  }
  async function parseBillFile(input, options) {
    options = options || {};
    if (input && typeof input === 'object' && !Array.isArray(input) && !(input instanceof Uint8Array) && !(input instanceof ArrayBuffer)) {
      var name = input.name || input.fileName || '';
      if (Array.isArray(input.rows)) {
        if (options.channel === 'wechat') return parseWechatRows(input.rows, name);
        if (options.channel === 'alipay') return parseAlipayRows(input.rows, name);
        return parseBankRows(input.rows, name, input.sheetName || '');
      }
      if (input.bytes) {
        var b = bytesFrom(input.bytes);
        if (b && b.length >= 2 && b[0] === 0x50 && b[1] === 0x4B) return parseBankStatement(b, name, options);
        return parseBillText(input.bytes, name, options);
      }
      if (typeof input.text === 'string') return parseBillText(input.text, name, options);
    }
    if (typeof input === 'string') return parseBillText(input, options.fileName || '');
    var bytes = bytesFrom(input);
    if (bytes && bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4B) return parseBankStatement(bytes, options.fileName || '', options);
    return parseBillText(bytes || input, options.fileName || '', options);
  }
  async function analyzeBillFiles(files, options) {
    options = options || {};
    var parsed = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      try {
        var res = await parseBillFile(f, options);
        parsed.push(res);
      } catch (e) {
        parsed.push({ channel: 'unknown', fileName: f && (f.name || f.fileName) || '', transactions: [], error: e && e.message ? e.message : String(e) });
      }
    }
    var all = [];
    for (var j = 0; j < parsed.length; j++) all = all.concat(parsed[j].transactions || []);
    var result = reconcileTransactions(all, options);
    result.files = parsed.map(function (p) { return { fileName: p.fileName || '', channel: p.channel || '', channelName: p.channelName || '', count: (p.transactions || []).length, skippedRows: p.skippedRows || 0, error: p.error || '' }; });
    return result;
  }
  function normalizeCustomRules(customRules) {
    var out = [];
    if (!customRules) return out;
    if (Array.isArray(customRules)) {
      for (var i = 0; i < customRules.length; i++) {
        var r = customRules[i] || {};
        var cat = r.category || r.name || '';
        var kws = r.keywords || r.words || [];
        if (typeof kws === 'string') kws = kws.split(/[,，;；|\s]+/);
        if (cat && kws.length) out.push({ category: cat, keywords: kws });
      }
      return out;
    }
    if (typeof customRules === 'object') {
      for (var key in customRules) {
        if (!Object.prototype.hasOwnProperty.call(customRules, key)) continue;
        var list = customRules[key];
        if (typeof list === 'string') list = list.split(/[,，;；|\s]+/);
        if (Array.isArray(list) && list.length) out.push({ category: key, keywords: list });
      }
    }
    return out;
  }
  function criteriaText(tx) {
    return (normText(tx.counterparty) + ' ' + normText(tx.description) + ' ' + normText(tx.status) + ' ' + normText(tx.paymentMethod)).toLowerCase();
  }
  function categorizeTransaction(tx, options) {
    var custom = normalizeCustomRules(options && options.customRules);
    var text = criteriaText(tx || {});
    for (var c = 0; c < custom.length; c++) {
      for (var ck = 0; ck < custom[c].keywords.length; ck++) {
        var cw = normText(custom[c].keywords[ck]).toLowerCase();
        if (cw && text.indexOf(cw) >= 0) return custom[c].category;
      }
    }
    for (var r = 0; r < DEFAULT_KEYWORD_RULES.length; r++) {
      var rule = DEFAULT_KEYWORD_RULES[r];
      for (var k = 0; k < rule.keywords.length; k++) {
        if (text.indexOf(rule.keywords[k].toLowerCase()) >= 0) return rule.category;
      }
    }
    return '其他';
  }
  function hashString(str) {
    var s = String(str || ''), h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= c + i;
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    var hex1 = ('00000000' + h1.toString(16)).slice(-8);
    var hex2 = ('00000000' + h2.toString(16)).slice(-8);
    return hex1 + hex2;
  }
  function makeDedupeKey(tx) {
    var id = normText(tx.transactionId).replace(/\s+/g, '').toLowerCase();
    if (id) return 'id:' + id;
    var basis = [
      normText(tx.transactionTime),
      round2(tx.amount).toFixed(2),
      normText(tx.counterparty).toLowerCase()
    ].join('|');
    return 'hash:' + hashString(basis);
  }
  function categorizeRows(rows) {
    var result = rows.slice();
    for (var i = 0; i < result.length; i++) {
      result[i] = Object.assign({}, result[i]);
      result[i].category = result[i].category || '其他';
    }
    return result;
  }
  function summarizeTransactions(rows) {
    var unique = (rows || []).filter(function (r) { return !r.isDuplicate; });
    var catMap = {}, channelMap = {}, monthMap = {};
    for (var i = 0; i < CATEGORIES.length; i++) catMap[CATEGORIES[i]] = { category: CATEGORIES[i], count: 0, income: 0, expense: 0, net: 0 };
    var totalIncome = 0, totalExpense = 0;
    for (var r = 0; r < unique.length; r++) {
      var row = unique[r];
      var amount = Number(row.amount) || 0;
      var income = amount > 0 ? amount : 0;
      var expense = amount < 0 ? Math.abs(amount) : 0;
      totalIncome = round2(totalIncome + income);
      totalExpense = round2(totalExpense + expense);
      var cat = row.category || '其他';
      if (!catMap[cat]) catMap[cat] = { category: cat, count: 0, income: 0, expense: 0, net: 0 };
      catMap[cat].count++;
      catMap[cat].income = round2(catMap[cat].income + income);
      catMap[cat].expense = round2(catMap[cat].expense + expense);
      catMap[cat].net = round2(catMap[cat].income - catMap[cat].expense);
      var ch = row.channel || 'bank';
      if (!channelMap[ch]) channelMap[ch] = { channel: ch, channelName: CHANNEL_NAMES[ch] || ch, count: 0, income: 0, expense: 0, net: 0 };
      channelMap[ch].count++;
      channelMap[ch].income = round2(channelMap[ch].income + income);
      channelMap[ch].expense = round2(channelMap[ch].expense + expense);
      channelMap[ch].net = round2(channelMap[ch].income - channelMap[ch].expense);
      var month = String(row.transactionTime || '').slice(0, 7) || '未知';
      if (!monthMap[month]) monthMap[month] = { month: month, count: 0, income: 0, expense: 0, net: 0 };
      monthMap[month].count++;
      monthMap[month].income = round2(monthMap[month].income + income);
      monthMap[month].expense = round2(monthMap[month].expense + expense);
      monthMap[month].net = round2(monthMap[month].income - monthMap[month].expense);
    }
    var categories = [];
    CATEGORIES.forEach(function (c) { categories.push(catMap[c]); });
    Object.keys(catMap).forEach(function (c) { if (CATEGORIES.indexOf(c) < 0) categories.push(catMap[c]); });
    var channels = [];
    ['wechat', 'alipay', 'bank'].forEach(function (c) { if (channelMap[c]) channels.push(channelMap[c]); });
    Object.keys(channelMap).forEach(function (c) { if (['wechat', 'alipay', 'bank'].indexOf(c) < 0) channels.push(channelMap[c]); });
    var monthly = Object.keys(monthMap).sort().map(function (m) { return monthMap[m]; });
    return {
      count: unique.length,
      income: totalIncome,
      expense: totalExpense,
      net: round2(totalIncome - totalExpense),
      categories: categories,
      channels: channels,
      monthly: monthly
    };
  }
  function reconcileTransactions(transactions, options) {
    options = options || {};
    var largeThreshold = options.largeAmountThreshold === undefined ? 5000 : Number(options.largeAmountThreshold);
    if (!isFinite(largeThreshold) || largeThreshold < 0) largeThreshold = 5000;
    var suspectedHours = options.suspectedDuplicateWindowHours === undefined ? 24 : Number(options.suspectedDuplicateWindowHours);
    if (!isFinite(suspectedHours) || suspectedHours < 0) suspectedHours = 24;
    var suspectedMs = suspectedHours * 3600 * 1000;
    var rows = [];
    var list = Array.isArray(transactions) ? transactions : [];
    for (var i = 0; i < list.length; i++) {
      var src = list[i] || {};
      var copy = Object.assign({}, src);
      copy.amount = round2(copy.amount);
      if (!copy.transactionTime) {
        var dt = parseDateTime(copy.transactionTime || copy.time || '');
        copy.transactionTime = dt.text;
        copy.timestamp = dt.ts;
      }
      if (!copy.timestamp) copy.timestamp = parseDateTime(copy.transactionTime).ts;
      copy.category = categorizeTransaction(copy, options);
      copy.index = i + 1;
      copy.isDuplicate = false;
      copy.duplicateOf = '';
      copy.largeAmount = false;
      copy.isSuspectedDuplicate = false;
      copy.suspectedDuplicateOf = '';
      copy.anomalyFlags = [];
      copy.anomalyText = '';
      copy.isAnomaly = false;
      copy.dedupeKey = makeDedupeKey(copy);
      copy.dedupeBasis = normText(copy.transactionId) ? '交易单号' : '时间+金额+对方哈希';
      rows.push(copy);
    }
    var seen = {};
    for (var d = 0; d < rows.length; d++) {
      var row = rows[d];
      if (seen[row.dedupeKey]) {
        row.isDuplicate = true;
        row.duplicateOf = seen[row.dedupeKey].index;
        row.anomalyFlags.push('重复交易');
      } else {
        seen[row.dedupeKey] = { index: row.index, fileName: row.fileName || '', row: row };
      }
    }
    var uniqueSoFar = [];
    for (var a = 0; a < rows.length; a++) {
      var item = rows[a];
      if (item.isDuplicate) continue;
      if (Math.abs(item.amount) >= largeThreshold && largeThreshold > 0 && item.amount !== 0) {
        item.largeAmount = true;
        item.anomalyFlags.push('大额交易');
      }
      var suspected = null;
      for (var p = uniqueSoFar.length - 1; p >= 0; p--) {
        var prev = uniqueSoFar[p];
        if (normText(prev.counterparty).toLowerCase() !== normText(item.counterparty).toLowerCase()) continue;
        if (normText(prev.counterparty) === '') continue;
        if (round2(prev.amount) !== round2(item.amount)) continue;
        if (!prev.timestamp || !item.timestamp) continue;
        if (Math.abs(prev.timestamp - item.timestamp) <= suspectedMs) { suspected = prev; break; }
      }
      if (suspected) {
        item.isSuspectedDuplicate = true;
        item.suspectedDuplicateOf = suspected.index;
        item.anomalyFlags.push('疑似重复支付');
      }
      uniqueSoFar.push(item);
    }
    for (var x = 0; x < rows.length; x++) {
      var rr = rows[x];
      var notes = [];
      if (rr.isDuplicate) notes.push('与第 ' + rr.duplicateOf + ' 笔交易单号/哈希相同');
      if (rr.largeAmount) notes.push('金额绝对值≥' + largeThreshold + '元');
      if (rr.isSuspectedDuplicate) notes.push('与第 ' + rr.suspectedDuplicateOf + ' 笔同对方同金额且间隔≤' + suspectedHours + '小时');
      rr.anomalyText = notes.join('；');
      rr.isAnomaly = rr.anomalyFlags.length > 0;
    }
    var summary = summarizeTransactions(rows);
    var result = {
      rows: rows,
      totalCount: rows.length,
      uniqueCount: rows.filter(function (r) { return !r.isDuplicate; }).length,
      duplicateCount: rows.filter(function (r) { return r.isDuplicate; }).length,
      largeAmountCount: rows.filter(function (r) { return r.largeAmount; }).length,
      suspectedDuplicateCount: rows.filter(function (r) { return r.isSuspectedDuplicate; }).length,
      anomalyRows: rows.filter(function (r) { return r.isAnomaly; }),
      income: summary.income,
      expense: summary.expense,
      net: summary.net,
      summary: summary,
      categorySummary: summary.categories,
      channelSummary: summary.channels,
      monthlySummary: summary.monthly,
      categories: CATEGORIES.slice(),
      options: { largeAmountThreshold: largeThreshold, suspectedDuplicateWindowHours: suspectedHours, customRules: normalizeCustomRules(options.customRules) }
    };
    return result;
  }
  function buildWorkbookSheets(result, options) {
    options = options || {};
    var rows = Array.isArray(options.rows) ? options.rows : (result && result.rows ? result.rows : []);
    var detail = [DETAIL_HEADERS.slice()];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      detail.push([
        r.index,
        r.channelName || CHANNEL_NAMES[r.channel] || r.channel || '',
        r.fileName || '',
        r.transactionTime || '',
        r.counterparty || '',
        r.description || '',
        r.direction || '',
        round2(r.amount),
        r.paymentMethod || '',
        r.status || '',
        r.transactionId || '',
        r.category || '其他',
        r.isDuplicate ? '是' : '否',
        r.duplicateOf === '' || r.duplicateOf === null || r.duplicateOf === undefined ? '' : r.duplicateOf,
        (r.anomalyFlags || []).join('；'),
        r.anomalyText || '',
        r.dedupeKey || ''
      ]);
    }
    var summary = summarizeTransactions(rows);
    var categorySheet = [CATEGORY_HEADERS.slice()];
    summary.categories.forEach(function (c) {
      categorySheet.push(['分类', c.category, c.count, c.income, c.expense, c.net]);
    });
    summary.channels.forEach(function (c) {
      categorySheet.push(['渠道', c.channelName, c.count, c.income, c.expense, c.net]);
    });
    var anomalySheet = [ANOMALY_HEADERS.slice()];
    rows.filter(function (r) { return r.isAnomaly; }).forEach(function (r) {
      anomalySheet.push([
        (r.anomalyFlags || []).join('；'),
        r.index,
        r.channelName || CHANNEL_NAMES[r.channel] || r.channel || '',
        r.fileName || '',
        r.transactionTime || '',
        r.counterparty || '',
        r.description || '',
        round2(r.amount),
        r.transactionId || '',
        r.category || '其他',
        r.anomalyText || ''
      ]);
    });
    var monthlySheet = [MONTHLY_HEADERS.slice()];
    summary.monthly.forEach(function (m) {
      monthlySheet.push([m.month, m.count, m.income, m.expense, m.net]);
    });
    return {
      '对账明细': detail,
      '分类汇总': categorySheet,
      '重复与异常': anomalySheet,
      '月度收支': monthlySheet
    };
  }
  function mergeTransactions(parsedList, options) {
    var all = [];
    var list = Array.isArray(parsedList) ? parsedList : [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {};
      if (Array.isArray(p)) all = all.concat(p);
      else if (Array.isArray(p.transactions)) all = all.concat(p.transactions);
      else if (p.channel || p.transactionTime) all.push(p);
    }
    return reconcileTransactions(all, options);
  }
  function parseWechatBill(input, fileName) { return parseWechatCsv(input, fileName); }
  function parseAlipayBill(input, fileName) { return parseAlipayCsv(input, fileName); }
  function parseBankCsv(input, fileName) { return parseBankStatement(input, fileName); }
  function toExportTables(result, options) { return buildWorkbookSheets(result, options); }
  return {
    VERSION: '1.0.0',
    CATEGORIES: CATEGORIES,
    DEFAULT_KEYWORD_RULES: DEFAULT_KEYWORD_RULES,
    DETAIL_HEADERS: DETAIL_HEADERS,
    CATEGORY_HEADERS: CATEGORY_HEADERS,
    ANOMALY_HEADERS: ANOMALY_HEADERS,
    MONTHLY_HEADERS: MONTHLY_HEADERS,
    SHEET_NAMES: ['对账明细', '分类汇总', '重复与异常', '月度收支'],
    decodeBytes: decodeBytes,
    parseCsvRows: parseCsvRows,
    parseDateTime: parseDateTime,
    parseAmount: parseAmount,
    normalizeDirection: normalizeDirection,
    parseWechatCsv: parseWechatCsv,
    parseWechatBill: parseWechatBill,
    parseAlipayCsv: parseAlipayCsv,
    parseAlipayBill: parseAlipayBill,
    parseBankStatement: parseBankStatement,
    parseBankXlsx: parseBankXlsx,
    parseBankCsv: parseBankCsv,
    parseBillText: parseBillText,
    parseBillFile: parseBillFile,
    parseXlsxRows: parseXlsxRows,
    analyzeBillFiles: analyzeBillFiles,
    categorizeTransaction: categorizeTransaction,
    normalizeCustomRules: normalizeCustomRules,
    makeDedupeKey: makeDedupeKey,
    hashString: hashString,
    reconcileTransactions: reconcileTransactions,
    mergeTransactions: mergeTransactions,
    summarizeTransactions: summarizeTransactions,
    buildWorkbookSheets: buildWorkbookSheets,
    toExportTables: toExportTables
  };
});
