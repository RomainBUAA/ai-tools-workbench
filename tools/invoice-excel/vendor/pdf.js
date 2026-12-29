(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./unzip.js'));
  else root.RMPdf = factory(root.RMUnzip);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (RMUnzip) {
  function latin1(bytes) {
    var out = '', step = 8192;
    for (var i = 0; i < bytes.length; i += step) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return out;
  }
  function bytesFromLatin1(str) {
    var out = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 255;
    return out;
  }
  function hexToBytes(hex) {
    hex = hex.replace(/[^0-9a-fA-F]/g, '');
    if (hex.length % 2) hex += '0';
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }
  function utf16beToString(bytes) {
    var s = '';
    for (var i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return s;
  }
  function parseToUnicode(text, map) {
    var reChar = /beginbfchar([\s\S]*?)endbfchar/g, m;
    while ((m = reChar.exec(text))) {
      var pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g, p;
      while ((p = pairRe.exec(m[1]))) {
        map[p[1].toUpperCase()] = utf16beToString(hexToBytes(p[2]));
      }
    }
    var reRange = /beginbfrange([\s\S]*?)endbfrange/g;
    while ((m = reRange.exec(text))) {
      var lineRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g, r;
      while ((r = lineRe.exec(m[1]))) {
        var start = parseInt(r[1], 16), end = parseInt(r[2], 16), width = r[1].length;
        if (end - start > 4096) continue;
        if (r[3]) {
          var baseBytes = hexToBytes(r[3]);
          var baseVal = baseBytes.length >= 2 ? ((baseBytes[0] << 8) | baseBytes[1]) : baseBytes[0];
          for (var code = start; code <= end; code++) {
            var key = code.toString(16).toUpperCase().padStart(width, '0');
            var val = String.fromCharCode(baseVal + (code - start));
            map[key] = val;
          }
        } else if (r[4]) {
          var seqRe = /<([0-9a-fA-F]+)>/g, s;
          var idx = start;
          while ((s = seqRe.exec(r[4])) && idx <= end) {
            map[idx.toString(16).toUpperCase().padStart(width, '0')] = utf16beToString(hexToBytes(s[1]));
            idx++;
          }
        }
      }
    }
  }
  function decodeHexText(hex, cmap) {
    var clean = hex.replace(/[^0-9a-fA-F]/g, '');
    if (!clean) return '';
    var keys = Object.keys(cmap);
    var width = keys.length ? keys[0].length : 0;
    if (width && clean.length % width === 0) {
      var out = '', ok = true;
      for (var i = 0; i < clean.length; i += width) {
        var k = clean.substr(i, width).toUpperCase();
        if (!(k in cmap)) { ok = false; break; }
        out += cmap[k];
      }
      if (ok) return out;
    }
    var bytes = hexToBytes(clean);
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return utf16beToString(bytes.subarray(2));
    for (var w = 4; w >= 2; w -= 2) {
      if (!keys.length || !keys.some(function (x) { return x.length === w; })) continue;
      var res = '', all = true;
      for (var j = 0; j + w <= bytes.length; j += w) {
        var part = '';
        for (var q = 0; q < w; q++) part += bytes[j + q].toString(16).toUpperCase().padStart(2, '0');
        if (!(part in cmap)) { all = false; break; }
        res += cmap[part];
      }
      if (all && res) return res;
    }
    return utf16beToString(bytes);
  }
  function decodeLiteral(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c !== '\\') { out += c; continue; }
      var n = s[++i];
      if (n === undefined) break;
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n === 'b') out += '\b';
      else if (n === 'f') out += '\f';
      else if (n === '(' || n === ')' || n === '\\') out += n;
      else if (n === '\r') { if (s[i + 1] === '\n') i++; }
      else if (n === '\n') {}
      else if (n >= '0' && n <= '7') {
        var oct = n;
        if (s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i];
        if (s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i];
        out += String.fromCharCode(parseInt(oct, 8) & 255);
      } else out += n;
    }
    return out;
  }
  function decodeLiteralBytes(s) {
    var tmp = '';
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c !== '\\') { tmp += c; continue; }
      var n = s[++i];
      if (n === undefined) break;
      if (n === 'n') tmp += '\n';
      else if (n === 'r') tmp += '\r';
      else if (n === 't') tmp += '\t';
      else if (n === 'b') tmp += '\b';
      else if (n === 'f') tmp += '\f';
      else if (n === '(' || n === ')' || n === '\\') tmp += n;
      else if (n === '\r') { if (s[i + 1] === '\n') i++; }
      else if (n === '\n') {}
      else if (n >= '0' && n <= '7') {
        var oct = n;
        if (s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i];
        if (s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i];
        tmp += String.fromCharCode(parseInt(oct, 8) & 255);
      } else tmp += n;
    }
    var raw = bytesFromLatin1(tmp);
    if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) return utf16beToString(raw.subarray(2));
    return tmp;
  }
  function extractTextFromContent(content, cmap) {
    var lines = [];
    var tokenRe = /\((?:\\[\s\S]|[^\\)])*\)\s*(?:Tj|'|")|<([0-9a-fA-F\s]+)>\s*Tj|\[([\s\S]*?)\]\s*TJ/g;
    var m;
    while ((m = tokenRe.exec(content))) {
      if (m[1] !== undefined) {
        var htxt = decodeHexText(m[1], cmap);
        if (htxt) lines.push(htxt);
      } else if (m[2] !== undefined) {
        var arr = m[2], part = '', pieceRe = /\((?:\\[\s\S]|[^\\)])*\)|<([0-9a-fA-F\s]+)>/g, p;
        while ((p = pieceRe.exec(arr))) {
          if (p[1] !== undefined) part += decodeHexText(p[1], cmap);
          else part += decodeLiteralBytes(p[0].slice(1, -1));
        }
        if (part) lines.push(part);
      } else {
        var lit = m[0];
        var end = lit.lastIndexOf(')');
        lines.push(decodeLiteralBytes(lit.slice(1, end)));
      }
    }
    if (!lines.length) {
      var litRe = /\(((?:\\[\s\S]|[^\\)])*)\)/g;
      while ((m = litRe.exec(content))) lines.push(decodeLiteralBytes(m[1]));
    }
    return lines.join('\n');
  }
  async function extractPdfText(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    var raw = latin1(bytes);
    if (raw.indexOf('%PDF') < 0) throw new Error('不是有效的 PDF 文件');
    var streams = [];
    var streamRe = /stream\r?\n/g, sm;
    while ((sm = streamRe.exec(raw))) {
      var start = sm.index + sm[0].length;
      var end = raw.indexOf('endstream', start);
      if (end < 0) break;
      var dictStart = Math.max(0, sm.index - 600);
      var dict = raw.slice(dictStart, sm.index);
      var dataEnd = end;
      if (raw[dataEnd - 1] === '\n') dataEnd--;
      if (raw[dataEnd - 1] === '\r') dataEnd--;
      var data = bytes.subarray(start, dataEnd);
      var text = null;
      if (/\/FlateDecode/.test(dict)) {
        try {
          var inflated = await RMUnzip.inflateRaw(data);
          text = latin1(inflated);
        } catch (e) { text = null; }
      } else if (/\/Filter/.test(dict) && !/\/ASCIIHexDecode/.test(dict)) {
        text = null;
      } else {
        text = latin1(data);
      }
      if (text !== null) streams.push(text);
    }
    var cmap = {};
    for (var i = 0; i < streams.length; i++) {
      if (streams[i].indexOf('beginbfchar') >= 0 || streams[i].indexOf('beginbfrange') >= 0) parseToUnicode(streams[i], cmap);
    }
    var parts = [];
    for (var j = 0; j < streams.length; j++) {
      if (streams[j].indexOf('BT') >= 0 || streams[j].indexOf('Tj') >= 0 || streams[j].indexOf('TJ') >= 0) {
        var t = extractTextFromContent(streams[j], cmap);
        if (t.trim()) parts.push(t);
      }
    }
    if (!parts.length) {
      var fallbackRe = /\(((?:\\[\s\S]|[^\\)])*)\)\s*Tj/g, fm;
      while ((fm = fallbackRe.exec(raw))) parts.push(decodeLiteralBytes(fm[1]));
    }
    return parts.join('\n');
  }
  return { extractPdfText: extractPdfText };
});
