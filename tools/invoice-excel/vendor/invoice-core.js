(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./unzip.js'), require('./pdf.js'));
  else root.InvoiceCore = factory(root.RMUnzip, root.RMPdf);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (RMUnzip, RMPdf) {
  var FINANCE_HEADERS = ['序号', '文件名', '来源格式', '是否重复', '发票号码', '开票日期', '购方名称', '购方税号', '销方名称', '销方税号', '项目名称', '不含税金额', '税额', '价税合计'];

  function round2(n) {
    var v = Number(n);
    if (!isFinite(v)) return 0;
    return Math.round((v + Number.EPSILON) * 100) / 100;
  }
  function decodeXml(s) {
    if (s === undefined || s === null) return '';
    return String(s)
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(parseInt(d, 10)); })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function findTagAll(xml, tags) {
    var out = [];
    for (var i = 0; i < tags.length; i++) {
      var re = new RegExp('<(?:[A-Za-z0-9_.-]+:)?' + escapeRe(tags[i]) + '\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_.-]+:)?' + escapeRe(tags[i]) + '>', 'g');
      var m;
      while ((m = re.exec(xml))) {
        var val = decodeXml(m[1]).trim();
        if (val !== '') out.push(val);
      }
      if (out.length) return out;
    }
    return out;
  }
  function findTag(xml, tags) {
    var all = findTagAll(xml, tags);
    return all.length ? all[0] : '';
  }
  function findBlock(xml, tags) {
    for (var i = 0; i < tags.length; i++) {
      var re = new RegExp('<(?:[A-Za-z0-9_.-]+:)?' + escapeRe(tags[i]) + '\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_.-]+:)?' + escapeRe(tags[i]) + '>');
      var m = re.exec(xml);
      if (m) return m[1];
    }
    return '';
  }
  function parseAmount(s) {
    if (typeof s === 'number') return round2(s);
    if (!s) return 0;
    var m = /-?[\d,]+(?:\.\d+)?/.exec(String(s).replace(/[¥￥\s]/g, ''));
    return m ? round2(parseFloat(m[0].replace(/,/g, ''))) : 0;
  }
  function normalizeDate(s) {
    if (!s) return '';
    s = String(s).trim();
    var m = /(\d{4})\s*[年\-\/.]\s*(\d{1,2})\s*[月\-\/.]\s*(\d{1,2})\s*日?/.exec(s);
    if (!m) m = /^(\d{4})(\d{2})(\d{2})/.exec(s);
    if (!m) return s.slice(0, 10);
    var mm = String(parseInt(m[2], 10)).padStart(2, '0');
    var dd = String(parseInt(m[3], 10)).padStart(2, '0');
    return m[1] + '-' + mm + '-' + dd;
  }
  function emptyRecord(sourceType, fileName) {
    return {
      fileName: fileName || '',
      sourceType: sourceType || '',
      invoiceNumber: '',
      invoiceType: '',
      issueDate: '',
      buyerName: '',
      buyerTaxId: '',
      sellerName: '',
      sellerTaxId: '',
      itemName: '',
      amountWithoutTax: 0,
      taxAmount: 0,
      totalAmount: 0,
      isDuplicate: false,
      duplicateOf: null
    };
  }
  function parseInvoiceXml(xmlText, fileName) {
    var xml = String(xmlText || '');
    var rec = emptyRecord('xml', fileName);
    rec.invoiceNumber = findTag(xml, ['InvoiceNumber', 'EInvoiceID', 'Fphm', 'EIid', 'InvoiceNo']);
    rec.issueDate = normalizeDate(findTag(xml, ['IssueTime', 'Kprq', 'RequestTime', 'InvoiceDate']));
    rec.invoiceType = findTag(xml, ['InvoiceType', 'GeneralOrSpecialVAT', 'EInvoiceType', 'EInvoiceTag']);

    var sellerBlock = findBlock(xml, ['SellerInformation', 'SellerInfo', 'SalerInformation']);
    var buyerBlock = findBlock(xml, ['BuyerInformation', 'BuyerInfo', 'PurchaserInformation']);
    rec.sellerName = findTag(xml, ['SellerName', 'SalerName']) || findTag(sellerBlock, ['SellerName', 'SalerName', 'Name']);
    rec.sellerTaxId = findTag(xml, ['SellerIdentNum', 'SellerIdNum', 'SellerTaxId', 'SalerTaxNo']) || findTag(sellerBlock, ['SellerIdNum', 'SellerIdentNum', 'TaxIdNum', 'TaxNo']);
    rec.buyerName = findTag(xml, ['BuyerName', 'PurchaserName']) || findTag(buyerBlock, ['BuyerName', 'PurchaserName', 'Name']);
    rec.buyerTaxId = findTag(xml, ['BuyerIdentNum', 'BuyerIdNum', 'BuyerTaxId']) || findTag(buyerBlock, ['BuyerIdNum', 'BuyerIdentNum', 'TaxIdNum', 'TaxNo']);

    rec.amountWithoutTax = parseAmount(findTag(xml, ['TotalAmWithoutTax', 'TotalAmountWithoutTax', 'AmountWithoutTax', 'TotalAmWithoutTaxAmount']));
    rec.taxAmount = parseAmount(findTag(xml, ['TotalTaxAm', 'TotalTaxAmount', 'TaxAmount', 'TotalTax']));
    rec.totalAmount = parseAmount(findTag(xml, ['TotalTax-includedAmount', 'TotalTaxIncludedAmount', 'TotalAmountWithTax', 'TaxIncludedAmount']));
    if (!rec.totalAmount && (rec.amountWithoutTax || rec.taxAmount)) rec.totalAmount = round2(rec.amountWithoutTax + rec.taxAmount);
    if (!rec.amountWithoutTax && rec.totalAmount && rec.taxAmount) rec.amountWithoutTax = round2(rec.totalAmount - rec.taxAmount);

    var items = findTagAll(xml, ['ItemName', 'GoodsName', 'CommodityName']);
    rec.itemName = items.join('；');
    if (!rec.itemName) {
      var itemBlocks = [];
      var blockRe = /<(?:[A-Za-z0-9_.-]+:)?IssuItemInformation\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?IssuItemInformation>/g, bm;
      while ((bm = blockRe.exec(xml))) itemBlocks.push(bm[1]);
      for (var i = 0; i < itemBlocks.length; i++) {
        var nm = findTag(itemBlocks[i], ['ItemName', 'GoodsName']);
        if (nm) items.push(nm);
      }
      rec.itemName = items.join('；');
    }
    return rec;
  }
  function parseInvoicePlainText(text, sourceType, fileName) {
    var src = String(text || '').replace(/\r\n?/g, '\n');
    var rec = emptyRecord(sourceType || 'text', fileName);
    var m;

    m = /(?:发票号码|发票号|数电票号码|票据号码|InvoiceNumber|Invoice No\.?)\s*[:：]?\s*(\d{20}|\d{8,12})(?!\d)/i.exec(src);
    if (!m) m = /(?:^|[^\d])(\d{20})(?!\d)/.exec(src);
    if (m) rec.invoiceNumber = m[1];

    m = /(?:开票日期|开具日期|IssueDate|Issue Date)\s*[:：]?\s*(\d{4}\s*[年\-\/.]\s*\d{1,2}\s*[月\-\/.]\s*\d{1,2}\s*日?)/i.exec(src);
    if (!m) m = /(\d{4}\s*[年\-\/.]\s*\d{1,2}\s*[月\-\/.]\s*\d{1,2}\s*日?)/.exec(src);
    if (m) rec.issueDate = normalizeDate(m[1]);

    m = /(?:购买方名称|购方名称|购买方\s*名称|BuyerName|Buyer Name)\s*[:：]\s*([^\n]+)/i.exec(src);
    if (m) rec.buyerName = m[1].trim();
    m = /(?:销售方名称|销方名称|销售方\s*名称|SellerName|Seller Name)\s*[:：]\s*([^\n]+)/i.exec(src);
    if (m) rec.sellerName = m[1].trim();

    m = /(?:购买方|购方|Buyer)[^\n]{0,24}?(?:纳税人识别号|统一社会信用代码|税号|TaxID|Tax ID)\s*[:：]\s*([0-9A-Z]{15,20})/i.exec(src);
    if (m) rec.buyerTaxId = m[1].trim();
    m = /(?:销售方|销方|Seller)[^\n]{0,24}?(?:纳税人识别号|统一社会信用代码|税号|TaxID|Tax ID)\s*[:：]\s*([0-9A-Z]{15,20})/i.exec(src);
    if (m) rec.sellerTaxId = m[1].trim();

    m = /(?:合计金额|不含税金额|金额合计|合计不含税金额|AmountWithoutTax|TotalAmWithoutTax)\s*[:：]?\s*[¥￥]?\s*([\d,]+(?:\.\d+)?)/i.exec(src);
    if (m) rec.amountWithoutTax = parseAmount(m[1]);
    m = /(?:合计税额|税额合计|税额|TaxAmount|TotalTaxAm)\s*[:：]?\s*[¥￥]?\s*([\d,]+(?:\.\d+)?)/i.exec(src);
    if (m) rec.taxAmount = parseAmount(m[1]);
    m = /(?:价税合计(?:\s*[（(]\s*小写\s*[）)])?|TotalWithTax|TotalTax-includedAmount)\s*[:：]?\s*[¥￥]?\s*([\d,]+(?:\.\d+)?)/i.exec(src);
    if (!m) m = /小写\s*[）)]?\s*[:：]?\s*[¥￥]?\s*([\d,]+(?:\.\d+)?)/.exec(src);
    if (m) rec.totalAmount = parseAmount(m[1]);
    if (!rec.totalAmount && (rec.amountWithoutTax || rec.taxAmount)) rec.totalAmount = round2(rec.amountWithoutTax + rec.taxAmount);
    if (!rec.amountWithoutTax && rec.totalAmount && rec.taxAmount) rec.amountWithoutTax = round2(rec.totalAmount - rec.taxAmount);

    m = /(?:项目名称|货物或应税劳务名称|货物或应税劳务、服务名称|ItemName)\s*[:：]\s*([^\n]+)/i.exec(src);
    if (m) rec.itemName = m[1].trim();

    m = /(?:发票类型|InvoiceType)\s*[:：]\s*([^\n]+)/i.exec(src);
    if (m) rec.invoiceType = m[1].trim();
    else {
      m = /(电子发票[^\n]*|增值税专用发票|增值税普通发票|数电票)/.exec(src);
      if (m) rec.invoiceType = m[1].trim();
    }
    return rec;
  }
  function parseInvoiceOfdEntries(textEntries, fileName) {
    var entries = Array.isArray(textEntries) ? textEntries : [];
    var chunks = [];
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i] || {};
      var xml = e.xml;
      if (xml === undefined && e.data) xml = RMUnzip.decodeUtf8(e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data));
      if (typeof xml !== 'string') continue;
      var re = /<(?:[A-Za-z0-9_.-]+:)?TextCode\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?TextCode>/g, m;
      while ((m = re.exec(xml))) chunks.push(decodeXml(m[1]).trim());
    }
    return parseInvoicePlainText(chunks.join('\n'), 'ofd', fileName);
  }
  function summarizeInvoices(records) {
    var list = Array.isArray(records) ? records : [];
    var rows = [], seen = {}, duplicates = [], dupSet = {};
    var totalWithout = 0, totalTax = 0, totalWith = 0, allWith = 0;
    for (var i = 0; i < list.length; i++) {
      var src = list[i] || {};
      var row = {};
      for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) row[k] = src[k];
      row.amountWithoutTax = round2(row.amountWithoutTax || 0);
      row.taxAmount = round2(row.taxAmount || 0);
      row.totalAmount = round2(row.totalAmount || 0);
      allWith = round2(allWith + row.totalAmount);
      var key = row.invoiceNumber ? String(row.invoiceNumber).trim() : [row.issueDate || '', row.sellerName || '', row.totalAmount || 0].join('|');
      if (!key || key === '||0') key = [row.fileName || '', row.totalAmount || 0].join('|');
      if (seen[key]) {
        row.isDuplicate = true;
        row.duplicateOf = seen[key];
        var dupLabel = row.invoiceNumber || key;
        if (!dupSet[dupLabel]) { dupSet[dupLabel] = true; duplicates.push(dupLabel); }
      } else {
        seen[key] = row.fileName || row.invoiceNumber || key;
        row.isDuplicate = false;
        row.duplicateOf = null;
        totalWithout = round2(totalWithout + row.amountWithoutTax);
        totalTax = round2(totalTax + row.taxAmount);
        totalWith = round2(totalWith + row.totalAmount);
      }
      rows.push(row);
    }
    var summary = {
      totalCount: rows.length,
      uniqueCount: rows.length - rows.filter(function (r) { return r.isDuplicate; }).length,
      duplicateCount: rows.filter(function (r) { return r.isDuplicate; }).length,
      duplicateInvoiceNumbers: duplicates,
      totalAmountWithoutTax: totalWithout,
      totalTax: totalTax,
      totalAmountWithTax: totalWith,
      allFilesTotalWithTax: allWith,
      headers: FINANCE_HEADERS.slice(),
      rows: rows,
      duplicates: duplicates
    };
    return summary;
  }
  function toFinanceTable(summary) {
    var rows = summary && summary.rows ? summary.rows : [];
    var table = [FINANCE_HEADERS.slice()];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      table.push([
        i + 1,
        r.fileName || '',
        r.sourceType || '',
        r.isDuplicate ? '是' : '否',
        r.invoiceNumber || '',
        r.issueDate || '',
        r.buyerName || '',
        r.buyerTaxId || '',
        r.sellerName || '',
        r.sellerTaxId || '',
        r.itemName || '',
        round2(r.amountWithoutTax),
        round2(r.taxAmount),
        round2(r.totalAmount)
      ]);
    }
    return table;
  }
  async function extractPdfText(input) {
    return RMPdf.extractPdfText(input);
  }
  return {
    FINANCE_HEADERS: FINANCE_HEADERS,
    parseInvoiceXml: parseInvoiceXml,
    parseInvoiceOfdEntries: parseInvoiceOfdEntries,
    parseInvoicePlainText: parseInvoicePlainText,
    summarizeInvoices: summarizeInvoices,
    toFinanceTable: toFinanceTable,
    extractPdfText: extractPdfText,
    unzipEntries: RMUnzip.unzipEntries,
    normalizeDate: normalizeDate
  };
});
