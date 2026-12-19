/* render.js
 * 점검 결과를 HTML 문자열로 그리는 함수들. 화면과 내보내기 HTML이 함께 사용합니다.
 */
(function () {
  'use strict';
  var SR = (window.SR = window.SR || {});

  function h(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  SR.h = h;

  var RULE_NAME = {};
  (SR.RULE_INFO || []).forEach(function (r) { RULE_NAME[r.id] = r; });
  SR.ruleName = function (id) { return RULE_NAME[id] ? RULE_NAME[id].name : id; };
  SR.ruleSrc = function (id) { return RULE_NAME[id] ? RULE_NAME[id].src : ''; };

  /** 문제 부분에 색을 입힌 원문 HTML. 복원한 줄바꿈은 ↵ 표시 */
  /** reviewed: 검토 완료한 지적 목록. 그 지적만 덮는 자리는 회색으로 표시 */
  SR.renderMarked = function (text, issues, levelsShown, reviewed) {
    reviewed = reviewed || [];
    var spans = issues.map(function (it, idx) { return { it: it, idx: idx }; })
      .filter(function (x) { return x.it.end > x.it.start && (!levelsShown || levelsShown[x.it.level]); });
    var cuts = { 0: true }; cuts[text.length] = true;
    spans.forEach(function (x) { cuts[x.it.start] = true; cuts[x.it.end] = true; });
    var pts = Object.keys(cuts).map(Number).sort(function (a, b) { return a - b; });
    var out = '';
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1];
      var seg = text.slice(a, b);
      var cover = spans.filter(function (x) { return x.it.start <= a && x.it.end >= b; });
      var segHtml = h(seg).replace(/\n/g, '<span class="nl-mark">↵</span><br>');
      if (!cover.length) { out += segHtml; continue; }
      var live = cover.filter(function (x) { return reviewed.indexOf(x.it) < 0; });
      var top = (live.length ? live : cover).reduce(function (m, x) { return SR.LEVEL_RANK[x.it.level] > SR.LEVEL_RANK[m.it.level] ? x : m; }, (live.length ? live : cover)[0]);
      var tip = cover.map(function (x) { return '[' + (reviewed.indexOf(x.it) >= 0 ? '검토 완료' : SR.LEVEL_LABEL[x.it.level]) + '] ' + x.it.msg; }).join('\n');
      out += '<mark class="m-' + top.it.level + (live.length ? '' : ' m-done') + '" title="' + h(tip) + '" data-i="' + cover.map(function (x) { return x.idx; }).join(',') + '">' + segHtml + '</mark>';
    }
    return out || '<span class="muted">(내용 없음)</span>';
  };

  /** 지적 목록에 쓰는 배열: 화면(opts.review)에서는 검토 완료한 지적도 제자리에 함께, 내보내기에서는 남은 지적만 */
  SR.issueBase = function (res, opts) { return opts && opts.review && res.all ? res.all : res.issues; };

  /** opts.review: 화면에서만 [검토 완료] 토글 버튼을 보여 줌 (내보내기에는 넣지 않음) */
  SR.renderIssueList = function (rec, res, levelsShown, opts) {
    opts = opts || {};
    var base = SR.issueBase(res, opts);
    var revd = opts.review ? (res.reviewed || []) : [];
    var list = base.filter(function (it) { return !levelsShown || levelsShown[it.level]; });
    var live = list.filter(function (it) { return revd.indexOf(it) < 0; });
    var okLine = !live.length ? '<div class="ok-line">✔ ' + (list.length ? '남은 문제가 없습니다. (모두 검토 완료)' : '표시할 문제가 없습니다.') + '</div>' : '';
    if (!list.length) return okLine;
    return okLine + '<ol class="issues">' + list.map(function (it) {
      var done = revd.indexOf(it) >= 0;
      var excerpt = it.end > it.start ? rec.text.slice(it.start, it.end) : '';
      var fixTxt = '';
      if (it.fix) {
        var before = rec.text.slice(it.fix.start, it.fix.end);
        fixTxt = '<span class="fix">' +
          (before ? '<del>' + h(before).replace(/ /g, '␣') + '</del>' : '<i>(삽입)</i>') + ' → ' +
          (it.fix.text ? '<ins>' + h(it.fix.text).replace(/ /g, '␣') + '</ins>' : '<i>(삭제)</i>') + '</span>';
      }
      var linkable = it.end > it.start;
      return '<li class="lv-' + it.level + (linkable ? ' linkable' : '') + (done ? ' is-reviewed' : '') + '" data-idx="' + base.indexOf(it) + '"' +
        (linkable ? ' title="누르면 글에서 이 자리를 보여 줍니다"' : '') + '><span class="badge b-' + it.level + '">' + SR.LEVEL_LABEL[it.level] + '</span>' +
        '<span class="rname">' + h(it.ruleLabel || SR.ruleName(it.rule)) + (SR.ruleSrc(it.rule) ? ' <small>(' + h(SR.ruleSrc(it.rule)) + ')</small>' : '') + '</span>' +
        '<div class="imsg">' + h(it.msg) + (excerpt && !it.fix ? ' <q>' + h(excerpt.length > 40 ? excerpt.slice(0, 40) + '…' : excerpt) + '</q>' : '') + '</div>' +
        fixTxt +
        (opts.checklist ? ' <button type="button" class="rev" data-chk="1" aria-pressed="false" title="고친 뒤 눌러 체크 — 다시 누르면 취소">' +
          '<span class="rev-check" aria-hidden="true"></span>검토 완료</button>' : '') +
        (opts.review && it.key ? ' <button type="button" class="small ghost rev" data-rev="' + h(it.key) + '" aria-pressed="' + done + '" title="' +
          (done ? '검토 완료로 표시됨 — 다시 누르면 취소' : '확인해 보니 문제없음 — 회색으로 바뀌고 개수·내보내기에서 빠짐 (이 PC에만 저장)') + '">' +
          '<span class="rev-check" aria-hidden="true"></span>검토 완료</button>' : '') +
        '</li>';
    }).join('') + '</ol>';
  };

  SR.renderCard = function (rec, res, opts) {
    opts = opts || {};
    var lv = opts.levels;
    var bytesInfo = '';
    if (res.limit) {
      var over = res.groupBytes > res.limit;
      bytesInfo = '<span class="bytes' + (over ? ' over' : '') + '" title="한글 3, 영문·숫자·공백 1, 엔터 1바이트">' +
        (res.groupCount > 1 ? '이 글 ' + res.bytes + ' / 합계 ' : '') + res.groupBytes + ' / ' + res.limit + ' byte</span>';
    }
    var counts = ['error', 'warn', 'info'].filter(function (l) { return res.count[l] && (!lv || lv[l]); })
      .map(function (l) { return '<span class="badge b-' + l + '">' + SR.LEVEL_LABEL[l] + ' ' + res.count[l] + '</span>'; }).join('');
    var changed = res.fixed !== rec.text;
    var head = '<div class="card-head">' +
      (opts.checkbox ? '<input type="checkbox" class="pick" data-id="' + h(rec.id) + '"' + (opts.checked ? ' checked' : '') + ' title="내보내기에 포함">' : '') +
      '<span class="who">' + h(SR.studentLabel(rec)) + '</span>' +
      '<span class="what">' + h(SR.itemLabel(rec)) + (rec.autonomous ? ' <small class="tag">학교자율시간</small>' : '') +
      (rec.clubKind ? ' <small class="tag">' + h(rec.clubKind) + '</small>' : '') + '</span>' +
      '<span class="spacer"></span>' + counts + bytesInfo + '</div>';
    var body = '<div class="card-body">' +
      (rec.clubHeader ? '<div class="clubhead">' + h(rec.clubHeader) + ' <small>(나이스 자동 표기)</small></div>' : '') +
      '<div class="text marked">' + SR.renderMarked(rec.text || '', SR.issueBase(res, opts), lv, opts.review ? res.reviewed : null) + '</div>' +
      SR.renderIssueList(rec, res, lv, { review: opts.review, checklist: opts.checklist }) +
      '<div class="fixed-wrap">' +
      '<div class="fixed-head"><b>' + (changed ? '수정본' : '원문') + '</b>' +
      (changed ? '<small class="muted"> 자동으로 고칠 수 있는 부분만 반영됨. 나머지는 직접 고쳐 주세요.</small>' : '') +
      '<span class="spacer"></span>' +
      '<button type="button" class="small copy" data-copy="fixed" data-id="' + h(rec.id) + '">' + (changed ? '수정본 복사' : '복사') + '</button>' +
      (changed ? '<button type="button" class="small ghost copy" data-copy="orig" data-id="' + h(rec.id) + '">원문 복사</button>' : '') +
      '</div>' +
      (changed ? '<div class="text fixed">' + SR.renderFixed(rec.text || '', res.issues) + '</div>' : '') +
      '</div></div>';
    return '<article class="card lvl-' + res.maxLevel + '" data-id="' + h(rec.id) + '">' + head + body + '</article>';
  };

  /** 수정본: 고친 자리는 초록색, 지운 자리는 ⌫ 표시 (SR.applyFixes와 같은 순서로 적용) */
  SR.renderFixed = function (text, issues) {
    var fixes = issues.filter(function (i) { return i.fix; }).map(function (i) { return i.fix; })
      .sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var nl = function (s) { return h(s).replace(/\n/g, '<br>'); };
    var out = '', pos = 0, lastEnd = -1;
    fixes.forEach(function (f) {
      if (f.start < lastEnd || f.start < pos) return;
      out += nl(text.slice(pos, f.start));
      out += f.text ? '<ins>' + nl(f.text).replace(/ /g, '&nbsp;') + '</ins>' : '<span class="delmark" title="삭제됨">⌫</span>';
      pos = f.end; lastEnd = f.end;
    });
    return out + nl(text.slice(pos));
  };
})();
