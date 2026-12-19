/* ui.js
 * 화면 반응만 담당 (점검 결과에는 영향 없음)
 *  - 글씨 크기 슬라이더 (이 PC 브라우저에 기억)
 *  - 버튼을 누른 자리에서 퍼지는 물결, 복사 완료 표시
 *  - 탭 아래 밑줄이 고른 탭으로 미끄러짐
 *  - 지적 목록과 글 속 표시를 서로 연결 (올리면 함께 밝아지고, 누르면 그 자리로 이동)
 */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- 글씨 크기 ---------- */
  var UI_KEY = 'sr-ui-v1';
  var slider = $('#fontScale'), out = $('#fsOut');
  function loadUi() { try { return JSON.parse(localStorage.getItem(UI_KEY) || '{}'); } catch (e) { return {}; } }
  function applyScale(pct, save) {
    pct = Math.max(+slider.min, Math.min(+slider.max, Math.round(pct / 5) * 5));
    slider.value = pct;
    document.documentElement.style.setProperty('--scale', pct / 100);
    out.textContent = pct + '%';
    slider.setAttribute('aria-valuetext', pct + '%');
    slider.style.setProperty('--p', ((pct - slider.min) / (slider.max - slider.min) * 100) + '%');
    moveInk();
    if (save) { var u = loadUi(); u.scale = pct; try { localStorage.setItem(UI_KEY, JSON.stringify(u)); } catch (e) { /* 저장 실패는 무시 */ } }
  }
  slider.addEventListener('input', function () { applyScale(+slider.value, true); });
  document.querySelectorAll('.fs-step').forEach(function (b) {
    b.addEventListener('click', function () { applyScale(+slider.value + 5 * +b.getAttribute('data-step'), true); });
  });
  // Ctrl + 휠 대신 쓸 수 있게 단축키: Alt + = / Alt + -
  window.addEventListener('keydown', function (e) {
    if (!e.altKey) return;
    if (e.key === '=' || e.key === '+') { applyScale(+slider.value + 5, true); e.preventDefault(); }
    if (e.key === '-') { applyScale(+slider.value - 5, true); e.preventDefault(); }
  });

  /* ---------- 탭 밑줄 ---------- */
  var tabs = $('.tabs');
  var ink = document.createElement('span');
  ink.className = 'tab-ink';
  tabs.appendChild(ink);
  function moveInk() {
    var a = tabs.querySelector('.tab.active');
    if (!a) return;
    ink.style.width = a.offsetWidth + 'px';
    ink.style.transform = 'translateX(' + a.offsetLeft + 'px)';
  }
  tabs.addEventListener('click', function (e) { if (e.target.closest('.tab')) requestAnimationFrame(moveInk); });
  window.addEventListener('resize', moveInk);

  /* ---------- 물결 ---------- */
  var RIPPLE = 'button.primary,button.ghost,button.small,button.copy,.btnlike,.seg,.fs-step,.tab';
  document.addEventListener('pointerdown', function (e) {
    if (reduce || e.button !== 0) return;
    var b = e.target.closest(RIPPLE);
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    var r = b.getBoundingClientRect();
    var d = Math.max(r.width, r.height) * 2.2;
    var s = document.createElement('span');
    s.className = 'ripple';
    s.style.width = s.style.height = d + 'px';
    s.style.left = (e.clientX - r.left - d / 2) + 'px';
    s.style.top = (e.clientY - r.top - d / 2) + 'px';
    b.appendChild(s);
    setTimeout(function () { s.remove(); }, 600);
  });

  /* ---------- 복사 완료 표시 ---------- */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button.copy');
    if (!b) return;
    if (!b.dataset.label) b.dataset.label = b.textContent;
    b.textContent = '복사됨';
    b.classList.add('copied');
    clearTimeout(b._t);
    b._t = setTimeout(function () { b.textContent = b.dataset.label; b.classList.remove('copied'); }, 1500);
  });

  /* ---------- 지적 목록 ↔ 글 속 표시 ---------- */
  function marksFor(card, idx) {
    return Array.prototype.filter.call(card.querySelectorAll('.text.marked mark[data-i]'), function (m) {
      return m.getAttribute('data-i').split(',').indexOf(idx) >= 0;
    });
  }
  function clearHot(card) { card.querySelectorAll('.hot').forEach(function (x) { x.classList.remove('hot'); }); }
  var content = $('.content');
  content.addEventListener('mouseover', function (e) {
    var card = e.target.closest('.card');
    if (!card) return;
    var li = e.target.closest('.issues li[data-idx]');
    var mk = e.target.closest('mark[data-i]');
    if (!li && !mk) return;
    clearHot(card);
    if (li) {
      li.classList.add('hot');
      marksFor(card, li.getAttribute('data-idx')).forEach(function (m) { m.classList.add('hot'); });
    } else {
      mk.classList.add('hot');
      mk.getAttribute('data-i').split(',').forEach(function (i) {
        var l = card.querySelector('.issues li[data-idx="' + i + '"]');
        if (l) l.classList.add('hot');
      });
    }
  });
  content.addEventListener('mouseout', function (e) {
    var card = e.target.closest('.card');
    if (card && !card.contains(e.relatedTarget)) clearHot(card);
    else if (card && !(e.relatedTarget && e.relatedTarget.closest('.issues li[data-idx], mark[data-i]'))) clearHot(card);
  });
  content.addEventListener('click', function (e) {
    if (e.target.closest('button, a, input, details')) return;
    var li = e.target.closest('.issues li.linkable');
    if (!li) return;
    var ms = marksFor(li.closest('.card'), li.getAttribute('data-idx'));
    if (!ms.length) return;
    ms[0].scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    ms.forEach(function (m) { m.classList.remove('pulse'); void m.offsetWidth; m.classList.add('pulse'); });
  });

  applyScale(loadUi().scale || 100, false);
  requestAnimationFrame(moveInk);
})();
