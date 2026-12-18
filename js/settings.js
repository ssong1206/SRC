/* settings.js
 * [설정] 탭: 규칙 값을 화면에서 고치고 이 PC 브라우저(localStorage)에 저장합니다.
 * 설정 파일(.json)로 내보내기/불러오기를 하면 다른 PC나 다른 선생님과 같은 규칙을 쓸 수 있습니다.
 */
(function () {
  'use strict';
  var SR = (window.SR = window.SR || {});
  var KEY = 'sr-checker-settings-v1';

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  SR.loadSettings = function () {
    var base = clone(SR.DEFAULT_SETTINGS);
    try {
      var saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved && typeof saved === 'object') {
        Object.keys(saved).forEach(function (k) {
          if (k === 'rules' || k === 'byteLimits' || k === 'activityDateLevel') base[k] = Object.assign(base[k], saved[k]);
          else base[k] = saved[k];
        });
      }
    } catch (e) { /* 저장값이 손상되었으면 기본값 사용 */ }
    return base;
  };

  SR.saveSettings = function (S) {
    try { localStorage.setItem(KEY, JSON.stringify(S)); return true; } catch (e) { return false; }
  };

  SR.resetSettings = function () { try { localStorage.removeItem(KEY); } catch (e) { /* 무시 */ } };

  var AREAS = ['자율', '동아리', '진로', '세특', '행특'];

  SR.renderSettings = function (root, S, onSave) {
    var h = SR.h;
    var ruleRows = SR.RULE_INFO.map(function (r) {
      return '<label class="rule-toggle"><input type="checkbox" data-rule="' + r.id + '"' + (S.rules[r.id] !== false ? ' checked' : '') +
        (r.id === 'contest' ? ' disabled title="\'대회\'는 항상 검사합니다"' : '') + '> ' + h(r.name) +
        ' <small class="src src-' + h(r.src) + '">' + h(r.src) + '</small></label>';
    }).join('');
    var byteRows = AREAS.map(function (a) {
      return '<label class="mini">' + h(SR.AREA_LABEL[a]) + '<input type="number" min="0" step="1" data-byte="' + a + '" value="' + h(S.byteLimits[a]) + '"> byte</label>';
    }).join('');
    var dateRows = AREAS.map(function (a) {
      var v = S.activityDateLevel[a] || 'error';
      return '<label class="mini">' + h(SR.AREA_LABEL[a]) + '<select data-datelv="' + a + '">' +
        '<option value="error"' + (v === 'error' ? ' selected' : '') + '>오류</option>' +
        '<option value="warn"' + (v === 'warn' ? ' selected' : '') + '>확인 필요</option>' +
        '<option value="info"' + (v === 'info' ? ' selected' : '') + '>참고</option></select></label>';
    }).join('');

    root.innerHTML =
      '<div class="settings">' +
      '<div class="set-actions"><button type="button" class="primary" id="setSave">저장하고 다시 점검</button>' +
      '<button type="button" class="ghost" id="setExport">설정 파일로 내보내기</button>' +
      '<label class="ghost btnlike">설정 파일 불러오기<input type="file" id="setImport" accept=".json" hidden></label>' +
      '<button type="button" class="ghost danger" id="setReset">기본값으로 되돌리기</button>' +
      '<span class="muted small">설정은 이 PC 브라우저에만 저장됩니다.</span></div>' +

      '<section class="set-sec"><h3>점검 규칙 켜기/끄기</h3><div class="rule-grid">' + ruleRows + '</div>' +
      '<p class="muted small">출처 표시: <b>교육청</b>=2026 학교생활기록부 기재요령(중), <b>학교</b>=우리 학교 기재요령, <b>사용자</b>=직접 입력한 목록</p></section>' +

      '<section class="set-sec two"><div><h3>금지어 <small>(빨간색 · 오류)</small></h3>' +
      '<textarea id="setForbidden" rows="18" spellcheck="false">' + h(S.forbidden) + '</textarea></div>' +
      '<div><h3>주의어 <small>(노란색 · 사람이 문맥 확인)</small></h3>' +
      '<textarea id="setCaution" rows="18" spellcheck="false">' + h(S.caution) + '</textarea></div>' +
      '<p class="muted small full">한 줄에 하나씩. <code>단어 | 예외1, 예외2</code> 처럼 쓰면 예외 표현 안의 단어는 검사하지 않습니다. ' +
      '<code>○○대회</code>의 ○○는 아무 글자를 뜻합니다. <code>[제목]</code> 줄과 <code>#</code>으로 시작하는 줄은 메모입니다. ' +
      "'대회'는 목록과 상관없이 항상 오류로 검사합니다.</p></section>" +

      '<section class="set-sec two"><div><h3>허용 영문</h3>' +
      '<textarea id="setEnglish" rows="4" spellcheck="false">' + h(S.allowedEnglish) + '</textarea>' +
      '<p class="muted small">쉼표로 구분. 대문자로 적은 단어는 대소문자 구분 없이 허용(예: AI → ai, Ai).</p></div>' +
      '<div><h3>허용 문장부호</h3>' +
      '<input id="setPunct" type="text" value="' + h(S.allowedPunct) + '" spellcheck="false">' +
      '<p class="muted small">한글, 영문, 숫자, 띄어쓰기, 줄바꿈 외에 허용할 기호(반각). 둥근 따옴표(‘’“”)·전각 기호는 자동 수정을 제안합니다.</p></div></section>' +

      '<section class="set-sec"><h3>입력 가능 최대 바이트 <small>(교육청 기재요령: 한글 1자=3byte)</small></h3><div class="mini-grid">' + byteRows + '</div>' +
      '<p class="muted small">세특은 과목별 1·2학기 합산, 동아리는 학교스포츠클럽 포함 합산으로 계산합니다.</p></section>' +

      '<section class="set-sec two"><div><h3>임원 명칭 (학교 통일안)</h3>' +
      '<textarea id="setTitles" rows="8" spellcheck="false">' + h(S.officerTitles) + '</textarea>' +
      '<p class="muted small">○○는 부서명 등 아무 글자. "동아리"가 들어간 명칭은 동아리활동에서, 나머지는 자율·자치활동에서 검사합니다.</p></div>' +
      '<div><h3>학년별 재임기간 (학교 기준)</h3>' +
      '<textarea id="setTerms" rows="8" spellcheck="false">' + h(S.officerTerms) + '</textarea>' +
      '<p class="muted small">형식: <code>학년 | 시작일-종료일</code>. 한 학년에 여러 줄(학년 임기, 1학기, 2학기)을 넣을 수 있습니다.</p></div></section>' +

      '<section class="set-sec"><h3>활동 날짜 입력 시 표시 단계 <small>(학교: 특기사항에 활동 날짜 입력하지 않음)</small></h3><div class="mini-grid">' + dateRows + '</div></section>' +

      '<section class="set-sec two"><div><h3>활동 없음 표준 문구</h3>' +
      '<textarea id="setNoAct" rows="4" spellcheck="false">' + h(S.noActivityPhrases) + '</textarea></div>' +
      '<div><h3>진로 희망분야 표준 문구</h3>' +
      '<textarea id="setHope" rows="4" spellcheck="false">' + h(S.hopePhrases) + '</textarea></div></section>' +

      '<section class="set-sec"><h3>세특 입력 비율 · 학생 간 비교</h3><div class="mini-grid">' +
      '<label class="mini">세특 최소 비율<input type="number" id="setRatio" min="0" max="100" value="' + h(S.seteukRatio) + '"> %</label>' +
      '<label class="mini">학년 전체 학생 수<input type="number" id="setGradeTotal" min="0" value="' + h(S.gradeTotal) + '" placeholder="자동"> 명</label>' +
      '<label class="mini">동일 문장 최소 글자 수<input type="number" id="setDupMin" min="5" value="' + h(S.dupMinLen) + '"> 자</label>' +
      '<label class="mini">유사도 기준<input type="number" id="setSim" min="0.5" max="1" step="0.01" value="' + h(S.similarity) + '"></label>' +
      '</div><p class="muted small">학년 전체 학생 수를 비워 두면 불러온 반들의 명렬(결번 제외) 합계를 씁니다. 학년 전체를 불러오지 않았다면 직접 입력하세요.</p></section>' +
      '</div>';

    function collect() {
      var N = clone(S);
      root.querySelectorAll('[data-rule]').forEach(function (el) { N.rules[el.getAttribute('data-rule')] = el.checked; });
      N.rules.contest = true;
      root.querySelectorAll('[data-byte]').forEach(function (el) { N.byteLimits[el.getAttribute('data-byte')] = parseInt(el.value, 10) || 0; });
      root.querySelectorAll('[data-datelv]').forEach(function (el) { N.activityDateLevel[el.getAttribute('data-datelv')] = el.value; });
      N.forbidden = root.querySelector('#setForbidden').value;
      N.caution = root.querySelector('#setCaution').value;
      N.allowedEnglish = root.querySelector('#setEnglish').value;
      N.allowedPunct = root.querySelector('#setPunct').value;
      N.officerTitles = root.querySelector('#setTitles').value;
      N.officerTerms = root.querySelector('#setTerms').value;
      N.noActivityPhrases = root.querySelector('#setNoAct').value;
      N.hopePhrases = root.querySelector('#setHope').value;
      N.seteukRatio = root.querySelector('#setRatio').value;
      N.gradeTotal = root.querySelector('#setGradeTotal').value;
      N.dupMinLen = root.querySelector('#setDupMin').value;
      N.similarity = root.querySelector('#setSim').value;
      return N;
    }

    root.querySelector('#setSave').onclick = function () { onSave(collect(), '저장했습니다. 다시 점검했습니다.'); };
    root.querySelector('#setReset').onclick = function () {
      if (!confirm('모든 설정을 기본값으로 되돌릴까요? (직접 넣은 금지어·주의어도 지워집니다)')) return;
      SR.resetSettings();
      onSave(clone(SR.DEFAULT_SETTINGS), '기본값으로 되돌렸습니다.');
    };
    root.querySelector('#setExport').onclick = function () {
      var blob = new Blob([JSON.stringify(collect(), null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = '생기부점검기_설정.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
    };
    root.querySelector('#setImport').onchange = function (e) {
      var f = e.target.files[0];
      if (!f) return;
      f.text().then(function (txt) {
        try {
          var obj = JSON.parse(txt);
          var merged = clone(SR.DEFAULT_SETTINGS);
          Object.keys(obj).forEach(function (k) {
            if (k === 'rules' || k === 'byteLimits' || k === 'activityDateLevel') merged[k] = Object.assign(merged[k], obj[k]);
            else merged[k] = obj[k];
          });
          onSave(merged, '설정 파일을 불러왔습니다.');
        } catch (err) { alert('설정 파일을 읽을 수 없습니다: ' + err.message); }
      });
    };
  };
})();
