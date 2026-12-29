(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RMUnzip = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  var nativeDecoder = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;

  function decodeUtf8Pure(input) {
    var b = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
    var out = [];
    var i = 0, len = b.length;
    // Match TextDecoder('utf-8') default behavior: strip leading UTF-8 BOM if present
    if (len >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) i = 3;
    while (i < len) {
      var c = b[i++];
      if (c < 0x80) {
        out.push(String.fromCharCode(c));
      } else if ((c & 0xe0) === 0xc0 && i < len) {
        var c2 = b[i++];
        if ((c2 & 0xc0) === 0x80) {
          var cp2 = ((c & 0x1f) << 6) | (c2 & 0x3f);
          out.push(cp2 >= 0x80 ? String.fromCharCode(cp2) : '\ufffd');
        } else {
          i--;
          out.push('\ufffd');
        }
      } else if ((c & 0xf0) === 0xe0 && i + 1 < len) {
        var c3a = b[i++], c3b = b[i++];
        if ((c3a & 0xc0) === 0x80 && (c3b & 0xc0) === 0x80) {
          var cp3 = ((c & 0x0f) << 12) | ((c3a & 0x3f) << 6) | (c3b & 0x3f);
          out.push(cp3 >= 0x800 && (cp3 < 0xd800 || cp3 > 0xdfff) ? String.fromCharCode(cp3) : '\ufffd');
        } else {
          i -= 2;
          out.push('\ufffd');
        }
      } else if ((c & 0xf8) === 0xf0 && i + 2 < len) {
        var c4a = b[i++], c4b = b[i++], c4c = b[i++];
        if ((c4a & 0xc0) === 0x80 && (c4b & 0xc0) === 0x80 && (c4c & 0xc0) === 0x80) {
          var cp4 = ((c & 0x07) << 18) | ((c4a & 0x3f) << 12) | ((c4b & 0x3f) << 6) | (c4c & 0x3f);
          if (cp4 >= 0x10000 && cp4 <= 0x10ffff) {
            cp4 -= 0x10000;
            out.push(String.fromCharCode(0xd800 | (cp4 >> 10), 0xdc00 | (cp4 & 0x3ff)));
          } else {
            out.push('\ufffd');
          }
        } else {
          i -= 3;
          out.push('\ufffd');
        }
      } else {
        out.push('\ufffd');
      }
    }
    return out.join('');
  }

  function decodeUtf8(bytes) {
    var b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    if (typeof TextDecoder === 'function') {
      try {
        return (nativeDecoder || new TextDecoder('utf-8')).decode(b);
      } catch (_) { /* fallback to pure JS */ }
    }
    return decodeUtf8Pure(b);
  }

  // Pure JS RFC 1951 inflate-raw fallback for runtimes without DecompressionStream (e.g. WeChat MiniProgram)
  var CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  var LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var MAX_INFLATE_BYTES = 100 * 1024 * 1024;

  function buildHuffman(lengths, numSyms) {
    var count = new Int32Array(16);
    var maxLen = 0;
    for (var i = 0; i < numSyms; i++) {
      var l = lengths[i];
      if (l > 0) {
        count[l]++;
        if (l > maxLen) maxLen = l;
      }
    }
    var firstCode = new Int32Array(16);
    var firstSym = new Int32Array(16);
    var code = 0, sym = 0;
    for (var bits = 1; bits <= 15; bits++) {
      code = (code + count[bits - 1]) << 1;
      firstCode[bits] = code;
      firstSym[bits] = sym;
      sym += count[bits];
    }
    var symbols = new Uint16Array(sym);
    var offsets = firstSym.slice();
    for (var s = 0; s < numSyms; s++) {
      var bl = lengths[s];
      if (bl > 0) symbols[offsets[bl]++] = s;
    }
    return { count: count, firstCode: firstCode, firstSym: firstSym, symbols: symbols, maxLen: maxLen };
  }

  var FIXED_LIT = (function () {
    var l = new Uint8Array(288);
    for (var i = 0; i <= 143; i++) l[i] = 8;
    for (var j = 144; j <= 255; j++) l[j] = 9;
    for (var k = 256; k <= 279; k++) l[k] = 7;
    for (var m = 280; m <= 287; m++) l[m] = 8;
    return buildHuffman(l, 288);
  })();
  var FIXED_DIST = (function () {
    var d = new Uint8Array(32);
    for (var i = 0; i < 32; i++) d[i] = 5;
    return buildHuffman(d, 32);
  })();

  function inflateRawPure(input) {
    var src = input instanceof Uint8Array ? input : new Uint8Array(input);
    var srcLen = src.length;
    var pos = 0, bitBuf = 0, bitCnt = 0;

    function readBits(n) {
      while (bitCnt < n) {
        if (pos >= srcLen) throw new Error('deflate 数据截断');
        bitBuf |= src[pos++] << bitCnt;
        bitCnt += 8;
      }
      var val = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n;
      bitCnt -= n;
      return val;
    }

    function decodeSym(table) {
      var code = 0;
      for (var len = 1; len <= table.maxLen; len++) {
        if (bitCnt === 0) {
          if (pos >= srcLen) throw new Error('deflate 哈夫曼数据截断');
          bitBuf = src[pos++];
          bitCnt = 8;
        }
        code = (code << 1) | (bitBuf & 1);
        bitBuf >>>= 1;
        bitCnt--;
        var idx = code - table.firstCode[len];
        if (idx >= 0 && idx < table.count[len]) {
          return table.symbols[table.firstSym[len] + idx];
        }
      }
      throw new Error('deflate 哈夫曼码无效');
    }

    var out = new Uint8Array(Math.max(1024, srcLen * 2));
    var outPos = 0;

    function ensure(extra) {
      var need = outPos + extra;
      if (need > MAX_INFLATE_BYTES) throw new Error('解压结果超出安全上限');
      if (need <= out.length) return;
      var cap = out.length;
      while (cap < need) cap = Math.min(MAX_INFLATE_BYTES, cap * 2);
      var next = new Uint8Array(cap);
      next.set(out.subarray(0, outPos));
      out = next;
    }

    var bfinal = 0;
    while (!bfinal) {
      bfinal = readBits(1);
      var btype = readBits(2);
      if (btype === 0) {
        bitBuf = 0;
        bitCnt = 0;
        if (pos + 4 > srcLen) throw new Error('deflate 非压缩块头截断');
        var blen = src[pos] | (src[pos + 1] << 8);
        var nlen = src[pos + 2] | (src[pos + 3] << 8);
        pos += 4;
        if ((blen ^ 0xffff) !== nlen) throw new Error('deflate 非压缩块校验失败');
        if (pos + blen > srcLen) throw new Error('deflate 非压缩块内容截断');
        ensure(blen);
        out.set(src.subarray(pos, pos + blen), outPos);
        pos += blen;
        outPos += blen;
      } else if (btype === 1 || btype === 2) {
        var litTable = FIXED_LIT, distTable = FIXED_DIST;
        if (btype === 2) {
          var hlit = readBits(5) + 257;
          var hdist = readBits(5) + 1;
          var hclen = readBits(4) + 4;
          var clLens = new Uint8Array(19);
          for (var c = 0; c < hclen; c++) clLens[CL_ORDER[c]] = readBits(3);
          var clTable = buildHuffman(clLens, 19);
          var totalCodes = hlit + hdist;
          var allLens = new Uint8Array(totalCodes);
          var idx = 0;
          while (idx < totalCodes) {
            var sym = decodeSym(clTable);
            if (sym < 16) {
              allLens[idx++] = sym;
            } else if (sym === 16) {
              if (idx === 0) throw new Error('deflate 动态表重复码无效');
              var rep16 = readBits(2) + 3;
              var prev = allLens[idx - 1];
              while (rep16-- > 0 && idx < totalCodes) allLens[idx++] = prev;
            } else if (sym === 17) {
              var rep17 = readBits(3) + 3;
              while (rep17-- > 0 && idx < totalCodes) allLens[idx++] = 0;
            } else if (sym === 18) {
              var rep18 = readBits(7) + 11;
              while (rep18-- > 0 && idx < totalCodes) allLens[idx++] = 0;
            } else {
              throw new Error('deflate 动态码长符号无效');
            }
          }
          litTable = buildHuffman(allLens.subarray(0, hlit), hlit);
          distTable = buildHuffman(allLens.subarray(hlit, totalCodes), hdist);
        }
        while (true) {
          var s = decodeSym(litTable);
          if (s < 256) {
            ensure(1);
            out[outPos++] = s;
          } else if (s === 256) {
            break;
          } else {
            var li = s - 257;
            if (li >= LEN_BASE.length) throw new Error('deflate 长度符号无效');
            var copyLen = LEN_BASE[li] + (LEN_EXTRA[li] ? readBits(LEN_EXTRA[li]) : 0);
            var di = decodeSym(distTable);
            if (di >= DIST_BASE.length) throw new Error('deflate 距离符号无效');
            var dist = DIST_BASE[di] + (DIST_EXTRA[di] ? readBits(DIST_EXTRA[di]) : 0);
            if (dist > outPos) throw new Error('deflate 回溯距离越界');
            ensure(copyLen);
            for (var k = 0; k < copyLen; k++) {
              out[outPos] = out[outPos - dist];
              outPos++;
            }
          }
        }
      } else {
        throw new Error('deflate 块类型无效: ' + btype);
      }
    }
    return out.subarray(0, outPos);
  }

  async function inflateRaw(data) {
    var bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (typeof DecompressionStream === 'function') {
      try {
        var ds = new DecompressionStream('deflate-raw');
        var writer = ds.writable.getWriter();
        writer.write(bytes);
        writer.close();
        var reader = ds.readable.getReader();
        var chunks = [], total = 0;
        while (true) {
          var r = await reader.read();
          if (r.done) break;
          chunks.push(r.value);
          total += r.value.length;
        }
        var out = new Uint8Array(total), pos = 0;
        for (var i = 0; i < chunks.length; i++) { out.set(chunks[i], pos); pos += chunks[i].length; }
        return out;
      } catch (_) { /* fallback to pure JS */ }
    }
    return inflateRawPure(bytes);
  }

  async function unzipEntries(input) {
    var b = input instanceof Uint8Array ? input : new Uint8Array(input);
    var eocd = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (u32(b, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 ZIP 容器');
    var count = u16(b, eocd + 10);
    var cdOff = u32(b, eocd + 16);
    var entries = [];
    var p = cdOff;
    for (var n = 0; n < count; n++) {
      if (u32(b, p) !== 0x02014b50) throw new Error('ZIP 目录损坏');
      var method = u16(b, p + 10);
      var compSize = u32(b, p + 20);
      var nameLen = u16(b, p + 28);
      var extraLen = u16(b, p + 30);
      var commentLen = u16(b, p + 32);
      var localOff = u32(b, p + 42);
      var name = decodeUtf8(b.subarray(p + 46, p + 46 + nameLen));
      if (u32(b, localOff) !== 0x04034b50) throw new Error('ZIP 本地头损坏');
      var lNameLen = u16(b, localOff + 26);
      var lExtraLen = u16(b, localOff + 28);
      var dataStart = localOff + 30 + lNameLen + lExtraLen;
      var comp = b.subarray(dataStart, dataStart + compSize);
      var data;
      if (method === 0) data = comp.slice();
      else if (method === 8) data = await inflateRaw(comp);
      else throw new Error('不支持的 ZIP 压缩方式: ' + method);
      entries.push({ path: name, data: data });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  return { unzipEntries: unzipEntries, inflateRaw: inflateRaw, inflateRawPure: inflateRawPure, decodeUtf8: decodeUtf8 };
});
