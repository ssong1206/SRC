/* neis-parser.js
 * 나이스(NEIS)에서 출력한 엑셀의 셀 격자를 학생별 기록으로 정리합니다.
 * - 쪽 머리글/쪽번호 행 제거
 * - 페이지가 넘어가며 잘린 글을 앞 학생의 글에 이어 붙임
 * - 엑셀 출력 과정에서 사라진 줄바꿈(엔터)을 추정해 복원
 */
(function () {
  'use strict';
  var SR = (window.SR = window.SR || {});

  var AREA = { SETEUK: '세특', JAYUL: '자율', CLUB: '동아리', CAREER: '진로', HAENG: '행특', GIFTED: '영재' };
  SR.AREA = AREA;
  SR.AREA_ORDER = ['자율', '동아리', '진로', '세특', '행특', '영재'];
  SR.AREA_LABEL = {
    '자율': '자율·자치활동', '동아리': '동아리활동', '진로': '진로활동',
    '세특': '과목별 세부능력 및 특기사항', '행특': '행동특성 및 종합의견', '영재': '영재교육 기록사항'
  };

  function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ''); }

  /** 번호 값 읽기: "2", "2.0", "2번", " 2 ", 전각 숫자 "２" 모두 허용 */
  function parseNum(s) {
    var v = String(s == null ? '' : s).trim()
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/번$/, '').trim();
    var m = /^(\d{1,3})(?:\.0+)?$/.exec(v);
    if (!m) return null;
    var n = parseInt(m[1], 10);
    return n >= 1 && n <= 200 ? n : null;
  }

  function colName(n) { var s = ''; while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }

  /** 진단용 행 모양: 숫자는 그대로, 글자는 "글자n자"로 가려서 표시(이름 등 개인정보 노출 방지) */
  function maskRow(vals) {
    return vals.map(function (x) {
      var v = x.v.trim();
      return colName(x.col) + ':' + (/^[\d.\/\-]+$/.test(v) ? v : '글자' + v.length + '자');
    }).join(' ');
  }
  function clean(s) { return String(s == null ? '' : s).replace(/\r\n?/g, '\n'); }

  /**
   * 엑셀 출력에서 사라진 줄바꿈 복원.
   * 한글(또는 닫는 괄호·따옴표) 뒤 마침표 바로 다음에 공백 없이 글자가 이어지면
   * 원래 줄바꿈이 있던 자리로 판단합니다. (예: "이끎.학급" → "이끎.\n학급")
   * 날짜(2026.03.01.)처럼 숫자 뒤 마침표는 건드리지 않습니다.
   */
  SR.restoreNewlines = function (text) {
    return text.replace(/([가-힣)'"])\.(?=[^\s.,)'"\]\n])/g, '$1.\n');
  };

  function rowValues(row) {
    var keys = Object.keys(row.cells).map(Number).sort(function (a, b) { return a - b; });
    return keys.map(function (k) { return { col: k, v: row.cells[k] }; });
  }

  function isFooterRow(vals) {
    // 예: G='1' I='/' J='28' L='○○중학교'
    var hasSlash = vals.some(function (x) { return x.v.trim() === '/'; });
    var nums = vals.filter(function (x) { return /^\d+$/.test(x.v.trim()); }).length;
    return hasSlash && nums >= 2 && vals.length <= 5;
  }

  function detectTitle(joined) {
    if (joined.indexOf('학교생활기록부') < 0) return null;
    var j = norm(joined);
    if (j.indexOf('영재교육') >= 0) return { type: 'gifted', area: AREA.GIFTED };
    if (j.indexOf('세부능력및특기사항') >= 0) return { type: 'seteuk', area: AREA.SETEUK };
    if (j.indexOf('행동특성및종합의견') >= 0) return { type: 'haeng', area: AREA.HAENG };
    if (j.indexOf('창의적체험활동') >= 0) {
      if (j.indexOf('자율') >= 0) return { type: 'chang', area: AREA.JAYUL };
      if (j.indexOf('동아리') >= 0) return { type: 'chang', area: AREA.CLUB };
      if (j.indexOf('진로') >= 0) return { type: 'chang', area: AREA.CAREER };
      if (j.indexOf('봉사') >= 0) return { type: 'unsupported', area: null, unsupported: joined.trim() };
      return { type: 'chang', area: null }; // 영역은 각 행의 '영역' 칸으로 판단
    }
    return { type: 'unknown', area: null, unsupported: joined.trim() };
  }

  /**
   * 동아리 특기사항을 동아리(부서)별 블록으로 나눔.
   * 나이스가 자동으로 붙이는 "(동아리명)" / "(클럽명 : 학교스포츠클럽)" 머리말 기준.
   */
  var CLUB_KIND = /\s*:\s*(학교스포츠클럽|자율동아리|청소년단체|방과후학교스포츠\s?클럽)\s*$/;
  /** text[start]의 '('와 짝이 맞는 ')' 위치 (동아리명 안의 괄호 허용: "설레임(방송부)1,2") */
  function matchParen(text, start, maxLen) {
    var depth = 0;
    for (var i = start; i < text.length && i - start <= maxLen; i++) {
      var c = text[i];
      if (c === '\n') return -1;
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) return i; }
    }
    return -1;
  }
  SR.splitClubs = function (text) {
    var heads = [];
    for (var p = 0; p < text.length; p++) {
      if (text[p] !== '(') continue;
      var before = p === 0 ? '' : text[p - 1];
      // 맨 앞이거나, 앞 블록이 마침표로 끝난 직후(줄바꿈 사라진 자리)일 때만 머리말로 인정
      if (!(p === 0 || before === '.' || before === '\n')) continue;
      var close = matchParen(text, p, 60);
      if (close < 0) continue;
      var inner = text.slice(p + 1, close);
      if (/\d{4}\s*\.\s*\d/.test(inner)) continue; // 날짜 괄호는 제외
      var km = CLUB_KIND.exec(inner);
      var end = close + 1;
      if (text[end] === ' ') end++;
      heads.push({ index: p, end: end, name: (km ? inner.slice(0, km.index) : inner).trim(), kind: km ? km[1] : '' });
      p = close;
    }
    if (!heads.length) return [{ name: '(동아리명 없음)', kind: '', header: '', body: text.trim() }];
    var out = [];
    if (heads[0].index > 0) {
      out.push({ name: '(동아리명 없음)', kind: '', header: '', body: text.slice(0, heads[0].index).trim() });
    }
    for (var i = 0; i < heads.length; i++) {
      var h = heads[i];
      var bodyEnd = i + 1 < heads.length ? heads[i + 1].index : text.length;
      out.push({
        name: h.name,
        kind: h.kind,
        header: text.slice(h.index, h.end).trim(),
        body: text.slice(h.end, bodyEnd).replace(/\n+$/, '').trim()
      });
    }
    return out;
  };

  /**
   * 시트 격자 → { kind, areas:Set, classes:{}, records:[], warnings:[] }
   */
  SR.parseNeisSheets = function (sheets, fileName) {
    var result = { fileName: fileName, records: [], warnings: [], areas: {}, classes: {}, user: '',
      stats: { numbered: 0, unnumbered: 0, orphan: 0, colFallback: 0 }, layout: [] };
    var seq = 0;

    sheets.forEach(function (sheet) {
      var st = {
        type: null, area: null, grade: null, cls: null,
        col: {}, textCol: null, subject: '', semester: '', autonomous: false,
        last: null
      };

      function newRecord(base) {
        var rec = {
          id: fileName + '#' + (++seq),
          file: fileName,
          grade: base.grade || st.grade || '',
          cls: st.cls || '',
          num: base.num,
          name: base.name || '',
          area: st.area,
          subject: base.subject || '',
          semester: base.semester || '',
          field: base.field || '특기사항',
          autonomous: !!base.autonomous,
          raw: base.text || '',
          joins: 0
        };
        result.records.push(rec);
        result.areas[st.area] = true;
        return rec;
      }

      function append(rec, text) {
        if (!rec || !text) return;
        rec.raw += text; // 잘린 글은 공백 없이 그대로 이어짐 (예: "협" + "약을")
        rec.joins++;
      }

      sheet.rows.forEach(function (row) {
        var vals = rowValues(row);
        if (!vals.length) return;
        var joined = vals.map(function (x) { return x.v; }).join(' ');

        // 반 정보 "2학년 5반"
        var cm = /(\d)\s*학년\s*(\d+)\s*반/.exec(vals[0].v);
        if (cm && vals[0].v.trim().length <= 12) {
          st.grade = cm[1]; st.cls = cm[2];
          result.classes[st.grade + '-' + st.cls] = { grade: st.grade, cls: st.cls };
        }
        var um = /사용자명\s*:\s*(.+)/.exec(joined);
        if (um) result.user = um[1].trim();
        if (cm || um) return;

        // 제목 행: 한 칸이 '학교생활기록부'로 시작하는 짧은 글 (학생 글 속의 같은 단어는 제외)
        var titleCell = vals.filter(function (x) { var v = x.v.trim(); return v.indexOf('학교생활기록부') === 0 && v.length < 60; })[0];
        var title = titleCell && vals.length <= 3 ? detectTitle(titleCell.v) : null;
        if (title) {
          if (title.type === 'chang' && !title.area) {
            // 영역 표시가 없는 창체 제목(예: "학교생활기록부 창의적체험활동상황"): 영역은 각 행의 '영역' 칸으로 판단
            if (st.type !== 'chang') { st.type = 'chang'; st.area = null; st.last = null; }
            return;
          }
          if (title.type === st.type && title.area === st.area) return; // 쪽마다 반복되는 같은 제목: 앞 학생 글이 이어질 수 있으므로 유지
          st.type = title.type; st.area = title.area; st.last = null; st.subject = ''; st.semester = '';
          if (title.unsupported) {
            var msg = '아직 지원하지 않는 출력물 구간을 건너뜀: ' + title.unsupported;
            if (result.warnings.indexOf(msg) < 0) result.warnings.push(msg);
          }
          return;
        }
        if (isFooterRow(vals)) return;
        if (vals.length === 1 && /^\d{4}\.\d{1,2}\.\d{1,2}\.?$/.test(vals[0].v.trim())) return;
        if (/^<.*>$/.test(vals[0].v.trim())) return; // "< 체육·예술(음악/미술) >"

        // 머리글 행
        var normVals = vals.map(function (x) { return { col: x.col, n: norm(x.v) }; });
        var isHeader = normVals.some(function (x) { return x.n === '번호'; });
        var isSubHeader = normVals.some(function (x) { return x.n === '영역'; }) && normVals.some(function (x) { return x.n === '특기사항'; });
        if (isHeader || isSubHeader) {
          normVals.forEach(function (x) {
            if (x.n === '번호') st.col.num = x.col;
            else if (x.n === '성명') st.col.name = x.col;
            else if (x.n === '학년') st.col.grade = x.col;
            else if (x.n === '학기') st.col.sem = x.col;
            else if (x.n === '과목') st.col.subject = x.col;
            else if (x.n === '학교자율시간') st.col.auto = x.col;
            else if (x.n === '세부능력및특기사항' || x.n === '행동특성및종합의견') st.textCol = x.col;
            else if (x.n === '특기사항') st.textCol = x.col;
            else if (x.n.indexOf('영재교육') >= 0 && x.n.indexOf('기록사항') >= 0) st.textCol = x.col;
            else if (x.n === '영역') st.col.area = x.col;
            // 제목 행을 못 찾은 경우 머리글로 출력물 종류를 추정
            if (!st.type) {
              if (x.n === '세부능력및특기사항') { st.type = 'seteuk'; st.area = AREA.SETEUK; }
              else if (x.n === '행동특성및종합의견') { st.type = 'haeng'; st.area = AREA.HAENG; }
              else if (x.n.indexOf('영재교육') >= 0 && x.n.indexOf('기록사항') >= 0) { st.type = 'gifted'; st.area = AREA.GIFTED; }
              else if (x.n.indexOf('창의적체험활동') >= 0) { st.type = 'chang'; }
            }
          });
          return;
        }

        // 창체: 각 행의 '영역' 칸(자율·자치활동/동아리활동/진로활동)으로 영역을 확정
        if (st.type === 'chang' && st.col.area && row.cells[st.col.area]) {
          var av = norm(row.cells[st.col.area]);
          var areaFromCell = av.indexOf('자율') >= 0 ? AREA.JAYUL : av.indexOf('동아리') >= 0 ? AREA.CLUB : av.indexOf('진로') >= 0 ? AREA.CAREER : null;
          if (areaFromCell !== st.area) { st.area = areaFromCell; st.last = null; } // 봉사활동 등 지원하지 않는 영역은 건너뜀
        }
        if (st.textCol && result.layout.length < 4 && vals.length >= 2) result.layout.push(maskRow(vals));
        if (!st.area || !st.textCol) return;

        var get = function (c) { return c != null && row.cells[c] != null ? String(row.cells[c]).trim() : ''; };
        var num = parseNum(get(st.col.num));
        var text = clean(row.cells[st.textCol] != null ? row.cells[st.textCol] : '');
        var gradeVal = get(st.col.grade).replace(/\.0+$/, '');
        var name = get(st.col.name);

        // 머리글과 실제 값의 열이 어긋난 출력물 대비: 번호 칸이 비었으면 본문 왼쪽 칸에서 번호·이름을 찾음
        if (num === null && text) {
          var known = [st.col.grade, st.col.sem, st.col.subject, st.col.auto, st.col.area];
          var left = vals.filter(function (x) { return x.col < st.textCol && known.indexOf(x.col) < 0; });
          var numCell = left.filter(function (x) { return parseNum(x.v) !== null; })[0];
          if (numCell && numCell.col !== st.col.grade) {
            num = parseNum(numCell.v);
            result.stats.colFallback++;
            if (!name) {
              var nameCell = left.filter(function (x) { return x.col > numCell.col && parseNum(x.v) === null && x.v.trim().length <= 20; })[0];
              if (nameCell) name = nameCell.v.trim();
            }
          }
        }
        if (num !== null) result.stats.numbered++;
        else if (text) result.stats.unnumbered++;

        if (st.type === 'seteuk') {
          var subj = get(st.col.subject);
          if (subj) {
            if (subj !== st.subject) { st.semester = ''; }
            st.subject = subj;
            st.autonomous = !!get(st.col.auto);
          }
          var sem = get(st.col.sem).replace(/\.0+$/, ''); // 나이스 원본은 학기를 '1.0'처럼 저장하기도 함
          if (sem) st.semester = sem;
          if (get(st.col.auto)) st.autonomous = true;
          if (num === null) {
            // 번호가 없으면 앞쪽 페이지에서 잘린 글
            if (text && st.last) append(st.last, text);
            else if (text) result.stats.orphan++;
            return;
          }
          st.last = newRecord({
            num: num, name: name, grade: gradeVal, subject: st.subject, semester: st.semester,
            autonomous: !!get(st.col.auto), text: text
          });
          return;
        }

        if (st.type === 'haeng' || st.type === 'gifted') {
          if (num !== null && st.last && st.last.num === num && !gradeVal) { append(st.last, text); return; }
          if (num === null) { if (text && st.last) append(st.last, text); return; }
          st.last = newRecord({ num: num, name: name, grade: gradeVal, text: text });
          return;
        }

        if (st.type === 'chang') {
          if (st.area === AREA.CAREER) {
            var label = norm(row.cells[st.textCol]);
            if (num !== null && label === '희망분야') {
              // 희망분야 값은 '희망분야' 칸 오른쪽의 첫 값
              var hope = '';
              vals.forEach(function (x) { if (x.col > st.textCol && !hope) hope = x.v.trim(); });
              var hopeRec = newRecord({ num: num, name: name, grade: gradeVal, field: '희망분야', text: hope });
              st.last = newRecord({ num: num, name: name, grade: gradeVal, field: '특기사항', text: '' });
              st.last.hopeId = hopeRec.id;
              return;
            }
            if (text && st.last) {
              if (!st.last.raw) st.last.raw = text; else append(st.last, text);
            }
            return;
          }
          // 자율 · 동아리
          if (num === null) { if (text && st.last) append(st.last, text); return; }
          if (st.last && st.last.num === num && !gradeVal) { append(st.last, text); return; }
          if (st.last && st.last.num === num && st.area === AREA.CLUB) { append(st.last, text); return; }
          st.last = newRecord({ num: num, name: name, grade: gradeVal, text: text });
        }
      });
    });

    // 진단 알림 (이름 등 글자는 "글자n자"로 가려서 표시)
    var S = result.stats;
    if (S.orphan) result.warnings.push('번호가 없어 어느 학생의 글인지 알 수 없는 행 ' + S.orphan + '개를 건너뜀');
    if (S.colFallback) result.warnings.push('머리글의 번호 칸이 비어 있어 본문 왼쪽 칸에서 번호를 찾은 행 ' + S.colFallback + '개 (결과를 한 번 확인해 주세요)');
    if (!result.records.length || S.orphan) {
      var cols = sheets.length ? '' : '시트 없음';
      result.warnings.push('[진단] 읽은 행 모양: ' + (result.layout.length ? result.layout.join(' / ') : '머리글(번호·성명) 행을 찾지 못함') + cols);
    }

    // 동아리는 동아리(부서)별로 분리
    var out = [];
    result.records.forEach(function (rec) {
      rec.text = SR.restoreNewlines(rec.raw.trim());
      if (rec.area === AREA.CLUB) {
        var blocks = SR.splitClubs(rec.text);
        blocks.forEach(function (b, i) {
          var r2 = Object.assign({}, rec);
          r2.id = rec.id + '-c' + i;
          r2.subject = b.name;
          r2.clubKind = b.kind;
          r2.clubHeader = b.header;
          r2.text = b.body;
          r2.parentId = rec.id;
          out.push(r2);
        });
      } else {
        out.push(rec);
      }
    });
    result.records = out;
    return result;
  };
})();
