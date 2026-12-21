/* checker.js
 * 기재요령(교육청 + 학교) 규칙으로 각 기록을 점검합니다.
 * 결과: issue = { rule, level('error'|'warn'|'info'), msg, start, end, fix:{start,end,text} }
 */
(function () {
  'use strict';
  var SR = (window.SR = window.SR || {});

  var LEVEL_RANK = { error: 3, warn: 2, info: 1, none: 0 };
  SR.LEVEL_RANK = LEVEL_RANK;
  SR.LEVEL_LABEL = { error: '오류', warn: '확인 필요', info: '참고' };

  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function pad2(n) { n = String(parseInt(n, 10)); return n.length < 2 ? '0' + n : n; }
  function isHangulSyl(c) { return c >= '가' && c <= '힣'; }
  function jong(c) { return (c.charCodeAt(0) - 0xAC00) % 28; }
  /** 명사형 어미(-음/-ㅁ)로 끝나는 음절인지: 받침 ㅁ(16) 또는 ㄻ(10) */
  function isNominalEnding(c) { return isHangulSyl(c) && (jong(c) === 16 || jong(c) === 10); }
  SR.isNominalEnding = isNominalEnding;

  SR.byteLen = function (s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) { n += 3; i++; continue; }
      n += c < 0x80 ? 1 : 3;
    }
    return n;
  };

  /* ---------------- 설정 컴파일 ---------------- */
  function parseWordList(text) {
    var out = [];
    String(text || '').split(/\n/).forEach(function (line) {
      var l = line.trim();
      if (!l || l[0] === '#' || /^\[.*\]/.test(l)) return;
      var parts = l.split('|');
      var word = parts[0].trim();
      if (!word) return;
      var exceptions = parts[1] ? parts[1].split(',').map(function (s) { return s.trim(); }).filter(Boolean) : [];
      var src;
      // 한글이 섞인 낱말에서는 영문 OO도 이름 자리로 인정 (예: OO중학교)
      if (/[가-힣]/.test(word)) word = word.replace(/OO/g, '○○');
      if (/○○|ㅇㅇ/.test(word)) {
        // ○○ = 이름 자리(한 글자 이상). 낱말 처음부터 시작하고, 낱말 끝이나 조사 앞에서 끝나야 함
        // 예) ○○중 → "한빛중", "한빛중에서"는 찾고 "한빛중학교"의 앞부분이나 "수업 중"은 찾지 않음
        src = '(?<![가-힣A-Za-z0-9])' + esc(word).replace(/○○|ㅇㅇ/g, '[가-힣A-Za-z0-9]+') +
          '(?=$|[^가-힣]|(?:에서|에게|부터|까지|으로|의|에|을|를|로|과|와|이|가|은|는|도|만)(?![가-힣]))';
      } else {
        src = esc(word);
        if (/^[A-Za-z0-9 \-]+$/.test(word)) src = '(?<![A-Za-z])' + src + '(?![A-Za-z])';
      }
      out.push({ word: word, re: new RegExp(src, 'g'), exceptions: exceptions });
    });
    return out;
  }

  function parseDate(s) {
    var m = /(\d{4})\s*[.\/\-년]\s*(\d{1,2})\s*[.\/\-월]\s*(\d{1,2})/.exec(s);
    return m ? m[1] + '.' + pad2(m[2]) + '.' + pad2(m[3]) + '.' : null;
  }

  SR.compileSettings = function (S) {
    var C = { S: S, rules: S.rules || {} };
    C.forbidden = parseWordList(S.forbidden);
    C.caution = parseWordList(S.caution);
    C.allowedEng = {};
    C.allowedEngUpper = {};
    String(S.allowedEnglish || '').split(/[,\n]/).forEach(function (w) {
      w = w.trim(); if (!w) return;
      C.allowedEng[w] = true;
      if (w === w.toUpperCase()) C.allowedEngUpper[w] = true;
    });
    C.punct = {};
    String(S.allowedPunct || '').replace(/\s+/g, '').split('').forEach(function (c) { C.punct[c] = true; });
    C.titles = String(S.officerTitles || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).map(function (t) {
      return { title: t, src: esc(t).replace(/(○|ㅇ|O){2}/g, '[가-힣]+'), club: /동아리/.test(t) };
    });
    C.terms = {};
    String(S.officerTerms || '').split('\n').forEach(function (line) {
      var m = /^\s*(\d)\s*\|\s*(.+?)\s*-\s*(.+?)\s*$/.exec(line);
      if (!m) return;
      var a = parseDate(m[2]), b = parseDate(m[3]);
      if (!a || !b) return;
      (C.terms[m[1]] = C.terms[m[1]] || []).push([a, b]);
    });
    C.noActivity = String(S.noActivityPhrases || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    C.hopePhrases = String(S.hopePhrases || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    return C;
  };

  /* ---------------- 문장 나누기 ---------------- */
  /** 문장 목록: {start, end(종결부호 위치 또는 줄 끝), term('.', '?', '!', null)} */
  function scanSentences(t) {
    var res = [], segStart = 0, depth = 0, dq = false, sq = false;
    function push(end, term) {
      var seg = t.slice(segStart, end);
      if (seg.trim()) res.push({ start: segStart, end: end, term: term });
    }
    for (var i = 0; i < t.length; i++) {
      var ch = t[i];
      if (ch === '\n') { push(i, null); segStart = i + 1; depth = 0; dq = sq = false; continue; }
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === '"' || ch === '“' || ch === '”') dq = !dq;
      else if (ch === "'" || ch === '‘' || ch === '’') sq = !sq;
      else if ((ch === '.' || ch === '?' || ch === '!') && depth === 0 && !dq && !sq) {
        if (ch === '.' && /\d/.test(t[i - 1] || '')) continue; // 날짜·소수점
        push(i, ch);
        segStart = i + 1;
      }
    }
    push(t.length, null);
    return res;
  }
  SR.scanSentences = scanSentences;

  /** 문장 끝에서 괄호·따옴표를 걷어낸 핵심 끝 위치 */
  function coreEnd(t, start, end) {
    var e = end;
    for (var guard = 0; guard < 10; guard++) {
      while (e > start && /\s/.test(t[e - 1])) e--;
      var c = t[e - 1];
      if (c === ')') {
        var d = 0, k = e - 1;
        for (; k >= start; k--) {
          if (t[k] === ')') d++;
          else if (t[k] === '(') { d--; if (d === 0) break; }
        }
        if (k < start) break;
        e = k;
        continue;
      }
      if (c === '"' || c === "'" || c === '”' || c === '’') {
        // 인용문으로 끝나는 경우: 인용 내용은 판단하지 않음
        break;
      }
      break;
    }
    return e;
  }

  /* ---------------- 개별 규칙 ---------------- */
  function overlapsException(text, idx, len, exceptions) {
    for (var i = 0; i < exceptions.length; i++) {
      var ex = exceptions[i];
      var p = text.indexOf(ex);
      while (p >= 0) {
        if (p <= idx && idx + len <= p + ex.length) return true;
        p = text.indexOf(ex, p + 1);
      }
    }
    return false;
  }

  function checkWords(t, list, rule, level, label, issues) {
    list.forEach(function (w) {
      w.re.lastIndex = 0;
      var m;
      while ((m = w.re.exec(t))) {
        if (!m[0]) { w.re.lastIndex++; continue; }
        if (overlapsException(t, m.index, m[0].length, w.exceptions)) continue;
        issues.push({
          rule: rule, level: level, start: m.index, end: m.index + m[0].length,
          msg: label + ' "' + m[0] + '"' + (w.word !== m[0] ? ' (목록: ' + w.word + ')' : '') +
            (level === 'error' ? ' — 학교생활기록부 어떠한 항목에도 기재 불가' : ' — 문맥을 확인해 주세요')
        });
      }
    });
  }

  var PUNCT_FIX = {
    '‘': "'", '’': "'", '“': '"', '”': '"', '（': '(', '）': ')', '：': ':', '／': '/',
    '～': '~', '∼': '~', '―': '-', '–': '-', '—': '-', '－': '-', '。': '.', '，': ',',
    '？': '?', '！': '!', '\u00A0': ' ', '\u3000': ' ', '\u2002': ' ', '\u2003': ' ', '\u2009': ' ',
    '\u200B': '', '\uFEFF': '', '\t': ' ', '「': "'", '」': "'", '『': "'", '』': "'", '≪': "'", '≫': "'",
    'Ⅰ': '1', 'Ⅱ': '2', 'Ⅲ': '3', 'Ⅳ': '4', 'Ⅴ': '5', 'Ⅵ': '6', 'Ⅶ': '7', 'Ⅷ': '8', 'Ⅸ': '9', 'Ⅹ': '10',
    'ⅰ': '1', 'ⅱ': '2', 'ⅲ': '3', 'ⅳ': '4', 'ⅴ': '5'
  };
  var DECOR = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮▶▷►▸★☆※○●◎□■◆◇▪▫•→←↑↓⇒⇔↔♥♡♣♠♦◈▣';
  var MIDDOT = '·ㆍ∙･';
  var UNIT = '℃℉×÷±㎡㎥㎝㎜㎞㎏㎎²³°√∞≒≠≤≥';

  function charName(c) {
    if (c === '\u00A0') return '묶음 빈칸(Ctrl+Space)';
    if (c === '\u3000') return '전각 공백';
    if (c === '\u200B' || c === '\uFEFF') return '보이지 않는 문자';
    if (c === '\t') return '탭 문자';
    return '"' + c + '"';
  }

  function checkPunct(t, C, issues) {
    var re = /[\s\S]/gu, m;
    var punct = C.punct;
    while ((m = re.exec(t))) {
      var c = m[0], i = m.index;
      if (c === '\n' || c === ' ') continue;
      if (isHangulSyl(c) || /[A-Za-z0-9]/.test(c) || punct[c]) continue;
      var len = c.length;
      if (PUNCT_FIX.hasOwnProperty(c)) {
        var isRoman = /[Ⅰ-ⅿ]/.test(c);
        issues.push({
          rule: 'punct', level: 'error', start: i, end: i + len,
          msg: charName(c) + (isRoman ? ' 로마 숫자 — 숫자는 아라비아 숫자로 입력' :
            ' — 한글 자동변환·전각 기호입니다. 나이스에서 키보드로 입력하는 기호로 바꾸세요'),
          fix: { start: i, end: i + len, text: PUNCT_FIX[c] }
        });
      } else if (MIDDOT.indexOf(c) >= 0) {
        issues.push({ rule: 'punct', ruleLabel: '권장하지 않는 특수문자', level: 'warn', start: i, end: i + len,
          msg: '가운뎃점 ' + charName(c) + ' — 전각(3바이트) 문자. 쉼표(,)나 띄어쓰기로 바꾸는 것을 권장' });
      } else if (c === '…') {
        issues.push({ rule: 'punct', level: 'error', start: i, end: i + len, msg: '줄임표 "…" — 서술형 기록에서는 완결된 문장을 사용' });
      } else if (DECOR.indexOf(c) >= 0) {
        issues.push({ rule: 'punct', level: 'error', start: i, end: i + len, msg: '문단구분·장식 기호 ' + charName(c) + ' — 서술형 항목에 사용하지 않음(줄바꿈으로 구분)' });
      } else if (/[ㄱ-ㅎㅏ-ㅣ]/.test(c)) {
        issues.push({ rule: 'punct', level: 'error', start: i, end: i + len, msg: '한글 자모 ' + charName(c) + ' 단독 사용(ㅋㅋ, ㅎㅎ 등) 불가' });
      } else if (/[\u4E00-\u9FFF]/.test(c)) {
        issues.push({ rule: 'punct', level: 'warn', start: i, end: i + len, msg: '한자 ' + charName(c) + ' — 문자는 한글로 입력' });
      } else if (UNIT.indexOf(c) >= 0) {
        issues.push({ rule: 'punct', level: 'warn', start: i, end: i + len, msg: '단위·수식 기호 ' + charName(c) + ' — 한글이나 일반 영문으로 풀어 쓰는 것이 안전' });
      } else if (/\p{Extended_Pictographic}/u.test(c)) {
        issues.push({ rule: 'punct', level: 'error', start: i, end: i + len, msg: '이모지 ' + charName(c) + ' 사용 불가' });
      } else {
        issues.push({ rule: 'punct', level: 'warn', start: i, end: i + len, msg: '허용 목록에 없는 문자 ' + charName(c) + ' (U+' + c.codePointAt(0).toString(16).toUpperCase() + ')' });
      }
    }
    var em = /\^\^|;;/g, mm;
    while ((mm = em.exec(t))) issues.push({ rule: 'punct', level: 'error', start: mm.index, end: mm.index + mm[0].length, msg: '비공식 기호 "' + mm[0] + '" 사용 불가' });
  }

  function checkSpaces(t, issues) {
    var m, re = / {2,}/g;
    while ((m = re.exec(t))) {
      issues.push({ rule: 'spaces', level: 'error', start: m.index, end: m.index + m[0].length,
        msg: '띄어쓰기가 ' + m[0].length + '번 연속됨', fix: { start: m.index, end: m.index + m[0].length, text: ' ' } });
    }
    re = /([가-힣A-Za-z0-9)'"]) +(?=[.,])/g;
    while ((m = re.exec(t))) {
      var s = m.index + m[1].length;
      issues.push({ rule: 'spaces', level: 'warn', start: s, end: m.index + m[0].length, msg: '마침표·쉼표 앞 공백', fix: { start: s, end: m.index + m[0].length, text: '' } });
    }
    re = /^ +| +$/gm;
    while ((m = re.exec(t))) {
      if (m[0].length >= 2) continue; // 이미 연속 공백으로 잡힘
      issues.push({ rule: 'spaces', level: 'warn', start: m.index, end: m.index + m[0].length, msg: '줄 앞뒤의 불필요한 공백', fix: { start: m.index, end: m.index + m[0].length, text: '' } });
    }
  }

  function checkEnglish(t, C, issues) {
    var re = /[A-Za-z][A-Za-z0-9]*/g, m;
    while ((m = re.exec(t))) {
      var w = m[0];
      if (C.allowedEng[w] || C.allowedEngUpper[w.toUpperCase()]) continue;
      // 앞에 붙은 숫자까지 합쳐 허용 단어인지 확인 (예: 3D) — 10cm 같은 단위는 위에서 이미 통과
      var d = /[0-9]+$/.exec(t.slice(Math.max(0, m.index - 4), m.index));
      if (d) { var dw = d[0] + w; if (C.allowedEng[dw] || C.allowedEngUpper[dw.toUpperCase()]) continue; }
      issues.push({ rule: 'english', level: 'warn', start: m.index, end: m.index + w.length,
        msg: '영문 "' + w + '" — 문자는 한글로(부득이한 경우만 영문). 허용 단어라면 [설정]에 추가' });
    }
  }

  function checkEndings(t, C, issues) {
    var sents = scanSentences(t);
    var R = C.rules;
    sents.forEach(function (s) {
      if (s.term === '?' || s.term === '!') {
        if (R.ending) issues.push({ rule: 'ending', level: 'warn', start: s.end, end: s.end + 1, msg: '문장이 "' + s.term + '"로 끝남 — 명사형 어미와 마침표로 종결' });
        return;
      }
      var e = coreEnd(t, s.start, s.end);
      if (e <= s.start) return;
      var last = t[e - 1];
      var wordStart = e - 1;
      while (wordStart > s.start && !/\s/.test(t[wordStart - 1])) wordStart--;
      var nominal = isNominalEnding(last);
      var quoteEnd = last === '"' || last === "'" || last === '”' || last === '’';
      if (s.term === '.') {
        if (!nominal && !quoteEnd && R.ending) {
          issues.push({ rule: 'ending', level: 'error', start: wordStart, end: e,
            msg: '"' + t.slice(wordStart, e) + '." — 명사형 어미(~함, ~임, ~음, ~됨 등)로 끝나지 않음' });
        }
      } else {
        // 마침표 없이 줄(글)이 끝남
        var tailEnd = s.end;
        while (tailEnd > s.start && /\s/.test(t[tailEnd - 1])) tailEnd--;
        if (nominal || quoteEnd) {
          if (R.period) issues.push({ rule: 'period', level: 'error', start: wordStart, end: tailEnd,
            msg: '문장 끝에 마침표가 없음', fix: { start: tailEnd, end: tailEnd, text: '.' } });
        } else {
          if (R.ending || R.period) issues.push({ rule: R.ending ? 'ending' : 'period', level: 'error', start: wordStart, end: tailEnd,
            msg: '"' + t.slice(wordStart, tailEnd) + '" — 문장이 명사형 어미와 마침표로 끝나지 않음(잘린 문장인지 확인)' });
        }
      }
    });

    if (R.midPeriod) {
      var re = /[가-힣](함|됨|했음|였음|있음|없음)(?= +[가-힣])/g, m;
      while ((m = re.exec(t))) {
        var endPos = m.index + m[0].length;
        // 괄호 안이면 제외
        var before = t.slice(0, endPos);
        if ((before.match(/\(/g) || []).length > (before.match(/\)/g) || []).length) continue;
        var nextWord = /^ +([가-힣]+)/.exec(t.slice(endPos));
        if (nextWord && /^(때|것|수|뿐|만|정도|등|및|또는|이후|후|중|동안)$/.test(nextWord[1])) continue;
        issues.push({ rule: 'midPeriod', level: 'warn', start: m.index + 1, end: endPos,
          msg: '"' + m[1] + '" 뒤에 마침표가 빠진 것 같음', fix: { start: endPos, end: endPos, text: '.' } });
      }
    }
  }

  /* ---------------- 날짜 · 임원 ---------------- */
  var DATE_SRC = '(\\d{4})\\s*[.\\/\\-년]\\s*(\\d{1,2})\\s*[.\\/\\-월]\\s*(\\d{1,2})(?:\\s*(?:\\.|일))?';
  var RANGE_RE = new RegExp(DATE_SRC + '\\s*[-~∼～–—]\\s*' + DATE_SRC, 'g');
  var DATE_RE = new RegExp(DATE_SRC, 'g');

  function findDateTokens(t) {
    var tokens = [], m;
    RANGE_RE.lastIndex = 0;
    while ((m = RANGE_RE.exec(t))) {
      tokens.push({ start: m.index, end: m.index + m[0].length, raw: m[0], range: true,
        canon: m[1] + '.' + pad2(m[2]) + '.' + pad2(m[3]) + '.-' + m[4] + '.' + pad2(m[5]) + '.' + pad2(m[6]) + '.',
        a: m[1] + '.' + pad2(m[2]) + '.' + pad2(m[3]) + '.', b: m[4] + '.' + pad2(m[5]) + '.' + pad2(m[6]) + '.' });
    }
    DATE_RE.lastIndex = 0;
    while ((m = DATE_RE.exec(t))) {
      var s = m.index, e = s + m[0].length;
      if (tokens.some(function (k) { return k.range && s >= k.start && e <= k.end; })) continue;
      tokens.push({ start: s, end: e, raw: m[0], range: false, canon: m[1] + '.' + pad2(m[2]) + '.' + pad2(m[3]) + '.' });
    }
    return tokens.sort(function (x, y) { return x.start - y.start; });
  }

  /** 토큰을 감싸는 괄호 위치 */
  function enclosingParen(t, s, e) {
    var open = -1;
    for (var i = s - 1; i >= 0; i--) {
      if (t[i] === ')') return null;
      if (t[i] === '(') { open = i; break; }
      if (t[i] === '\n') return null;
    }
    if (open < 0) return null;
    for (var j = e; j < t.length; j++) {
      if (t[j] === '(' || t[j] === '\n') return null;
      if (t[j] === ')') return { open: open, close: j };
    }
    return null;
  }

  function checkDatesAndOfficers(rec, t, C, issues) {
    var R = C.rules;
    var area = rec.area;
    var officerArea = area === '자율' || area === '동아리';
    var firstLineEnd = t.indexOf('\n'); if (firstLineEnd < 0) firstLineEnd = t.length;
    var terms = C.terms[String(rec.grade)] || [];
    var titles = C.titles.filter(function (x) { return area === '동아리' ? x.club : !x.club; });
    var titleRe = titles.length ? new RegExp('(' + titles.map(function (x) { return x.src; }).join('|') + ')\\s*$') : null;

    var tokens = findDateTokens(t);
    var usedTitlePos = {};

    tokens.forEach(function (tok) {
      var par = enclosingParen(t, tok.start, tok.end);
      var prefix = par ? t.slice(Math.max(0, par.open - 40), par.open) : '';
      var titleM = par && titleRe ? titleRe.exec(prefix) : null;
      var leaderM = par ? /([가-힣]+부장)\s*$/.exec(prefix) : null;
      var otherOfficerM = par ? /([가-힣]*(?:반장|회장|부회장|부장|차장|장))\s*$/.exec(prefix) : null;

      if (titleM && officerArea) {
        // ── 정식 임원 명칭 + 재임기간
        var titleStart = par.open - (prefix.length - prefix.lastIndexOf(titleM[1]));
        usedTitlePos[titleM[1]] = true;
        var content = t.slice(par.open + 1, par.close);
        var a = tok.range ? tok.a : null, b = tok.range ? tok.b : null;
        var canon = tok.range ? tok.canon : null;
        var formatOk = canon && content === canon;
        var pairOk = a && terms.some(function (p) { return p[0] === a && p[1] === b; });
        var fixText = null;
        if (a && !pairOk && terms.length) {
          var pick = terms.filter(function (p) { return p[0] === a; })[0] || terms.filter(function (p) { return p[1] === b; })[0] || terms[0];
          fixText = pick[0] + '-' + pick[1];
        }
        if (R.officerFormat && !formatOk) {
          issues.push({ rule: 'officerFormat', level: 'error', start: par.open, end: par.close + 1,
            msg: '임원 재임기간 형식 오류 "' + content + '" → (YYYY.MM.DD.-YYYY.MM.DD.) 형식, 붙임표 앞뒤 띄어쓰기 없음' +
              (tok.range ? '' : ' (시작일과 종료일을 모두 입력)'),
            fix: (canon && (pairOk || !R.officerTerm)) ? { start: par.open + 1, end: par.close, text: canon } : null });
        }
        if (R.officerTerm && a && !pairOk) {
          issues.push({ rule: 'officerTerm', level: 'error', start: par.open, end: par.close + 1,
            msg: '재임기간 ' + a + '-' + b + ' 이(가) 학교 기준(' + rec.grade + '학년: ' +
              terms.map(function (p) { return p[0] + '-' + p[1]; }).join(' / ') + ')과 다름 (전입·중도 사임 등 예외라면 무시)',
            fix: fixText ? { start: par.open + 1, end: par.close, text: fixText } : null });
        }
        if (R.officerFirstLine && titleStart > firstLineEnd) {
          issues.push({ rule: 'officerFirstLine', level: 'error', start: titleStart, end: par.close + 1,
            msg: (area === '동아리' ? '동아리 반장' : '임원') + ' 재임기간과 특기사항은 ' + (area === '동아리' ? '해당 동아리 특기사항의 ' : '') + '첫 줄에 입력' });
        }
        return;
      }

      if (leaderM && !/ 부 ?부장$/.test(prefix.trim()) && !titleM) {
        // ── 교과 부장(체육부장, 역사부장 등)은 날짜를 쓰지 않음
        if (R.subjectLeader) {
          var rs = par.open; while (rs > 0 && t[rs - 1] === ' ') rs--;
          issues.push({ rule: 'subjectLeader', level: 'error', start: par.open, end: par.close + 1,
            msg: '"' + leaderM[1] + '" 같은 교과 부장은 재임기간(날짜)을 입력하지 않음',
            fix: { start: rs, end: par.close + 1, text: '' } });
        }
        return;
      }

      if (otherOfficerM && officerArea && otherOfficerM[1].length >= 2) {
        // ── 통일안에 없는 임원 명칭
        if (R.officerName) {
          issues.push({ rule: 'officerName', level: 'warn', start: par.open - otherOfficerM[0].length, end: par.open,
            msg: '임원 명칭 "' + otherOfficerM[1] + '" — 학교 통일안(' + titles.map(function (x) { return x.title; }).join(', ') + ')으로 적어 주세요' });
        }
        if (R.officerFormat && tok.range && t.slice(par.open + 1, par.close) !== tok.canon) {
          issues.push({ rule: 'officerFormat', level: 'error', start: par.open, end: par.close + 1,
            msg: '재임기간 형식 오류 → (YYYY.MM.DD.-YYYY.MM.DD.)', fix: { start: par.open + 1, end: par.close, text: tok.canon } });
        }
        return;
      }

      // ── 그 밖의 날짜 = 활동 날짜
      var lvl = (C.S.activityDateLevel || {})[area] || 'error';
      if (R.activityDate) {
        var fix = null;
        if (par) {
          var inner = t.slice(par.open + 1, par.close).replace(tok.raw, '').replace(/[\s\/,~\-.]/g, '');
          if (!inner) fix = { start: par.open, end: par.close + 1, text: '' };
        }
        issues.push({ rule: 'activityDate', level: lvl, start: tok.start, end: tok.end,
          msg: '활동 날짜 "' + tok.raw + '" — 학교 기재요령: 특기사항에 활동 날짜를 입력하지 않음' + (fix ? '' : ' (문장을 직접 고쳐 주세요)'),
          fix: fix });
      } else if (R.dateFormat && tok.raw !== tok.canon) {
        issues.push({ rule: 'dateFormat', level: 'error', start: tok.start, end: tok.end,
          msg: '날짜 형식 오류 "' + tok.raw + '" → ' + tok.canon, fix: { start: tok.start, end: tok.end, text: tok.canon } });
      }
    });

    // 정식 임원 명칭이 나오는데 재임기간이 없는 경우 (첫 언급만 검사)
    if (officerArea && titles.length && (R.officerFormat || R.officerFirstLine)) {
      titles.forEach(function (ti) {
        var re = new RegExp(ti.src, 'g'), m;
        var first = true;
        while ((m = re.exec(t))) {
          if (!first) break;
          first = false;
          var after = t.slice(m.index + m[0].length);
          if (/^\s*\(/.test(after)) {
            var close = after.indexOf(')');
            var inside = close > 0 ? after.slice(after.indexOf('(') + 1, close) : '';
            if (/\d{4}/.test(inside)) continue; // 위에서 처리
            if (R.officerFormat) issues.push({ rule: 'officerFormat', level: 'error', start: m.index, end: m.index + m[0].length,
              msg: '"' + m[0] + '" 뒤 괄호에 재임기간(YYYY.MM.DD.-YYYY.MM.DD.)이 없음' });
            continue;
          }
          var full = terms[0];
          if (R.officerFormat) issues.push({ rule: 'officerFormat', level: 'error', start: m.index, end: m.index + m[0].length,
            msg: '"' + m[0] + '" 뒤에 재임기간을 ( ) 안에 병기해야 함' + (full ? ' (예: ' + m[0] + '(' + full[0] + '-' + full[1] + '))' : ''),
            fix: full ? { start: m.index + m[0].length, end: m.index + m[0].length, text: '(' + full[0] + '-' + full[1] + ')' } : null });
          if (R.officerFirstLine && m.index > firstLineEnd) issues.push({ rule: 'officerFirstLine', level: 'error', start: m.index, end: m.index + m[0].length,
            msg: '임원 재임기간과 특기사항은 첫 줄에 입력' });
        }
      });
    }

    // 붙여 쓴 임원 명칭 (학급반장 → 학급 반장 등)
    if (officerArea && R.officerName) {
      var glued = [[/학급반장/g, '학급 반장'], [/학급부반장/g, '학급 부반장'], [/동아리반장/g, '동아리 반장'],
        // 직책으로 쓴 경우(뒤에 재임기간 괄호)만 검사 — "학생회장 선거" 같은 표현은 제외
        [/(?<!전교 )학생자치회 회장(?=\s*\()/g, '전교 학생자치회 회장'], [/(?<![가-힣] ?)학생회장(?=\s*\()/g, '전교 학생자치회 회장']];
      glued.forEach(function (g) {
        var m; g[0].lastIndex = 0;
        while ((m = g[0].exec(t))) {
          issues.push({ rule: 'officerName', level: 'warn', start: m.index, end: m.index + m[0].length,
            msg: '임원 명칭 통일: "' + m[0] + '" → "' + g[1] + '"', fix: { start: m.index, end: m.index + m[0].length, text: g[1] } });
        }
      });
    }
  }

  function checkNoActivity(t, C, issues) {
    var re = /(위탁학생|장기결석|순회교육)\s*(으로|이므로|이어서|이라)?\s*(활동\s*내용|활동내용|작성\s*내용)\s*(이|은)?\s*없(음|습니다|다)\.?/g, m;
    while ((m = re.exec(t))) {
      var std = C.noActivity.filter(function (p) { return p.indexOf(m[1]) === 0; })[0];
      if (!std) continue;
      if (m[0] === std) continue;
      issues.push({ rule: 'noActivity', level: 'warn', start: m.index, end: m.index + m[0].length,
        msg: '표준 문구와 다름 → "' + std + '"', fix: { start: m.index, end: m.index + m[0].length, text: std } });
    }
  }

  function checkHope(t, C, issues) {
    var v = t.trim();
    if (!v) { issues.push({ rule: 'hope', level: 'error', start: 0, end: 0, msg: '진로 희망분야가 비어 있음 (정하지 못한 경우에도 "진로탐색 중임." 등으로 입력)' }); return; }
    var std = null;
    if (/진로\s*탐색\s*중/.test(v)) std = C.hopePhrases.filter(function (p) { return /탐색/.test(p); })[0];
    else if (/진로\s*희망\s*(이\s*)?없/.test(v)) std = C.hopePhrases.filter(function (p) { return /없/.test(p); })[0];
    if (std && v !== std) {
      issues.push({ rule: 'hope', level: 'warn', start: 0, end: t.length, msg: '희망분야 표준 문구와 다름 → "' + std + '"', fix: { start: 0, end: t.length, text: std } });
      return;
    }
    var last = v[v.length - 1];
    if (isNominalEnding(last) && /[임음함]$/.test(v)) {
      issues.push({ rule: 'hope', level: 'error', start: t.length - 1, end: t.length, msg: '문장형 희망분야 끝에 마침표가 없음', fix: { start: t.length, end: t.length, text: '.' } });
    }
  }

  /* ---------------- 영재교육 기록사항 ---------------- */
  // 근거: 2026학년도 중학교 학교생활기록부 기재요령(영재교육 기록사항)
  // 표준 문장: "{영재교육원|영재학급}에서 {과정명} {영역명}({전체시수}시간) {이수시간}시간을 이수함."
  var G_TYPE_RE = /(영재교육원|영재학급|영재학교)/;
  var G_INST_RE = /[가-힣A-Za-z0-9○]*(?:대학교|대학원|교육지원청|교육청)|부설/g;
  var G_YEAR_RE = /\d{4}\s*학년도/;
  var G_COURSE_RE = /(?:\d{1,2}\s*학년\s*과정|[가-힣A-Za-z0-9]+\s*과정)/;
  var G_AREA_RE = /[가-힣A-Za-z0-9·]+\s*영역/;
  var G_TOTAL_RE = /\(\s*(\d+)\s*시간\s*\)/;
  var G_DONE_RE = /(\d+)\s*시간\s*(?:을\s*)?이수함/;

  function sentenceBounds(t, s) {
    var st = s.start, en = s.term ? s.end + 1 : s.end;
    while (st < en && /\s/.test(t[st])) st++;
    while (en > st && /\s/.test(t[en - 1])) en--;
    return { st: st, en: en };
  }

  /** '영재교육 기록사항' 전용란(영역 '영재')의 문장 점검 */
  function checkGifted(t, C, issues) {
    scanSentences(t).forEach(function (s) { checkGiftedSentence(t, s, C, issues); });
  }

  function checkGiftedSentence(t, s, C, issues) {
    var R = C.rules;
    {
      var b = sentenceBounds(t, s);
      var seg = t.slice(b.st, b.en);
      if (!seg) return;
      var tm = G_TYPE_RE.exec(seg);

      if (!tm) {
        if (R.giftedFormat) issues.push({ rule: 'giftedFormat', level: 'error', start: b.st, end: b.en,
          msg: '"영재교육원에서" 또는 "영재학급에서"로 시작하는 이수 문장이 아님 (예: 영재교육원에서 1학년 과정 정보 영역(120시간) 110시간을 이수함.)' });
        return;
      }
      var typeAbs = b.st + tm.index;

      // 1) 구체적 기관명 (문장 앞에 붙은 기관명 + 대학교·교육청·부설 등)
      var prefix = seg.slice(0, tm.index);
      var prefixNoYear = prefix.replace(G_YEAR_RE, '').trim();
      var instRanges = [];
      if (prefixNoYear) instRanges.push({ start: b.st, end: typeAbs, fix: true });
      var im;
      G_INST_RE.lastIndex = 0;
      while ((im = G_INST_RE.exec(seg))) {
        if (!im[0]) { G_INST_RE.lastIndex++; continue; }
        if (im.index + im[0].length <= tm.index && prefixNoYear) continue; // 앞부분 기관명에 이미 포함
        instRanges.push({ start: b.st + im.index, end: b.st + im.index + im[0].length, fix: false });
      }
      if (R.giftedInst) instRanges.forEach(function (r) {
        issues.push({ rule: 'giftedInst', level: 'error', start: r.start, end: r.end,
          msg: '구체적 기관명 "' + t.slice(r.start, r.end).trim() + '" — 기관 유형(영재교육원·영재학급)으로만 표기',
          fix: r.fix ? { start: r.start, end: r.end, text: '' } : null });
      });

      // 2) 허용 기관 표기
      if (R.giftedFormat) {
        if (tm[1] === '영재학교') {
          issues.push({ rule: 'giftedFormat', level: 'warn', start: typeAbs, end: typeAbs + tm[1].length,
            msg: '"영재학교"는 표준 문장(영재교육원에서 / 영재학급에서)에 없음 — 기재 형식을 확인해 주세요' });
        } else if (seg.slice(tm.index + tm[1].length, tm.index + tm[1].length + 2) !== '에서') {
          issues.push({ rule: 'giftedFormat', level: 'warn', start: typeAbs, end: typeAbs + tm[1].length,
            msg: '문장은 "' + tm[1] + '에서"로 시작하는 표준 형식을 권장' });
        }
      }

      // 3) 필수 요소: 과정명 · 영역명 · 전체 시수 · 이수 시간
      var body = seg.slice(tm.index);
      var hasYear = G_YEAR_RE.test(body);
      var hasCourse = G_COURSE_RE.test(body);
      var remain = body.replace(/(영재교육원|영재학급|영재학교)\s*에서/, ' ').replace(G_YEAR_RE, ' ').replace(G_COURSE_RE, ' ');
      var hasArea = G_AREA_RE.test(remain); // 과정명·기관 유형을 뺀 나머지에서 영역명 확인
      var totalM = G_TOTAL_RE.exec(body);
      var doneM = G_DONE_RE.exec(body);
      if (R.giftedFormat) {
        function miss(what, hint) {
          issues.push({ rule: 'giftedFormat', level: 'error', start: typeAbs, end: b.en, msg: what + ' 없음 — ' + hint });
        }
        if (hasYear && !hasCourse) {
          var ym = G_YEAR_RE.exec(body);
          issues.push({ rule: 'giftedFormat', level: 'warn', start: typeAbs + ym.index, end: typeAbs + ym.index + ym[0].length,
            msg: '학년도 "' + ym[0] + '" 대신 과정명(예: 1학년 과정)으로 표기하는 것을 권장' });
        } else if (!hasCourse) miss('과정명', '예: 1학년 과정');
        if (!hasArea) miss('영역명', '예: 과학 영역');
        if (!totalM) miss('전체 시수', '예: (120시간)');
        if (!doneM) miss('이수 시간("NNN시간을 이수함")', '예: 110시간을 이수함.');
      }

      // 4) 시수 논리: 이수 시간 <= 전체 시수
      if (R.giftedHours && totalM && doneM) {
        var total = parseInt(totalM[1], 10), done = parseInt(doneM[1], 10);
        if (done > total) {
          issues.push({ rule: 'giftedHours', level: 'error', start: typeAbs + doneM.index, end: typeAbs + doneM.index + doneM[0].length,
            msg: '이수 시간(' + done + '시간)이 전체 시수(' + total + '시간)보다 많음' });
        }
      }

      // 5) 불필요한 서술: 표준 구성요소를 걷어내고 남는 말
      if (R.giftedExtra) {
        var rest = body.replace(G_INST_RE, '').replace(/(영재교육원|영재학급|영재학교)\s*에서/, '')
          .replace(G_YEAR_RE, '').replace(G_COURSE_RE, '').replace(G_AREA_RE, '')
          .replace(G_TOTAL_RE, '').replace(G_DONE_RE, '').replace(/이수함|영역/g, '').replace(/\(\s*\)/g, '').replace(/[.\s]/g, '');
        if (rest) {
          issues.push({ rule: 'giftedExtra', level: 'error', start: typeAbs, end: b.en,
            msg: '이수 사실 외 서술이 섞여 있음("' + (rest.length > 24 ? rest.slice(0, 24) + '…' : rest) + '") — 체험활동·소감·수상 등은 기재 불가, 이수 시간만 입력' });
        }
      }
    }
  }

  /** 영재교육 이수 문장인지 (영재교육원·영재학급 + 이수/수료/시간/영역) */
  function isGiftedSentence(seg) {
    return G_TYPE_RE.test(seg) && /이수|수료|시간|영역/.test(seg);
  }

  /** 영재교육 문장을 걷어낸 글 (학생 간 비교·바이트 계산용). 앞의 줄바꿈 하나도 함께 뺌 */
  SR.stripGifted = function (t) {
    var cuts = [];
    scanSentences(t).forEach(function (s) {
      var b = sentenceBounds(t, s);
      if (!isGiftedSentence(t.slice(b.st, b.en))) return;
      var st = b.st;
      while (st > 0 && t[st - 1] === ' ') st--;
      if (st > 0 && t[st - 1] === '\n') st--;
      cuts.push([st, s.term ? s.end + 1 : s.end]);
    });
    var out = '', pos = 0;
    cuts.forEach(function (c) { out += t.slice(pos, c[0]); pos = c[1]; });
    return out + t.slice(pos);
  };

  /**
   * 일반 영역에 적힌 영재교육 이수 문장 점검.
   * 나이스는 영재교육 기록사항을 과목별 세특 바로 뒤에 붙여 출력하므로 세특 안에 있는 것은 정상 위치입니다.
   * 세특이 아닌 영역(창체·행특 등)에 있으면 위치 오류로 알립니다.
   */
  function checkGiftedInline(t, C, issues, area) {
    scanSentences(t).forEach(function (s) {
      var b = sentenceBounds(t, s);
      if (!isGiftedSentence(t.slice(b.st, b.en))) return;
      if (area !== '세특' && C.rules.giftedPlace) {
        issues.push({ rule: 'giftedPlace', level: 'warn', start: b.st, end: b.en,
          msg: '영재교육 이수 내용 — 과목별 세부능력 및 특기사항 뒤의 "영재교육 기록사항"에 입력하는 내용임 (창체·행동특성에는 입력하지 않음)' });
      }
      checkGiftedSentence(t, s, C, issues); // 어디에 적었든 문장 형식은 같은 기준으로 점검
    });
  }

  /* ---------------- 기록 하나 점검 ---------------- */
  SR.checkRecord = function (rec, C) {
    var t = rec.text || '';
    var R = C.rules;
    var issues = [];
    var isHope = rec.field === '희망분야';

    if (R.contest) {
      var cm, cre = /대회/g;
      while ((cm = cre.exec(t))) issues.push({ rule: 'contest', level: 'error', start: cm.index, end: cm.index + 2,
        msg: "'대회'라는 용어는 수상경력 외 어떠한 항목에도 입력할 수 없음 (대회 참가 사실·준비 과정 포함)" });
    }
    if (R.forbidden) checkWords(t, C.forbidden, 'forbidden', 'error', '금지어', issues);
    if (R.caution && !isHope) checkWords(t, C.caution, 'caution', 'warn', '주의어', issues);
    if (R.spaces) checkSpaces(t, issues);
    if (R.punct) checkPunct(t, C, issues);
    if (R.english) checkEnglish(t, C, issues);

    if (isHope) {
      if (R.hope) checkHope(t, C, issues);
    } else if (rec.area === '영재') {
      // 영재교육 기록사항 전용란: 이수 사실만 쓰는 정해진 문장이라 날짜·임원·활동없음 검사는 하지 않음
      if (t.trim()) {
        checkEndings(t, C, issues);
        checkGifted(t, C, issues);
      }
    } else if (t.trim()) {
      checkEndings(t, C, issues);
      checkDatesAndOfficers(rec, t, C, issues);
      if (R.noActivity) checkNoActivity(t, C, issues);
      checkGiftedInline(t, C, issues, rec.area);
    } else if (R.missing !== false) {
      if (rec.synthetic) {
        issues.push({ rule: 'missing', level: 'error', start: 0, end: 0,
          msg: '이 학생의 ' + (SR.AREA_LABEL[rec.area] || rec.area) + ' 기록이 엑셀에 없음 — 미입력인지, 엑셀을 내려받을 때 빠졌는지 확인' });
      } else if (rec.area === '세특') {
        issues.push({ rule: 'missing', level: 'info', start: 0, end: 0, msg: '세특이 비어 있음 (입력하지 않은 학생이면 문제없음. 10% 인원에는 포함되지 않음)' });
      } else {
        issues.push({ rule: 'missing', level: 'error', start: 0, end: 0, msg: '특기사항이 비어 있음 (미입력)' });
      }
    }

    return dedupe(issues);
  };

  // 같은 자리를 여러 단어 규칙이 잡으면 우선순위가 높은 것만 남김
  var WORD_PRI = { contest: 4, forbidden: 3, caution: 2, english: 1 };
  function dedupe(issues) {
    return issues.filter(function (a) {
      var pa = WORD_PRI[a.rule];
      if (!pa) return true;
      return !issues.some(function (b) {
        var pb = WORD_PRI[b.rule];
        if (!pb || b === a) return false;
        var overlap = b.start < a.end && a.start < b.end;
        return overlap && (pb > pa || (pb === pa && (b.end - b.start) > (a.end - a.start)));
      });
    });
  }

  /** 수정 제안을 원문에 적용 (겹치는 수정은 앞의 것만) */
  SR.applyFixes = function (text, issues) {
    var fixes = issues.filter(function (i) { return i.fix; }).map(function (i) { return i.fix; })
      .sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var out = '', pos = 0, lastEnd = -1;
    fixes.forEach(function (f) {
      if (f.start < lastEnd || f.start < pos) return;
      out += text.slice(pos, f.start) + f.text;
      pos = f.end; lastEnd = f.end;
    });
    out += text.slice(pos);
    return out;
  };

  /* ---------------- 전체 점검(학생 간 비교 포함) ---------------- */
  function normSentence(s) { return s.replace(/[\s.,'"()·\-~:\/?!]/g, ''); }
  function bigrams(s) {
    var m = {}, n = 0;
    s = s.replace(/\s+/g, '');
    for (var i = 0; i < s.length - 1; i++) { var g = s.substr(i, 2); m[g] = (m[g] || 0) + 1; n++; }
    return { m: m, n: n };
  }
  function dice(a, b) {
    if (!a.n || !b.n) return 0;
    var inter = 0;
    for (var g in a.m) if (b.m[g]) inter += Math.min(a.m[g], b.m[g]);
    return (2 * inter) / (a.n + b.n);
  }
  SR.studentLabel = function (r) { return r.grade + '-' + r.cls + ' ' + r.num + '번' + (r.name ? ' ' + r.name : ''); };
  SR.studentKey = function (r) { return r.grade + '-' + r.cls + '-' + r.num; };
  SR.itemLabel = function (r) {
    if (r.area === '세특') return r.subject + (r.semester ? ' (' + r.semester + '학기)' : '');
    if (r.area === '동아리') return '동아리 · ' + r.subject;
    if (r.area === '진로') return '진로활동 · ' + r.field;
    return SR.AREA_LABEL[r.area] || r.area;
  };

  SR.checkAll = function (records, C) {
    var R = C.rules;
    var results = {};
    records.forEach(function (rec) { results[rec.id] = { issues: SR.checkRecord(rec, C) }; });

    // 바이트: 학생 × 영역(세특은 과목, 1·2학기 합산)
    var groups = {};
    records.forEach(function (rec) {
      if (rec.field === '희망분야') return;
      var key = SR.studentKey(rec) + '|' + rec.area + (rec.area === '세특' ? '|' + rec.subject : '');
      (groups[key] = groups[key] || []).push(rec);
    });
    Object.keys(groups).forEach(function (key) {
      var list = groups[key];
      var area = list[0].area;
      var limit = (C.S.byteLimits || {})[area];
      var total = 0;
      list.forEach(function (r) { total += SR.byteLen(SR.stripGifted(r.text || '')); }); // 영재교육 기록사항은 글자 수 미산입
      // 동아리가 여러 개면 나이스가 부서 사이에 빈 줄을 넣으므로 줄바꿈 바이트 추가
      if (area === '동아리' && list.length > 1) total += (list.length - 1) * 2;
      list.forEach(function (r) {
        var res = results[r.id];
        res.bytes = SR.byteLen(SR.stripGifted(r.text || ''));
        res.groupBytes = total;
        res.groupCount = list.length;
        res.limit = limit;
        if (R.bytes && limit && total > limit) {
          var what = area === '세특' ? ('[' + r.subject + '] ' + (list.length > 1 ? '1·2학기 합계 ' : '')) :
            area === '동아리' && list.length > 1 ? '동아리 ' + list.length + '개 합계 ' : '';
          res.issues.push({ rule: 'bytes', level: 'error', start: 0, end: 0,
            msg: what + total + ' / ' + limit + '바이트 — ' + (total - limit) + '바이트 초과 (한글 3, 영문·숫자·공백 1, 엔터 1바이트)' });
        }
      });
    });

    // 학생 간 동일·유사 문장
    if (R.duplicate) {
      var items = {};
      records.forEach(function (rec) {
        if (rec.field === '희망분야' || !rec.text) return;
        var k = rec.area + '|' + (rec.area === '세특' ? rec.subject + '|' + rec.semester : rec.area === '동아리' ? rec.subject : '');
        (items[k] = items[k] || []).push(rec);
      });
      var minLen = parseInt(C.S.dupMinLen, 10) || 25;
      var thr = parseFloat(C.S.similarity) || 0.85;
      Object.keys(items).forEach(function (k) {
        var list = items[k];
        if (list.length < 2) return;
        var sentMap = {};
        list.forEach(function (rec) {
          scanSentences(rec.text).forEach(function (s) {
            if (isGiftedSentence(rec.text.slice(s.start, s.term ? s.end + 1 : s.end))) return; // 영재교육 문장은 비슷하게 쓰는 것이 정상
            var raw = rec.text.slice(s.start, s.term ? s.end + 1 : s.end);
            var n = normSentence(raw);
            if (n.length < minLen) return;
            (sentMap[n] = sentMap[n] || []).push({ rec: rec, start: s.start, end: s.term ? s.end + 1 : s.end });
          });
        });
        Object.keys(sentMap).forEach(function (n) {
          var occ = sentMap[n];
          var studs = {};
          occ.forEach(function (o) { studs[SR.studentKey(o.rec)] = o.rec; });
          if (Object.keys(studs).length < 2) return;
          occ.forEach(function (o) {
            var others = Object.keys(studs).filter(function (sk) { return sk !== SR.studentKey(o.rec); })
              .map(function (sk) { return SR.studentLabel(studs[sk]); });
            var st = o.start; while (st < o.end && /\s/.test(o.rec.text[st])) st++;
            results[o.rec.id].issues.push({ rule: 'duplicate', level: 'info', start: st, end: o.end,
              msg: '다른 학생과 같은 문장: ' + others.slice(0, 6).join(', ') + (others.length > 6 ? ' 외 ' + (others.length - 6) + '명' : '') });
          });
        });
        var bg = list.map(function (r) { return bigrams(SR.stripGifted(r.text)); });
        for (var i = 0; i < list.length; i++) {
          for (var j = i + 1; j < list.length; j++) {
            if (SR.studentKey(list[i]) === SR.studentKey(list[j])) continue;
            var d = dice(bg[i], bg[j]);
            if (d >= thr) {
              [[i, j], [j, i]].forEach(function (p) {
                results[list[p[0]].id].issues.push({ rule: 'duplicate', level: 'warn', start: 0, end: 0,
                  msg: SR.studentLabel(list[p[1]]) + ' 학생의 글과 ' + Math.round(d * 100) + '% 비슷함 — 개별적 특성이 드러나는지 확인' });
              });
            }
          }
        }
      });
    }

    records.forEach(function (rec) {
      var res = results[rec.id];
      res.issues.sort(function (a, b) { return (LEVEL_RANK[b.level] - LEVEL_RANK[a.level]) || (a.start - b.start); });
      res.fixed = SR.applyFixes(rec.text || '', res.issues);
      res.maxLevel = res.issues.reduce(function (m, i) { return LEVEL_RANK[i.level] > LEVEL_RANK[m] ? i.level : m; }, 'none');
      res.count = { error: 0, warn: 0, info: 0 };
      res.issues.forEach(function (i) { res.count[i.level]++; });
    });
    return results;
  };

  /** 세특 10% 현황: 과목 × 학기 */
  SR.seteukRatio = function (records, rosters, C) {
    var total = parseInt(C.S.gradeTotal, 10);
    var rosterTotal = 0;
    Object.keys(rosters).forEach(function (k) { rosterTotal += rosters[k].present.length; });
    if (!total) total = rosterTotal;
    var table = {};
    records.forEach(function (r) {
      if (r.area !== '세특' || !(r.text || '').trim()) return;
      var key = r.subject + '|' + r.semester;
      var row = table[key] = table[key] || { subject: r.subject, semester: r.semester, students: {}, byClass: {} };
      row.students[SR.studentKey(r)] = true;
      var ck = r.grade + '-' + r.cls;
      row.byClass[ck] = row.byClass[ck] || {};
      row.byClass[ck][r.num] = true;
    });
    var ratio = parseFloat(C.S.seteukRatio) || 10;
    var rows = Object.keys(table).map(function (k) {
      var row = table[k];
      var n = Object.keys(row.students).length;
      var need = Math.ceil(total * ratio / 100);
      return { subject: row.subject, semester: row.semester, count: n, total: total, need: need,
        pct: total ? (n / total * 100) : 0, ok: total ? n >= need : null,
        byClass: Object.keys(row.byClass).sort().map(function (ck) { return { cls: ck, n: Object.keys(row.byClass[ck]).length }; }) };
    });
    rows.sort(function (a, b) { return a.subject.localeCompare(b.subject, 'ko') || String(a.semester).localeCompare(String(b.semester)); });
    return { rows: rows, total: total, rosterTotal: rosterTotal, ratio: ratio, manual: !!parseInt(C.S.gradeTotal, 10) };
  };
})();
