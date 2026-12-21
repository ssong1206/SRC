/* app.js
 * 화면 동작: 파일 불러오기, 학생별/항목별 보기, 체크, 복사, 내보내기
 */
(function () {
  'use strict';
  var SR = window.SR;
  var h = SR.h;
  var $ = function (s) { return document.querySelector(s); };

  var state = {
    files: [],          // {name, parsed}
    records: [],
    results: {},
    S: SR.loadSettings(),
    C: null,
    checked: new Set(),
    tab: 'student',
    selStudent: null,
    selItem: null,
    visibleIds: []
  };
  state.C = SR.compileSettings(state.S);

  /* ---------------- 공통 ---------------- */
  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(t._h); t._h = setTimeout(function () { t.hidden = true; }, 1800);
  }

  function copyText(text) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('복사했습니다. 나이스 입력칸에 붙여 넣으세요.'); }
      catch (e) { toast('복사에 실패했습니다. 직접 선택해서 복사해 주세요.'); }
      ta.remove();
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast('복사했습니다. 나이스 입력칸에 붙여 넣으세요.'); }, fallback);
    } else fallback();
  }

  function levels() {
    return { error: $('#fError').checked, warn: $('#fWarn').checked, info: $('#fInfo').checked };
  }

  function visibleCount(res, lv) {
    return res.issues.filter(function (i) { return lv[i.level]; }).length;
  }

  function recordPasses(rec, lv) {
    var res = state.results[rec.id];
    var cls = $('#fClass').value;
    if (cls && rec.grade + '-' + rec.cls !== cls) return false;
    var q = $('#fSearch').value.trim();
    if (q && (rec.text || '').indexOf(q) < 0 && (rec.subject || '').indexOf(q) < 0) return false;
    if ($('#fOnlyIssues').checked && !visibleCount(res, lv) &&
      !(res.reviewed || []).some(function (i) { return lv[i.level]; })) return false; // 검토 완료한 지적이 있는 카드는 남겨 둠
    return true;
  }

  function sortRecords(list) {
    var order = {}; SR.AREA_ORDER.forEach(function (a, i) { order[a] = i; });
    return list.slice().sort(function (a, b) {
      return (a.grade - b.grade) || (a.cls - b.cls) || (a.num - b.num) ||
        (order[a.area] - order[b.area]) || String(a.subject).localeCompare(String(b.subject), 'ko') ||
        String(a.semester).localeCompare(String(b.semester)) || (a.field === '희망분야' ? -1 : b.field === '희망분야' ? 1 : 0);
    });
  }

  function rosters() {
    var map = {};
    state.records.forEach(function (r) {
      var k = r.grade + '-' + r.cls;
      var m = map[k] = map[k] || { key: k, grade: r.grade, cls: r.cls, nums: {}, names: {}, hasRoster: false };
      m.nums[r.num] = true;
      if (r.name) m.names[r.num] = r.name;
      if (r.area !== '세특' && r.area !== '영재') m.hasRoster = true; // 창체·행특은 반 전체 학생이 나옴 (세특·영재는 해당 학생만)
    });
    Object.keys(map).forEach(function (k) {
      var m = map[k];
      var nums = Object.keys(m.nums).map(Number).sort(function (a, b) { return a - b; });
      var max = nums.length ? nums[nums.length - 1] : 0;
      m.present = nums;
      m.missing = [];
      if (m.hasRoster) for (var i = 1; i <= max; i++) if (!m.nums[i]) m.missing.push(i);
      m.max = max;
    });
    return map;
  }

  /* ---------------- 미입력(기록 없음) ---------------- */
  // 창체·행특 파일을 불러온 반은 명렬의 모든 학생에게 그 영역 기록이 있어야 함.
  // 없으면 빈 "가상 기록"을 만들어 점검기가 '미입력'으로 표시하게 함 (세특은 선택 입력이라 제외)
  var REQUIRED_AREAS = ['자율', '동아리', '진로', '행특'];
  function missingRecords(records) {
    var classAreas = {}, students = {}, has = {};
    records.forEach(function (r) {
      var ck = r.grade + '-' + r.cls;
      if (r.area !== '세특' && r.area !== '영재') {
        (classAreas[ck] = classAreas[ck] || {})[r.area] = true;
        var sk = SR.studentKey(r);
        if (!students[sk] || (!students[sk].name && r.name)) students[sk] = { grade: r.grade, cls: r.cls, num: r.num, name: r.name || '', ck: ck };
      }
      has[SR.studentKey(r) + '|' + r.area] = true;
    });
    var out = [];
    Object.keys(students).forEach(function (sk) {
      var st = students[sk];
      REQUIRED_AREAS.forEach(function (area) {
        if (!classAreas[st.ck][area] || has[sk + '|' + area]) return;
        out.push({ id: 'miss|' + sk + '|' + area, file: '', grade: st.grade, cls: st.cls, num: st.num, name: st.name,
          area: area, subject: area === '동아리' ? '(기록 없음)' : '', semester: '', field: '특기사항',
          autonomous: false, raw: '', text: '', synthetic: true });
      });
    });
    return out;
  }

  /* ---------------- 검토 완료 표시 ---------------- */
  // 사람이 확인하고 "문제없음"으로 판단한 지적을 기억해 다음에 다시 띄우지 않음.
  // 이 PC 브라우저(localStorage)에 해시값만 저장 (학생 글이나 이름은 저장하지 않음)
  var REVIEW_KEY = 'sr-reviewed-v1';
  state.reviewed = (function () {
    try { return new Set(JSON.parse(localStorage.getItem(REVIEW_KEY) || '[]')); } catch (e) { return new Set(); }
  })();
  function saveReviewed() {
    try { localStorage.setItem(REVIEW_KEY, JSON.stringify(Array.from(state.reviewed))); } catch (e) { toast('검토 표시를 저장하지 못했습니다.'); }
  }
  function hash53(str) { // cyrb53
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  function issueKey(rec, it) {
    return hash53([SR.studentKey(rec), rec.area, rec.subject, rec.semester, rec.field, it.rule, it.msg,
      (rec.text || '').slice(it.start, it.end)].join('\u0001'));
  }
  /** 점검 결과(state.raw)에서 검토 완료한 지적을 빼고 개수·수정본을 다시 계산 */
  function deriveResults() {
    var out = {};
    state.reviewCount = 0;
    state.records.forEach(function (rec) {
      var raw = state.raw[rec.id];
      var res = Object.assign({}, raw, { issues: [], reviewed: [], all: raw.issues });
      raw.issues.forEach(function (it) {
        it.key = issueKey(rec, it);
        (state.reviewed.has(it.key) ? res.reviewed : res.issues).push(it);
      });
      state.reviewCount += res.reviewed.length;
      res.fixed = SR.applyFixes(rec.text || '', res.issues);
      res.maxLevel = res.issues.reduce(function (m, i) { return SR.LEVEL_RANK[i.level] > SR.LEVEL_RANK[m] ? i.level : m; }, 'none');
      res.count = { error: 0, warn: 0, info: 0 };
      res.issues.forEach(function (i) { res.count[i.level]++; });
      out[rec.id] = res;
    });
    state.results = out;
  }
  function setReviewed(key, on) {
    if (on) state.reviewed.add(key); else state.reviewed.delete(key);
    saveReviewed();
    deriveResults();
    renderSummary();
    renderAll();
  }

  /* ---------------- 파일 ---------------- */
  async function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList).filter(function (f) { return /\.xlsx$/i.test(f.name); });
    var skipped = fileList.length - files.length;
    if (skipped) toast('.xlsx 파일만 불러올 수 있습니다. (' + skipped + '개 건너뜀)');
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (state.files.some(function (x) { return x.name === f.name && x.size === f.size; })) continue;
      try {
        var sheets = await SR.readXlsx(f);
        var parsed = SR.parseNeisSheets(sheets, f.name);
        state.files.push({ name: f.name, size: f.size, parsed: parsed });
        if (!parsed.records.length) parsed.warnings.push('읽어 낸 기록이 없습니다. 나이스 출력 엑셀이 맞는지 확인해 주세요.');
      } catch (e) {
        state.files.push({ name: f.name, size: f.size, error: e.message || String(e) });
      }
    }
    rebuild();
  }

  function rebuild() {
    state.records = [];
    state.files.forEach(function (f) { if (f.parsed) state.records = state.records.concat(f.parsed.records); });
    state.records = state.records.concat(missingRecords(state.records));
    state.raw = SR.checkAll(state.records, state.C);
    deriveResults();
    // 없어진 기록의 체크는 정리
    var ids = new Set(state.records.map(function (r) { return r.id; }));
    state.checked.forEach(function (id) { if (!ids.has(id)) state.checked.delete(id); });
    renderFiles();
    renderClassFilter();
    renderSummary();
    renderAll();
  }

  function renderFiles() {
    var ul = $('#fileList');
    ul.innerHTML = state.files.map(function (f, i) {
      if (f.error) return '<li class="bad"><b>' + h(f.name) + '</b><br><small>읽기 실패: ' + h(f.error) + '</small> <button class="x" data-rm="' + i + '" title="빼기">×</button></li>';
      var p = f.parsed;
      var areas = Object.keys(p.areas).map(function (a) { return SR.AREA_LABEL[a] || a; }).join(', ');
      var classes = Object.keys(p.classes).join(', ');
      return '<li><b>' + h(f.name) + '</b> <button class="x" data-rm="' + i + '" title="빼기">×</button><br><small>' + h(classes) + ' · ' + h(areas) + ' · ' + p.records.length + '건</small>' +
        (p.warnings.length ? '<details><summary>알림 ' + p.warnings.length + '건</summary><ul>' + p.warnings.map(function (w) { return '<li>' + h(w) + '</li>'; }).join('') + '</ul></details>' : '') + '</li>';
    }).join('');
  }

  function renderClassFilter() {
    var sel = $('#fClass');
    var cur = sel.value;
    var keys = Object.keys(rosters()).sort(function (a, b) {
      var x = a.split('-').map(Number), y = b.split('-').map(Number);
      return x[0] - y[0] || x[1] - y[1];
    });
    sel.innerHTML = '<option value="">전체</option>' + keys.map(function (k) { return '<option value="' + k + '">' + k.replace('-', '학년 ') + '반</option>'; }).join('');
    if (keys.indexOf(cur) >= 0) sel.value = cur;
  }

  function renderSummary() {
    var el = $('#summary');
    if (!state.records.length) { el.innerHTML = '파일을 불러오면 점검 결과가 표시됩니다.'; el.className = 'summary muted'; return; }
    el.className = 'summary';
    var tot = { error: 0, warn: 0, info: 0 }, recWithErr = 0;
    var missCount = 0;
    state.records.forEach(function (r) {
      if (r.synthetic && state.results[r.id].count.error) missCount++;
      var c = state.results[r.id].count;
      tot.error += c.error; tot.warn += c.warn; tot.info += c.info;
      if (c.error) recWithErr++;
    });
    var ro = rosters();
    var studentCount = 0;
    var missingTxt = Object.keys(ro).sort().map(function (k) {
      studentCount += ro[k].present.length;
      return ro[k].missing.length ? '<div class="small">' + h(k) + '반 결번: ' + ro[k].missing.join(', ') + '번</div>' : '';
    }).join('');
    el.innerHTML =
      '<div class="sum-grid"><div><b>' + state.files.length + '</b><small>파일</small></div><div><b>' + studentCount + '</b><small>학생</small></div><div><b>' + state.records.filter(function (r) { return !r.synthetic; }).length + '</b><small>기록</small></div></div>' +
      meterHtml(tot) +
      '<div class="sum-line muted">오류가 있는 기록 ' + recWithErr + '건</div>' +
      (missCount ? '<div class="sum-line alert">기록 없음(미입력 의심) ' + missCount + '건</div>' : '') + missingTxt +
      (state.reviewCount ? '<div class="small muted">검토 완료한 지적 ' + state.reviewCount + '건 <button type="button" class="small ghost" id="btnResetReview">모두 되돌리기</button></div>' : '');
  }

  // 수준별 막대: 개수만큼 넓어지고, 누르면 그 수준을 보이기/숨기기
  function meterHtml(tot) {
    var lv = levels();
    var all = tot.error + tot.warn + tot.info || 1;
    return '<p class="meter-cap">눌러서 보이기·숨기기</p><div class="meter" role="group" aria-label="수준별 지적 수">' +
      [['error', '오류'], ['warn', '확인 필요'], ['info', '참고']].map(function (x) {
        var n = tot[x[0]];
        return '<button type="button" class="seg seg-' + x[0] + '" data-lv="' + x[0] + '" aria-pressed="' + (lv[x[0]] ? 'true' : 'false') + '"' +
          ' style="flex-grow:' + (0.6 + 3 * n / all).toFixed(2) + '" title="' + x[1] + ' ' + n + '건 — 눌러서 ' + (lv[x[0]] ? '숨기기' : '보이기') + '">' +
          '<b>' + n + '</b><span>' + x[1] + '</span></button>';
      }).join('') + '</div>';
  }

  /* ---------------- 목록 + 상세 ---------------- */
  function countBadges(cnt, lv) {
    return ['error', 'warn', 'info'].filter(function (l) { return lv[l] && cnt[l]; })
      .map(function (l) { return '<span class="cnt c-' + l + '">' + cnt[l] + '</span>'; }).join('');
  }

  function renderStudentList() {
    var lv = levels();
    var ro = rosters();
    var cls = $('#fClass').value;
    var html = '';
    Object.keys(ro).sort(function (a, b) {
      var x = a.split('-').map(Number), y = b.split('-').map(Number); return x[0] - y[0] || x[1] - y[1];
    }).forEach(function (k) {
      if (cls && k !== cls) return;
      var m = ro[k];
      html += '<div class="list-group">' + h(k.replace('-', '학년 ')) + '반</div>';
      for (var n = 1; n <= m.max; n++) {
        if (!m.nums[n]) {
          if (m.hasRoster) html += '<div class="list-item absent"><span>' + n + '번</span><span class="muted small">결번</span></div>';
          continue;
        }
        var key = k + '-' + n;
        var cnt = { error: 0, warn: 0, info: 0 };
        state.records.forEach(function (r) {
          if (SR.studentKey(r) !== key) return;
          state.results[r.id].issues.forEach(function (i) { cnt[i.level]++; });
        });
        var tick = lv.error && cnt.error ? ' has-error' : lv.warn && cnt.warn ? ' has-warn' : '';
        html += '<button type="button" class="list-item' + tick + (state.selStudent === key ? ' sel' : '') + '" data-student="' + key + '">' +
          '<span>' + n + '번' + (m.names[n] ? ' ' + h(m.names[n]) : '') + '</span><span class="cnts">' + countBadges(cnt, lv) + '</span></button>';
      }
    });
    $('#studentList').innerHTML = html || '<p class="muted pad">불러온 기록이 없습니다.</p>';
  }

  function itemKey(r) {
    if (r.area === '세특') return '세특|' + r.subject;
    if (r.area === '동아리') return '동아리|' + r.subject;
    return r.area;
  }
  // 반별 하위 분류 키: "자율@2-2" (자율·자치활동, 진로활동, 행동특성 및 종합의견)
  var CLASS_SPLIT_AREAS = { '자율': true, '진로': true, '행특': true, '영재': true };
  function splitItemKey(key) {
    var at = key.indexOf('@');
    return at < 0 ? { base: key, cls: '' } : { base: key.slice(0, at), cls: key.slice(at + 1) };
  }
  function classLabel(ck) { var p = ck.split('-'); return p[0] + '학년 ' + p[1] + '반'; }
  function itemTitle(key) {
    var sk = splitItemKey(key);
    if (sk.cls) return itemTitle(sk.base) + ' · ' + classLabel(sk.cls);
    var p = key.split('|');
    if (p[0] === '세특') return p[1];
    if (p[0] === '동아리') return p[1];
    return SR.AREA_LABEL[p[0]] || p[0];
  }

  function renderItemList() {
    var lv = levels();
    var cls = $('#fClass').value;
    var groups = {};
    state.records.forEach(function (r) {
      if (cls && r.grade + '-' + r.cls !== cls) return;
      var k = itemKey(r);
      var g = groups[k] = groups[k] || { key: k, area: r.area, n: {}, cnt: { error: 0, warn: 0, info: 0 }, byClass: {} };
      g.n[SR.studentKey(r)] = true;
      var ck = r.grade + '-' + r.cls;
      var sub = g.byClass[ck] = g.byClass[ck] || { n: {}, cnt: { error: 0, warn: 0, info: 0 } };
      sub.n[SR.studentKey(r)] = true;
      state.results[r.id].issues.forEach(function (i) { g.cnt[i.level]++; sub.cnt[i.level]++; });
    });
    var sections = [['자율', '창의적 체험활동'], ['동아리', '동아리활동(동아리별)'], ['세특', '과목별 세부능력 및 특기사항'], ['행특', '행동특성 및 종합의견'], ['영재', '영재교육 기록사항']];
    var html = '';
    sections.forEach(function (sec) {
      var keys = Object.keys(groups).filter(function (k) {
        var a = groups[k].area;
        return sec[0] === '자율' ? (a === '자율' || a === '진로') : a === sec[0];
      }).sort(function (a, b) { return itemTitle(a).localeCompare(itemTitle(b), 'ko'); });
      if (!keys.length) return;
      html += '<div class="list-group">' + h(sec[1]) + '</div>';
      keys.forEach(function (k) {
        var g = groups[k];
        var gtick = lv.error && g.cnt.error ? ' has-error' : lv.warn && g.cnt.warn ? ' has-warn' : '';
        html += '<button type="button" class="list-item' + gtick + (state.selItem === k ? ' sel' : '') + '" data-item="' + h(k) + '">' +
          '<span>' + h(itemTitle(k)) + ' <small class="muted">' + Object.keys(g.n).length + '명</small></span><span class="cnts">' + countBadges(g.cnt, lv) + '</span></button>';
        if (CLASS_SPLIT_AREAS[k]) {
          Object.keys(g.byClass).sort(function (a, b) {
            var x = a.split('-').map(Number), y = b.split('-').map(Number); return x[0] - y[0] || x[1] - y[1];
          }).forEach(function (ck) {
            var sub = g.byClass[ck], sk = k + '@' + ck;
            var stick = lv.error && sub.cnt.error ? ' has-error' : lv.warn && sub.cnt.warn ? ' has-warn' : '';
            html += '<button type="button" class="list-item sub' + stick + (state.selItem === sk ? ' sel' : '') + '" data-item="' + h(sk) + '">' +
              '<span>' + h(classLabel(ck)) + ' <small class="muted">' + Object.keys(sub.n).length + '명</small></span><span class="cnts">' + countBadges(sub.cnt, lv) + '</span></button>';
          });
        }
      });
    });
    $('#itemList').innerHTML = html || '<p class="muted pad">불러온 기록이 없습니다.</p>';
  }

  function renderDetail(container, recs, heading) {
    var lv = levels();
    var shown = sortRecords(recs).filter(function (r) { return recordPasses(r, lv); });
    state.visibleIds = shown.map(function (r) { return r.id; });
    var hidden = recs.length - shown.length;
    container.innerHTML = '<div class="detail-head"><h3>' + h(heading) + '</h3><span class="muted small">' + shown.length + '건 표시' +
      (hidden ? ' · ' + hidden + '건은 보기 조건에 따라 숨김' : '') + '</span></div>' +
      (shown.length ? shown.map(function (r) {
        return SR.renderCard(r, state.results[r.id], { levels: lv, checkbox: true, checked: state.checked.has(r.id), review: true });
      }).join('') : '<p class="muted pad">조건에 맞는 항목이 없습니다. (왼쪽의 "문제가 있는 항목만 보기"를 끄면 모두 보입니다)</p>');
  }

  function renderStudentDetail() {
    if (!state.selStudent) { $('#studentDetail').innerHTML = '<p class="muted pad">왼쪽에서 학생을 고르세요.</p>'; state.visibleIds = []; return; }
    var recs = state.records.filter(function (r) { return SR.studentKey(r) === state.selStudent; });
    var p = state.selStudent.split('-');
    renderDetail($('#studentDetail'), recs, p[0] + '학년 ' + p[1] + '반 ' + p[2] + '번' + (recs[0] && recs[0].name ? ' ' + recs[0].name : ''));
  }

  function renderItemDetail() {
    if (!state.selItem) { $('#itemDetail').innerHTML = '<p class="muted pad">왼쪽에서 항목(영역·과목·동아리)을 고르세요.</p>'; state.visibleIds = []; return; }
    var cls = $('#fClass').value;
    var sk = splitItemKey(state.selItem);
    var recs = state.records.filter(function (r) {
      var rc = r.grade + '-' + r.cls;
      return itemKey(r) === sk.base && (!sk.cls || rc === sk.cls) && (!cls || rc === cls);
    });
    renderDetail($('#itemDetail'), recs, itemTitle(state.selItem));
  }

  function renderRatio() {
    var el = $('#ratioView');
    var r = SR.seteukRatio(state.records, rosters(), state.C);
    if (!r.rows.length) { el.innerHTML = '<p class="muted">세특 엑셀을 불러오면 과목·학기별 입력 비율이 표시됩니다.</p>'; return; }
    var ro = rosters();
    var noRoster = Object.keys(ro).filter(function (k) { return !ro[k].hasRoster; });
    el.innerHTML = '<h3>세특 입력 비율 (학기마다 학년 전체 학생 수의 ' + r.ratio + '% 이상)</h3>' +
      '<p class="muted small">기준 학생 수: <b>' + r.total + '명</b> ' + (r.manual ? '(설정에서 직접 입력)' : '(불러온 반의 명렬 합계, 결번 제외)') +
      ' · 필요 인원: <b>' + Math.ceil(r.total * r.ratio / 100) + '명 이상</b>. 학년 전체 반을 불러오지 않았다면 [설정]에서 학년 전체 학생 수를 입력하세요.</p>' +
      (noRoster.length ? '<p class="warnbox">다음 반은 창체·행특 파일이 없어 인원을 알 수 없습니다: ' + h(noRoster.join(', ')) + ' — 그 반 파일을 함께 불러오거나 학년 전체 학생 수를 입력하세요.</p>' : '') +
      '<table class="ratio"><thead><tr><th>과목</th><th>학기</th><th>입력 학생</th><th>비율</th><th>판정</th><th>반별 입력 수</th></tr></thead><tbody>' +
      r.rows.map(function (row) {
        return '<tr class="' + (row.ok === false ? 'bad' : '') + '"><td>' + h(row.subject) + '</td><td>' + h(row.semester) + '</td><td>' + row.count + '명</td>' +
          '<td>' + row.pct.toFixed(1) + '%</td><td>' + (row.ok === null ? '-' : row.ok ? '<span class="badge b-ok">충족</span>' : '<span class="badge b-error">부족 ' + (row.need - row.count) + '명</span>') + '</td>' +
          '<td class="small">' + row.byClass.map(function (c) { return h(c.cls) + '반 ' + c.n; }).join(' · ') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function renderAll() {
    updateCheckedCount();
    if (state.tab === 'student') { renderStudentList(); renderStudentDetail(); }
    else if (state.tab === 'item') { renderItemList(); renderItemDetail(); }
    else if (state.tab === 'ratio') renderRatio();
    else if (state.tab === 'settings') SR.renderSettings($('#settingsView'), state.S, onSettingsSave);
    $('#toolbar').style.display = (state.tab === 'student' || state.tab === 'item') ? '' : 'none';
  }

  function onSettingsSave(S, msg) {
    state.S = S;
    SR.saveSettings(S);
    state.C = SR.compileSettings(S);
    rebuild();
    toast(msg);
  }

  function updateCheckedCount() {
    $('#checkedCount').textContent = '체크한 항목 ' + state.checked.size + '개';
    var ex = $('#btnExport'), c = ex.querySelector('.count');
    if (c.textContent !== String(state.checked.size)) {
      c.textContent = state.checked.size;
      ex.classList.remove('bump'); void ex.offsetWidth; ex.classList.add('bump');
    }
    ex.setAttribute('aria-disabled', state.checked.size ? 'false' : 'true');
  }

  /* ---------------- 내보내기 ---------------- */
  function exportChecked() {
    if (!state.checked.size) { toast('먼저 내보낼 항목을 체크하세요.'); return; }
    var recs = sortRecords(state.records.filter(function (r) { return state.checked.has(r.id); }));
    var items = recs.map(function (r) { return { rec: r, res: state.results[r.id] }; });
    var labels = {};
    recs.forEach(function (r) { labels[r.area === '세특' ? r.subject : r.area === '동아리' ? '동아리 ' + r.subject : SR.AREA_LABEL[r.area]] = true; });
    var names = Object.keys(labels);
    var classes = {};
    recs.forEach(function (r) { classes[r.grade + '-' + r.cls] = true; });
    var clsTxt = Object.keys(classes).sort().join(', ');
    var title = '생기부 점검 결과 - ' + (names.length <= 2 ? names.join(', ') : names.slice(0, 2).join(', ') + ' 외 ' + (names.length - 2) + '개') + ' (' + clsTxt + ')';
    var html = SR.buildExportHtml(items, { levels: levels(), title: title });
    var d = new Date();
    var stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    var fname = ('생기부점검_' + (names.length === 1 ? names[0] : names.length + '개항목') + '_' + clsTxt + '_' + stamp + '.html').replace(/[\\\/:*?"<>|]/g, '_');
    SR.downloadFile(fname, html);
    toast(items.length + '개 항목을 내보냈습니다.');
  }

  /* ---------------- 이벤트 ---------------- */
  function bind() {
    var dz = $('#dropzone');
    $('#fileInput').addEventListener('change', function (e) { addFiles(e.target.files); e.target.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('over'); }); });
    dz.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });
    // 창 밖으로 떨어뜨려도 브라우저가 파일을 열지 않도록
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    $('#fileList').addEventListener('click', function (e) {
      var b = e.target.closest('[data-rm]');
      if (!b) return;
      state.files.splice(parseInt(b.getAttribute('data-rm'), 10), 1);
      rebuild();
    });
    $('#btnClear').addEventListener('click', function () {
      if (state.files.length && !confirm('불러온 파일과 점검 결과를 모두 지울까요?')) return;
      state.files = []; state.checked.clear(); state.selStudent = null; state.selItem = null;
      rebuild();
    });

    ['#fClass', '#fOnlyIssues'].forEach(function (s) { $(s).addEventListener('change', renderAll); });
    ['#fError', '#fWarn', '#fInfo'].forEach(function (s) { $(s).addEventListener('change', function () { renderSummary(); renderAll(); }); });
    var t; $('#fSearch').addEventListener('input', function () { clearTimeout(t); t = setTimeout(renderAll, 200); });

    document.querySelectorAll('.tab').forEach(function (b) {
      b.addEventListener('click', function () {
        state.tab = b.getAttribute('data-tab');
        document.querySelectorAll('.tab').forEach(function (x) { x.classList.toggle('active', x === b); });
        document.querySelectorAll('.tabpane').forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + state.tab); });
        renderAll();
      });
    });

    $('#studentList').addEventListener('click', function (e) {
      var b = e.target.closest('[data-student]'); if (!b) return;
      state.selStudent = b.getAttribute('data-student'); renderStudentList(); renderStudentDetail();
    });
    $('#itemList').addEventListener('click', function (e) {
      var b = e.target.closest('[data-item]'); if (!b) return;
      state.selItem = b.getAttribute('data-item'); renderItemList(); renderItemDetail();
    });

    document.querySelector('.content').addEventListener('click', function (e) {
      var rv = e.target.closest('button.rev');
      if (rv) {
        // 토글: 누르면 검토 완료(회색 + 도장), 다시 누르면 취소. 지적은 사라지지 않고 제자리에 남음
        var key = rv.getAttribute('data-rev'), on = rv.getAttribute('aria-pressed') !== 'true';
        setReviewed(key, on);
        var nb = document.querySelector('.content button.rev[data-rev="' + key + '"]');
        if (nb) { var nli = nb.closest('li'); if (nli) nli.classList.add(on ? 'stamp-in' : 'stamp-out'); nb.focus({ preventScroll: true }); }
        return;
      }
      var c = e.target.closest('button.copy');
      if (c) {
        var rec = state.records.find(function (r) { return r.id === c.getAttribute('data-id'); });
        if (rec) copyText(c.getAttribute('data-copy') === 'orig' ? rec.text : state.results[rec.id].fixed);
      }
    });
    document.querySelector('.content').addEventListener('change', function (e) {
      var p = e.target.closest('input.pick');
      if (!p) return;
      var id = p.getAttribute('data-id');
      if (p.checked) state.checked.add(id); else state.checked.delete(id);
      updateCheckedCount();
    });

    $('#btnCheckVisible').addEventListener('click', function () { state.visibleIds.forEach(function (id) { state.checked.add(id); }); renderAll(); });
    $('#btnCheckVisibleIssues').addEventListener('click', function () {
      state.visibleIds.forEach(function (id) {
        var c = state.results[id].count; if (c.error || c.warn) state.checked.add(id);
      });
      renderAll();
    });
    $('#btnUncheckAll').addEventListener('click', function () { state.checked.clear(); renderAll(); });
    $('#btnExport').addEventListener('click', exportChecked);
    $('#summary').addEventListener('click', function (e) {
      var seg = e.target.closest('.seg[data-lv]');
      if (seg) {
        var box = $({ error: '#fError', warn: '#fWarn', info: '#fInfo' }[seg.getAttribute('data-lv')]);
        box.checked = !box.checked;
        box.dispatchEvent(new Event('change'));
        return;
      }
      if (!e.target.closest('#btnResetReview')) return;
      if (!confirm('이 PC에 저장된 검토 완료 표시를 모두 지울까요? 숨겼던 지적이 다시 나타납니다.')) return;
      state.reviewed.clear(); saveReviewed(); deriveResults(); renderSummary(); renderAll();
    });
  }

  bind();
  renderAll();
  // 점검 스크립트에서 디버깅용으로 접근할 수 있게 (외부로 보내지 않음)
  SR._state = state;
  SR._addFiles = addFiles;
})();
