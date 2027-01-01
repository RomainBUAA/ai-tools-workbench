(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.InvoiceLicense = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        var c2 = str.charCodeAt(++i);
        var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  function sha256(bytes) {
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var msg = bytes.slice();
    var bitLen = msg.length * 8;
    msg.push(0x80);
    while (msg.length % 64 !== 56) msg.push(0);
    msg.push(0, 0, 0, 0, (bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
    var w = new Array(64);
    for (var off = 0; off < msg.length; off += 64) {
      for (var i = 0; i < 16; i++) {
        w[i] = ((msg[off + i * 4] << 24) | (msg[off + i * 4 + 1] << 16) | (msg[off + i * 4 + 2] << 8) | msg[off + i * 4 + 3]) | 0;
      }
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }
    var out = [];
    for (var j = 0; j < 8; j++) out.push((h[j] >>> 24) & 255, (h[j] >>> 16) & 255, (h[j] >>> 8) & 255, h[j] & 255);
    return out;
  }
  function hmacSha256(keyBytes, msgBytes) {
    var key = keyBytes.length > 64 ? sha256(keyBytes) : keyBytes.slice();
    while (key.length < 64) key.push(0);
    var ipad = [], opad = [];
    for (var i = 0; i < 64; i++) { ipad.push(key[i] ^ 0x36); opad.push(key[i] ^ 0x5c); }
    return sha256(opad.concat(sha256(ipad.concat(msgBytes))));
  }

  var SECRET = 'RM-OFFLINE-2027::invoice-excel-license::v1::9f3c7a51e2d84b06';
  var SECRET_BYTES = utf8Bytes(SECRET);
  var ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  var PREFIXES = ['RM-INV', 'RM-XLS', 'RM-BIL', 'RM-PDF', 'RM-ALL'];
  var FREE_LIMITS = { invoice: 3, excel: 50, bill: 50, pdf: 3 };
  var CHECK_BITS = 40;
  var SERIAL_BITS = 20;

  function normPrefix(prefix) {
    var p = String(prefix || '').toUpperCase();
    if (p === 'INV' || p === 'INVOICE') p = 'RM-INV';
    if (p === 'XLS' || p === 'EXCEL') p = 'RM-XLS';
    if (p === 'BIL' || p === 'BILL' || p === 'BILLS') p = 'RM-BIL';
    if (p === 'PDF' || p === 'PDFTOOLBOX') p = 'RM-PDF';
    if (p === 'ALL') p = 'RM-ALL';
    return PREFIXES.indexOf(p) >= 0 ? p : null;
  }
  function normProduct(product) {
    var p = String(product || '').toLowerCase();
    if (p === 'invoice' || p === 'inv' || p === 'invoice-excel') return 'invoice';
    if (p === 'excel' || p === 'xls' || p === 'excel-cleaner') return 'excel';
    if (p === 'bill' || p === 'bil' || p === 'bills' || p === 'bill-reconcile') return 'bill';
    if (p === 'pdf' || p === 'pdf-toolbox' || p === 'pdftoolbox') return 'pdf';
    return null;
  }
  function encodeBase32(value) {
    var out = '';
    for (var i = 11; i >= 0; i--) out += ALPHABET[Number((value >> BigInt(i * 5)) & 31n)];
    return out;
  }
  function decodeBase32(str) {
    var v = 0n;
    for (var i = 0; i < str.length; i++) {
      var idx = ALPHABET.indexOf(str[i]);
      if (idx < 0) return null;
      v = (v << 5n) | BigInt(idx);
    }
    return v;
  }
  function macFor(prefix, serial) {
    var msg = prefix + ':' + serial.toString(16).padStart(5, '0');
    var mac = hmacSha256(SECRET_BYTES, utf8Bytes(msg)).slice(0, CHECK_BITS / 8);
    var m = 0n;
    for (var i = 0; i < mac.length; i++) m = (m << 8n) | BigInt(mac[i]);
    return m;
  }
  function generateLicense(prefix, serial) {
    var p = normPrefix(prefix);
    if (!p) throw new Error('unsupported prefix');
    if (serial === undefined || serial === null) serial = Math.floor(Math.random() * (1 << SERIAL_BITS));
    serial = Number(serial) >>> 0;
    if (serial >= (1 << SERIAL_BITS)) serial = serial % (1 << SERIAL_BITS);
    var value = (BigInt(serial) << BigInt(CHECK_BITS)) | macFor(p, serial);
    var body = encodeBase32(value);
    return p + '-' + body.slice(0, 4) + '-' + body.slice(4, 8) + '-' + body.slice(8, 12);
  }
  function parseLicense(code) {
    if (typeof code !== 'string') return null;
    var s = code.trim().toUpperCase().replace(/\s+/g, '');
    var compact = s.replace(/-/g, '');
    var m = /^RM(INV|XLS|BIL|PDF|ALL)([A-Z2-7]{12})$/.exec(compact);
    if (!m) return null;
    var prefix = 'RM-' + m[1];
    var value = decodeBase32(m[2]);
    if (value === null) return null;
    var serial = value >> BigInt(CHECK_BITS);
    var mac = value & ((1n << BigInt(CHECK_BITS)) - 1n);
    return { prefix: prefix, serial: Number(serial), mac: mac };
  }
  function validateLicense(code, product) {
    var parsed = parseLicense(code);
    if (!parsed) return { valid: false, prefix: null, product: null, reason: 'format' };
    var expected = macFor(parsed.prefix, parsed.serial);
    if (expected !== parsed.mac) return { valid: false, prefix: parsed.prefix, product: null, reason: 'checksum' };
    var prod = product === undefined || product === null ? null : normProduct(product);
    if (product !== undefined && product !== null) {
      if (!prod) return { valid: false, prefix: parsed.prefix, product: null, reason: 'product' };
      var ok = parsed.prefix === 'RM-ALL' ||
        (prod === 'invoice' && parsed.prefix === 'RM-INV') ||
        (prod === 'excel' && parsed.prefix === 'RM-XLS') ||
        (prod === 'bill' && parsed.prefix === 'RM-BIL') ||
        (prod === 'pdf' && parsed.prefix === 'RM-PDF');
      if (!ok) return { valid: false, prefix: parsed.prefix, product: prod, reason: 'wrong_product' };
    }
    var granted = parsed.prefix === 'RM-ALL' ? 'all' :
      parsed.prefix === 'RM-INV' ? 'invoice' :
      parsed.prefix === 'RM-XLS' ? 'excel' :
      parsed.prefix === 'RM-BIL' ? 'bill' : 'pdf';
    return { valid: true, prefix: parsed.prefix, product: prod, grant: granted, reason: 'ok' };
  }
  function isUnlocked(code, product) {
    return validateLicense(code, product).valid;
  }
  function getExportAllowance(product, totalCount, code) {
    var prod = normProduct(product);
    if (!prod) throw new Error('unsupported product');
    var total = Math.max(0, Number(totalCount) || 0);
    var unlocked = isUnlocked(code, prod);
    var freeLimit = FREE_LIMITS[prod];
    var exportCount = unlocked ? total : Math.min(total, freeLimit);
    var requiresUnlock = !unlocked && total > freeLimit;
    var message = '';
    if (requiresUnlock) {
      if (prod === 'invoice') message = '已处理全部 ' + total + ' 份，免费版单次导出前 3 份，输入激活码立即解锁无限批量导出';
      else if (prod === 'excel') message = '已处理全部 ' + total + ' 行，免费版导出前 50 行，输入激活码解锁完整 .xlsx 导出';
      else if (prod === 'bill') message = '已处理全部 ' + total + ' 行，免费版导出前 50 行，输入 RM-BIL 或 RM-ALL 激活码解锁完整 .xlsx 导出';
      else message = '已处理全部 ' + total + ' 项，免费版导出前 3 项，输入 RM-PDF 或 RM-ALL 激活码解锁完整导出';
    }
    return { product: prod, unlocked: unlocked, total: total, freeLimit: freeLimit, exportCount: exportCount, requiresUnlock: requiresUnlock, message: message };
  }
  return {
    VERSION: '1.1.0',
    CHECK_BITS: CHECK_BITS,
    SERIAL_BITS: SERIAL_BITS,
    FREE_LIMITS: FREE_LIMITS,
    PREFIXES: PREFIXES,
    generateLicense: generateLicense,
    parseLicense: parseLicense,
    validateLicense: validateLicense,
    isUnlocked: isUnlocked,
    getExportAllowance: getExportAllowance
  };
});
