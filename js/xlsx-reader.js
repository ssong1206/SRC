/* xlsx-reader.js
 * 외부 라이브러리 없이 브라우저 내장 기능(DecompressionStream, DOMParser)만으로
 * .xlsx 파일을 읽어 셀 격자로 변환합니다. 네트워크를 전혀 사용하지 않습니다.
 */
(function () {
  'use strict';
  var SR = (window.SR = window.SR || {});

  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('이 브라우저는 압축 해제 기능을 지원하지 않습니다. 최신 크롬을 사용해 주세요.');
    }
    var ds = new DecompressionStream('deflate-raw');
    var stream = new Blob([bytes]).stream().pipeThrough(ds);
    var buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  /** zip 파일에서 {이름: Uint8Array 압축데이터 정보} 목록을 읽음 */
  function readZipDirectory(b) {
    var eocd = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (u32(b, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('엑셀(.xlsx) 파일 형식이 아닙니다. (.xls 파일이면 엑셀에서 .xlsx로 다시 저장해 주세요)');
    var count = u16(b, eocd + 10);
    var cdOffset = u32(b, eocd + 16);
    var entries = {};
    var p = cdOffset;
    var dec = new TextDecoder('utf-8');
    for (var n = 0; n < count; n++) {
      if (u32(b, p) !== 0x02014b50) break;
      var method = u16(b, p + 10);
      var csize = u32(b, p + 20);
      var nameLen = u16(b, p + 28);
      var extraLen = u16(b, p + 30);
      var commentLen = u16(b, p + 32);
      var localOff = u32(b, p + 42);
      var name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
      entries[name] = { method: method, csize: csize, localOff: localOff };
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  async function readEntry(b, entry) {
    var lo = entry.localOff;
    if (u32(b, lo) !== 0x04034b50) throw new Error('압축 데이터가 손상되었습니다.');
    var nameLen = u16(b, lo + 26);
    var extraLen = u16(b, lo + 28);
    var start = lo + 30 + nameLen + extraLen;
    var data = b.subarray(start, start + entry.csize);
    if (entry.method === 0) return data;
    if (entry.method === 8) return inflateRaw(data);
    throw new Error('지원하지 않는 압축 방식입니다.');
  }

  function unescapeXlsx(s) {
    return s.replace(/_x([0-9A-Fa-f]{4})_/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); });
  }

  function textOf(node) {
    // <si> 또는 <is> 내부의 <t> 텍스트를 모으되, 후리가나(rPh)는 제외
    var out = '';
    var walk = function (el) {
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        var ln = c.localName;
        if (ln === 'rPh' || ln === 'phoneticPr') continue;
        if (ln === 't') out += c.textContent;
        else walk(c);
      }
    };
    walk(node);
    return unescapeXlsx(out);
  }

  function colToNum(col) {
    var n = 0;
    for (var i = 0; i < col.length; i++) n = n * 26 + (col.charCodeAt(i) - 64);
    return n;
  }

  /**
   * File 객체 → [{name: 시트명, rows: [{r: 행번호, cells: {열번호: 문자열}}]}]
   */
  SR.readXlsx = async function (file) {
    var b = new Uint8Array(await file.arrayBuffer());
    var entries = readZipDirectory(b);
    var dec = new TextDecoder('utf-8');
    var parser = new DOMParser();
    async function xml(name) {
      var e = entries[name];
      if (!e) return null;
      var bytes = await readEntry(b, e);
      return parser.parseFromString(dec.decode(bytes), 'application/xml');
    }

    var shared = [];
    var ssDoc = await xml('xl/sharedStrings.xml');
    if (ssDoc) {
      var sis = ssDoc.getElementsByTagNameNS('*', 'si');
      for (var i = 0; i < sis.length; i++) shared.push(textOf(sis[i]));
    }

    var wb = await xml('xl/workbook.xml');
    var rels = await xml('xl/_rels/workbook.xml.rels');
    if (!wb || !rels) throw new Error('엑셀 통합문서 정보를 찾을 수 없습니다.');
    var relMap = {};
    var relEls = rels.getElementsByTagNameNS('*', 'Relationship');
    for (var r = 0; r < relEls.length; r++) relMap[relEls[r].getAttribute('Id')] = relEls[r].getAttribute('Target');

    var sheets = [];
    var sheetEls = wb.getElementsByTagNameNS('*', 'sheet');
    for (var s = 0; s < sheetEls.length; s++) {
      var el = sheetEls[s];
      var rid = el.getAttribute('r:id') || el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      var target = relMap[rid] || '';
      target = target.replace(/^\/+/, '');
      if (target.indexOf('xl/') !== 0) target = 'xl/' + target;
      var doc = await xml(target);
      if (!doc) continue;
      var rows = [];
      var rowEls = doc.getElementsByTagNameNS('*', 'row');
      for (var k = 0; k < rowEls.length; k++) {
        var rowEl = rowEls[k];
        var cells = {};
        var has = false;
        var cs = rowEl.getElementsByTagNameNS('*', 'c');
        for (var j = 0; j < cs.length; j++) {
          var c = cs[j];
          var ref = c.getAttribute('r') || '';
          var m = /^([A-Z]+)(\d+)$/.exec(ref);
          if (!m) continue;
          var t = c.getAttribute('t');
          var val = '';
          if (t === 'inlineStr') {
            var is = c.getElementsByTagNameNS('*', 'is')[0];
            val = is ? textOf(is) : '';
          } else {
            var v = c.getElementsByTagNameNS('*', 'v')[0];
            if (v) {
              val = v.textContent;
              if (t === 's') val = shared[parseInt(val, 10)] || '';
              else if (t === 'str') val = unescapeXlsx(val);
            }
          }
          if (val !== '' && val != null) { cells[colToNum(m[1])] = String(val); has = true; }
        }
        if (has) rows.push({ r: parseInt(rowEl.getAttribute('r'), 10), cells: cells });
      }
      sheets.push({ name: el.getAttribute('name'), rows: rows });
    }
    return sheets;
  };
})();
