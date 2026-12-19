/* export.js
 * 체크한 카드만 모아 하나짜리 HTML 파일로 저장합니다(담당 선생님께 나눠 주는 용도).
 * 만든 파일도 외부 통신이 막혀 있고, 이 PC에서 바로 내려받기만 합니다(업로드 없음).
 */
(function () {
  'use strict';
  var SR = (window.SR = window.SR || {});

  var CSS = [
    'body{font-family:"Malgun Gothic","맑은 고딕","Apple SD Gothic Neo",sans-serif;margin:0;background:#f4f5f7;color:#1f2328;line-height:1.6}',
    '.wrap{max-width:980px;margin:0 auto;padding:24px 18px 60px}',
    'h1{font-size:22px;margin:0 0 4px}.meta{color:#666;font-size:13px;margin-bottom:16px}',
    '.notice{background:#fff8e1;border:1px solid #f1d58a;border-radius:8px;padding:10px 14px;font-size:13px;margin-bottom:18px}',
    '.card{background:#fff;border:1px solid #d9dce1;border-left:5px solid #9aa3ad;border-radius:8px;margin:0 0 16px;overflow:hidden;page-break-inside:avoid}',
    '.card.lvl-error{border-left-color:#d93636}.card.lvl-warn{border-left-color:#e3a008}.card.lvl-info{border-left-color:#3b82f6}',
    '.card-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 14px;background:#fafbfc;border-bottom:1px solid #eceef1}',
    '.who{font-weight:700}.what{color:#444}.spacer{flex:1}.tag{background:#eef;border-radius:4px;padding:0 5px;color:#447}',
    '.badge{display:inline-block;font-size:12px;border-radius:10px;padding:1px 8px;font-weight:600;white-space:nowrap}',
    '.b-error{background:#fde2e2;color:#b42318}.b-warn{background:#fef3c7;color:#92400e}.b-info{background:#dbeafe;color:#1e40af}',
    '.bytes{font-size:12px;color:#555;background:#f0f1f3;border-radius:10px;padding:1px 8px}.bytes.over{background:#fde2e2;color:#b42318;font-weight:700}',
    '.card-body{padding:12px 14px}.clubhead{font-size:13px;color:#555;margin-bottom:4px}',
    '.text{white-space:normal;word-break:keep-all;overflow-wrap:anywhere;background:#fcfcfd;border:1px solid #eceef1;border-radius:6px;padding:10px 12px}',
    'mark{border-radius:3px;padding:0 1px}.m-error{background:#fecaca;box-shadow:inset 0 -2px #dc2626}.m-warn{background:#fde68a;box-shadow:inset 0 -2px #d97706}.m-info{background:#dbeafe;box-shadow:inset 0 -2px #3b82f6}',
    '.nl-mark{color:#9aa3ad;font-size:11px;margin-left:2px}',
    '.issues{margin:10px 0;padding-left:22px}.issues li{margin:6px 0}.rname{font-weight:600;margin:0 6px}.rname small{color:#888;font-weight:400}',
    '.imsg{font-size:14px;color:#333}.imsg q{color:#b42318}',
    '.fix{display:inline-block;font-size:13px;margin-top:2px;background:#f3f4f6;border-radius:4px;padding:0 6px}',
    'del{color:#b42318}ins{color:#047857;background:#d1fae5;text-decoration:none;border-radius:3px}',
    '.delmark{color:#b42318;font-size:11px}.ok-line{color:#047857;font-size:14px;margin:8px 0}',
    '.fixed-wrap{margin-top:8px}.fixed-head{display:flex;align-items:center;gap:6px;margin-bottom:4px}.muted{color:#777}',
    'button{font:inherit;font-size:13px;border:1px solid #2563eb;background:#2563eb;color:#fff;border-radius:6px;padding:3px 10px;cursor:pointer}',
    'button.ghost{background:#fff;color:#2563eb}textarea.src{position:absolute;left:-9999px}',
    '.toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#111;color:#fff;padding:8px 16px;border-radius:20px;font-size:14px}',
    '.meta .progress{font-weight:700;color:#047857;margin-left:6px}',
    '.issues li{position:relative}',
    'button.rev{margin-left:6px;padding:1px 10px 1px 7px;font-size:12px;background:#fff;color:#047857;border-color:#047857;border-radius:12px;vertical-align:middle;transition:background-color .15s}',
    'button.rev:hover{background:#ecfdf5}button.rev:focus-visible{outline:2px solid #047857;outline-offset:2px}',
    '.rev-check{display:inline-grid;place-items:center;width:1.05em;height:1.05em;border-radius:3px;border:1.5px solid currentColor;margin-right:4px;line-height:1;vertical-align:-2px}',
    'button.rev[aria-pressed="true"]{background:#047857;color:#fff}',
    'button.rev[aria-pressed="true"] .rev-check{background:#fff;color:#047857;border-color:#fff}',
    'button.rev[aria-pressed="true"] .rev-check::after{content:"✓";font-weight:900}',
    '.issues li.is-reviewed{padding-right:110px}',
    '.issues li.is-reviewed>:not(.rev){filter:grayscale(1);opacity:.55}',
    '.issues li.is-reviewed .imsg,.issues li.is-reviewed .rname{text-decoration:line-through;text-decoration-color:rgba(0,0,0,.35)}',
    '.issues li.is-reviewed::after{content:"검토 완료";position:absolute;right:8px;top:50%;font-weight:900;font-size:14px;color:#047857;border:2px solid #047857;border-radius:4px;padding:0 6px;background:rgba(255,255,255,.85);transform:translateY(-50%) rotate(-8deg);pointer-events:none}',
    '.issues li.stamp-in::after{animation:stamp .3s ease-out}',
    '@keyframes stamp{from{transform:translateY(-50%) rotate(-8deg) scale(2.2);opacity:0}}',
    '.card.all-done{border-left-color:#9ca3af}.card.all-done .card-head{background:#f3f4f6}',
    '.card.all-done .card-head .who::after{content:" ✓ 모두 검토 완료";color:#047857;font-size:13px}',
    '@media (prefers-reduced-motion:reduce){.issues li.stamp-in::after{animation:none}}',
    '@media print{button.rev{display:inline-block!important;border:1px solid #047857}}',
    '@media print{body{background:#fff}button{display:none}.card{border-color:#999}}'
  ].join('\n');

  var SCRIPT = [
    '(function(){',
    'function toast(m){var t=document.getElementById("toast");t.textContent=m;t.hidden=false;clearTimeout(t._h);t._h=setTimeout(function(){t.hidden=true},1600)}',
    'function copy(text){',
    ' if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(text).then(function(){toast("복사했습니다. 나이스 입력칸에 붙여 넣으세요.")},function(){fallback(text)})}else{fallback(text)}}',
    'function fallback(text){var ta=document.createElement("textarea");ta.value=text;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy");toast("복사했습니다. 나이스 입력칸에 붙여 넣으세요.")}catch(e){toast("복사 실패: 직접 선택해 복사하세요")}document.body.removeChild(ta)}',
    // 검토 완료 체크리스트: 받은 선생님이 고친 항목을 표시. 이 브라우저(이 PC)에만 저장됨
    'var KEY="sr-export-chk-"+document.documentElement.getAttribute("data-export-id");',
    'var btns=[].slice.call(document.querySelectorAll("button[data-chk]"));',
    'var saved={};try{saved=JSON.parse(localStorage.getItem(KEY)||"{}")}catch(e){}',
    'function save(){var o={};btns.forEach(function(b,i){if(b.getAttribute("aria-pressed")==="true")o[i]=1});try{localStorage.setItem(KEY,JSON.stringify(o))}catch(e){}}',
    'function setOn(b,on){b.setAttribute("aria-pressed",on?"true":"false");b.title=on?"검토 완료로 표시됨 — 다시 누르면 취소":"고친 뒤 눌러 체크 — 다시 누르면 취소";var li=b.closest("li");if(li)li.classList.toggle("is-reviewed",on)}',
    'function refresh(){var done=0;btns.forEach(function(b){if(b.getAttribute("aria-pressed")==="true")done++});var p=document.getElementById("progress");if(p)p.textContent="검토 완료 "+done+" / "+btns.length;',
    ' [].forEach.call(document.querySelectorAll(".card"),function(c){var bs=c.querySelectorAll("button[data-chk]");if(!bs.length)return;var all=[].every.call(bs,function(b){return b.getAttribute("aria-pressed")==="true"});c.classList.toggle("all-done",all)})}',
    'btns.forEach(function(b,i){if(saved[i])setOn(b,true)});refresh();',
    'document.addEventListener("click",function(e){var b=e.target.closest("button[data-chk]");if(!b)return;var on=b.getAttribute("aria-pressed")!=="true";setOn(b,on);var li=b.closest("li");if(li){li.classList.remove("stamp-in");if(on){void li.offsetWidth;li.classList.add("stamp-in")}}save();refresh()});',
    'document.addEventListener("click",function(e){var b=e.target.closest("button[data-copy]");if(!b)return;var src=document.getElementById(b.getAttribute("data-src"));if(src)copy(src.value)});',
    '})();'
  ].join('\n');

  SR.buildExportHtml = function (items, opts) {
    var h = SR.h;
    var now = new Date();
    var dateStr = now.getFullYear() + '.' + String(now.getMonth() + 1).padStart(2, '0') + '.' + String(now.getDate()).padStart(2, '0') + '.';
    var total = { error: 0, warn: 0, info: 0 };
    var lv = opts.levels;
    var cards = items.map(function (x, n) {
      var rec = x.rec, res = x.res;
      ['error', 'warn', 'info'].forEach(function (l) { if (!lv || lv[l]) total[l] += res.count[l]; });
      var cardHtml = SR.renderCard(rec, res, { levels: lv, checkbox: false, checklist: true });
      // 복사 버튼이 읽을 원문/수정본을 숨김 textarea로 넣음
      var fid = 'src-f-' + n, oid = 'src-o-' + n;
      cardHtml = cardHtml
        .replace(/data-copy="fixed" data-id="[^"]*"/, 'data-copy="fixed" data-src="' + fid + '"')
        .replace(/data-copy="orig" data-id="[^"]*"/, 'data-copy="orig" data-src="' + oid + '"');
      return cardHtml + '<textarea class="src" id="' + fid + '" readonly>' + h(res.fixed) + '</textarea>' +
        '<textarea class="src" id="' + oid + '" readonly>' + h(rec.text) + '</textarea>';
    }).join('\n');

    var title = opts.title || '생기부 점검 결과';
    var exportId = now.getTime().toString(36) + Math.random().toString(36).slice(2, 8);
    return '<!DOCTYPE html>\n<html lang="ko" data-export-id="' + exportId + '"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; connect-src \'none\'; form-action \'none\'">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1"><title>' + h(title) + '</title><style>' + CSS + '</style></head><body><div class="wrap">' +
      '<h1>' + h(title) + '</h1>' +
      '<div class="meta">점검일 ' + dateStr + ' · 항목 ' + items.length + '개 · ' +
      '<span class="badge b-error">오류 ' + total.error + '</span> <span class="badge b-warn">확인 필요 ' + total.warn + '</span>' +
      (lv && lv.info ? ' <span class="badge b-info">참고 ' + total.info + '</span>' : '') + ' <span class="progress" id="progress"></span></div>' +
      '<div class="notice">색으로 표시된 부분에 마우스를 올리면 오류 원인이 보입니다. <b>수정본 복사</b>를 누르면 줄바꿈까지 복원된 글이 복사되어 나이스에 바로 붙여 넣을 수 있습니다. ' +
      '자동으로 고칠 수 없는 부분(금지어, 문장 종결 등)은 직접 고쳐 주세요. 고친 항목은 <b>검토 완료</b>를 눌러 체크해 두면 이 PC의 브라우저에 기억됩니다(다시 누르면 취소). 이 파일에는 학생 정보가 들어 있으니 관리에 유의해 주세요.</div>' +
      cards + '<div id="toast" class="toast" hidden></div></div><script>' + SCRIPT + '<\/script></body></html>';
  };

  SR.downloadFile = function (name, content) {
    var blob = new Blob([content], { type: 'text/html;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
  };
})();
