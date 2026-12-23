/* ==========================================================================
   창립총회 공고 팝업 · 상단 배너 (irangcoop.kr)
   --------------------------------------------------------------------------
   ▶ 공고 내용(공고일·일시·장소)을 바꿀 때는 아래 NOTICE_CONFIG 한 곳만 수정하면
     팝업과 상단 배너의 [data-notice-field] 자리에 모두 자동으로 반영됩니다.
   ========================================================================== */
var NOTICE_CONFIG = {
  noticeDate: '2026. 12. 22.',                               // 공고일
  meetingDate: '2026. 12. 30 (수요일) 오후 14시~15시',        // 창립총회 일시
  meetingPlace: '경기도 광명시 오리로 645, 마주센터 3층 회의룸'  // 창립총회 장소
};

(function () {
  'use strict';

  // '오늘 하루 보지 않기' 만료 날짜(YYYY-MM-DD)만 저장하는 키
  var STORAGE_KEY = 'irangFoundingNoticeHiddenUntil';

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function toDateKey(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayKey() { return toDateKey(new Date()); }
  function tomorrowKey() { var d = new Date(); d.setDate(d.getDate() + 1); return toDateKey(d); }

  function readHiddenUntil() {
    try { return window.localStorage.getItem(STORAGE_KEY) || ''; } catch (e) { return ''; }
  }
  function writeHiddenUntil(value) {
    try {
      if (value) window.localStorage.setItem(STORAGE_KEY, value);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch (e) { /* 저장소를 사용할 수 없는 환경에서는 그대로 진행 */ }
  }
  // 저장된 만료 날짜가 오늘보다 뒤면 오늘 하루는 팝업을 띄우지 않는다.
  function isHiddenToday() {
    var until = readHiddenUntil();
    return !!until && todayKey() < until;
  }

  // NOTICE_CONFIG 값을 HTML의 data-notice-field 자리에 반영
  function applyConfig() {
    var fields = document.querySelectorAll('[data-notice-field]');
    for (var i = 0; i < fields.length; i++) {
      var key = fields[i].getAttribute('data-notice-field');
      if (Object.prototype.hasOwnProperty.call(NOTICE_CONFIG, key) && NOTICE_CONFIG[key]) {
        fields[i].textContent = NOTICE_CONFIG[key];
      }
    }
  }

  var modal, dialog, bodyBox, lightbox, hideToday;
  var originalToggle, originalPanel, originalLabel;
  var lastFocused = null;

  function openNotice(source) {
    if (!modal) return;
    lastFocused = source || document.activeElement;

    // 팝업을 열 때는 항상 본문 처음부터, 원본 이미지는 접힌 상태로 시작
    if (bodyBox) bodyBox.scrollTop = 0;
    if (originalPanel && originalToggle) {
      originalPanel.hidden = true;
      originalToggle.setAttribute('aria-expanded', 'false');
      if (originalLabel) originalLabel.textContent = '원본 공고문 이미지 보기';
    }
    if (hideToday) hideToday.checked = isHiddenToday();

    modal.hidden = false;
    document.body.classList.add('notice-modal-open');
    var closeBtn = modal.querySelector('.notice-modal-x');
    if (closeBtn) { try { closeBtn.focus({ preventScroll: true }); } catch (e) { closeBtn.focus(); } }
  }

  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    document.body.classList.remove('notice-lightbox-open');
  }

  function closeNotice() {
    if (!modal || modal.hidden) return;
    if (hideToday && hideToday.checked) writeHiddenUntil(tomorrowKey());
    closeLightbox();
    modal.hidden = true;
    document.body.classList.remove('notice-modal-open');
    if (lastFocused && typeof lastFocused.focus === 'function') {
      try { lastFocused.focus({ preventScroll: true }); } catch (e) { /* noop */ }
    }
  }

  function openLightbox() {
    if (!lightbox) return;
    lightbox.hidden = false;
    document.body.classList.add('notice-lightbox-open');
    var closeBtn = document.getElementById('noticeLightboxClose');
    if (closeBtn) closeBtn.focus();
  }

  function init() {
    applyConfig();

    modal = document.getElementById('foundingNoticeModal');
    if (!modal) return;
    bodyBox = document.getElementById('foundingNoticeBody');
    lightbox = document.getElementById('noticeLightbox');
    hideToday = document.getElementById('noticeHideToday');
    originalToggle = document.getElementById('noticeOriginalToggle');
    originalPanel = document.getElementById('noticeOriginalPanel');
    originalLabel = originalToggle ? originalToggle.querySelector('.notice-original-toggle-label') : null;

    // 닫기: 배경·X 버튼·'닫기' 버튼
    var closeEls = modal.querySelectorAll('[data-notice-close]');
    for (var i = 0; i < closeEls.length; i++) {
      closeEls[i].addEventListener('click', closeNotice);
    }

    // 다시 열기: 상단 배너 · 푸터의 '창립총회 공고 보기' 등
    var openEls = document.querySelectorAll('[data-notice-open]');
    for (var j = 0; j < openEls.length; j++) {
      openEls[j].addEventListener('click', function (e) {
        e.preventDefault();
        openNotice(this);
      });
    }

    // '오늘 하루 보지 않기' 체크 시 오늘 자정까지(내일 날짜를 만료일로) 숨김
    if (hideToday) {
      hideToday.addEventListener('change', function () {
        if (hideToday.checked) writeHiddenUntil(tomorrowKey());
        else writeHiddenUntil('');
      });
    }

    // 원본 공고문 이미지 보기/접기
    if (originalToggle && originalPanel) {
      originalToggle.addEventListener('click', function () {
        var expanded = originalToggle.getAttribute('aria-expanded') === 'true';
        originalToggle.setAttribute('aria-expanded', String(!expanded));
        originalPanel.hidden = expanded;
        if (originalLabel) originalLabel.textContent = expanded ? '원본 공고문 이미지 보기' : '원본 공고문 이미지 접기';
        if (!expanded && typeof originalPanel.scrollIntoView === 'function') {
          window.setTimeout(function () {
            try { originalPanel.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { originalPanel.scrollIntoView(); }
          }, 60);
        }
      });
    }

    // 원본 이미지 클릭 → 확대 보기
    var zoomBtn = document.getElementById('noticeOriginalZoom');
    if (zoomBtn) zoomBtn.addEventListener('click', openLightbox);
    var lightboxClose = document.getElementById('noticeLightboxClose');
    if (lightboxClose) lightboxClose.addEventListener('click', closeLightbox);
    if (lightbox) {
      lightbox.addEventListener('click', function (e) {
        if (e.target === lightbox) closeLightbox();
      });
    }

    // ESC: 확대 이미지 → 공고 팝업 순으로 닫기
    document.addEventListener('keydown', function (e) {
      var key = e.key || e.keyCode;
      if (key === 'Escape' || key === 'Esc' || key === 27) {
        if (lightbox && !lightbox.hidden) { closeLightbox(); }
        else if (!modal.hidden) { closeNotice(); }
        return;
      }
      // 팝업 안에서 Tab 키가 팝업 밖으로 빠져나가지 않도록 간단히 가둔다.
      if (key === 'Tab' && !modal.hidden && lightbox && lightbox.hidden) {
        var focusables = modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        var list = [];
        for (var k = 0; k < focusables.length; k++) {
          var el = focusables[k];
          if (!el.disabled && el.offsetParent !== null) list.push(el);
        }
        if (!list.length) return;
        var first = list[0], last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });

    // 페이지 접속 시 즉시 팝업 (오늘 하루 보지 않기를 누른 날에만 건너뜀)
    if (!isHiddenToday()) openNotice(null);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
