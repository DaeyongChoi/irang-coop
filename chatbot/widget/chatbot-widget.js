/* ==========================================================================
   「이랑이랑 상담하기」 챗봇 위젯 — (가칭)이랑협동조합 (irangcoop.kr)
   --------------------------------------------------------------------------
   ▶ 사용법 (홈페이지 index.html </body> 앞에 2줄만 추가)
       <link rel="stylesheet" href="/chatbot/widget/chatbot-widget.css">
       <script src="/chatbot/widget/chatbot-widget.js" defer></script>

   ▶ 지금은 ENDPOINT 가 비어 있어 '내장 FAQ 간편 안내 모드'로 동작합니다.
     Cloudflare Worker 를 배포한 뒤, 아래 ENDPOINT 한 곳에 Worker 주소만 넣으면
     (또는 <script data-endpoint="..."> · window.IRANG_CHATBOT_ENDPOINT 로 지정하면) 바로 실시간 Gemini AI 상담으로
     전환됩니다.  예) 'https://irang-chatbot.<내서브도메인>.workers.dev/api/chat'

   ▶ 외부 라이브러리 없음 · 답변은 textContent 로만 그려 안전합니다(XSS 방지).
   ========================================================================== */
(function () {
  'use strict';

  /* ▼▼▼ Worker 배포 후 이 주소만 넣으면 실시간 AI 상담으로 전환됩니다 (비워 두면 간편 안내 모드) ▼▼▼ */
  var ENDPOINT = 'https://irang-chatbot.cdaeyong.workers.dev/api/chat';
  /* ▲▲▲ 예: 'https://irang-chatbot.내서브도메인.workers.dev/api/chat' ▲▲▲ */

  if (window.__IRANG_CHATBOT_LOADED__) return;
  window.__IRANG_CHATBOT_LOADED__ = true;

  var scriptEl = document.currentScript;

  var CONFIG = {
    HOME_URL: 'https://irangcoop.kr/',
    JOIN_URL: 'https://irangcoop.kr/join/',
    CONTACT_URL: 'https://irangcoop.kr/#contact',
    FOUNDING_URL: 'https://irangcoop.kr/#founding-notice',
    PHONE: '010-7556-0189',
    EMAIL: 'cdaeyong@gmail.com',
    MAX_INPUT_CHARS: 500,        // 입력창 한 번에 쓸 수 있는 최대 글자 수 (서버 제한 800자보다 짧게)
    MAX_HISTORY_MESSAGES: 12,    // 서버로 보낼 최근 대화 메시지 수 (질문·답변 6턴)
    REQUEST_TIMEOUT_MS: 25000,   // AI 응답 최대 대기(ms)
    FAQ_DELAY_MS: 420            // 간편 안내 모드에서 답변이 나오기까지의 짧은 대기
  };

  var QUICK_QUESTIONS = ['창립총회 일정', '조합원 가입 방법', '교육·강의 문의', '주요 사업 안내'];

  var WELCOME_TEXT =
    '안녕하세요! (가칭)이랑협동조합 AI 안내 도우미 "이랑이랑"이에요.\n' +
    '창립총회 일정, 조합원 가입, 교육·강의 문의, 주요 사업 등을 안내해 드릴게요.\n' +
    '아래 빠른 질문을 눌러 보셔도 좋아요.';

  var GREETING_TEXT =
    '안녕하세요! (가칭)이랑협동조합 AI 안내 도우미 "이랑이랑"이에요.\n' +
    '창립총회 일정, 조합원 가입, 교육·강의 문의, 주요 사업 등 궁금한 점을 편하게 물어보세요.';

  var THANKS_TEXT = '도움이 되었다니 다행이에요. 더 궁금한 점이 있으면 언제든 물어보세요.';

  var DEFAULT_TEXT =
    '죄송해요, 그 내용은 제가 가진 안내 자료로는 정확히 답변드리기 어려워요.\n' +
    '홈페이지 하단 "온라인 상담 및 제휴 신청서"에 남겨 주시거나, 전화 010-7556-0189·이메일 cdaeyong@gmail.com으로 문의해 주시면 담당자가 정확히 안내드릴게요.';

  /* ------------------------------------------------------------------------
     내장 FAQ (ENDPOINT 가 비어 있거나 AI 연결이 안 될 때 사용)
     ※ 공식 정보가 바뀌면 worker.js 의 SYSTEM_PROMPT 와 이 목록을 함께 고치세요.
     ------------------------------------------------------------------------ */
  var FAQ_ITEMS = [
    {
      id: 'founding',
      keywords: ['창립총회', '창립 총회', '총회', '12월 30', '12. 30', '12/30', '30일', '공고문', '공고일', '설립 총회', '설립', '의결'],
      answer:
        '이랑협동조합 창립총회는 2026년 12월 30일(수) 오후 2시~3시, 경기도 광명시 오리로 645 마주센터 3층 회의룸에서 열려요.\n' +
        '공고일은 2026년 12월 22일이고, 정관 확정·사업계획 및 예산 확정·임원 선출 등을 의결할 예정이에요. 자세한 내용은 홈페이지 상단의 "창립총회 공고"에서 확인하실 수 있어요.',
      links: [{ label: '창립총회 공고 보기', href: CONFIG.FOUNDING_URL }]
    },
    {
      id: 'workshop',
      keywords: ['워크숍', '3차 워크숍', '3차워크숍', '12월 26', '12. 26', '12/26', '26일', '모임', '모여'],
      answer:
        '3차 워크숍은 2026년 12월 26일(토) 12:00~15:00에 진행될 예정이에요.\n' +
        '조합원 참여와 장소에 관한 안내는 대표 직통 010-7556-0189로 확인해 주세요.',
      links: []
    },
    {
      id: 'join',
      keywords: ['조합원 가입', '가입 방법', '가입 신청', '가입신청', '가입 절차', '가입', '신청서', '출자', '회원'],
      answer:
        '조합원 가입은 홈페이지의 조합원 가입 신청서를 온라인으로 작성해 제출하시면 돼요.\n' +
        '접수 후 이사회 승인과 출자금 납입 안내를 순차적으로 드립니다. 출자금은 1좌 10,000원이고, 출자 금액과 상관없이 1인 1표로 똑같이 참여해요.',
      links: [{ label: '조합원 가입 신청서 →', href: CONFIG.JOIN_URL }]
    },
    {
      id: 'member-types',
      keywords: ['생산자', '소비자', '후원자', '직원조합원', '조합원 유형', '조합원 종류', '조합원 자격', '어떤 조합원'],
      answer:
        '조합원은 네 가지 유형이 있어요.\n' +
        '- 생산자조합원: 강사·개발자·기획자처럼 전문 재화나 용역을 제공하는 분\n' +
        '- 소비자조합원: 수강생·독자·이용 고객\n' +
        '- 직원조합원: 조합 상근 실무자\n' +
        '- 후원자조합원: 후원자·협력 기관\n' +
        '어느 유형이든 출자 1좌는 10,000원이고 1인 1표로 참여합니다.',
      links: [{ label: '조합원 가입 신청서 →', href: CONFIG.JOIN_URL }]
    },
    {
      id: 'education',
      keywords: ['교육', '강의', '수업', '위탁', '강사', '파견', '출강', '커리큘럼', '프로그램', '수강'],
      answer:
        '이랑협동조합은 시니어·중장년 대상 AI·스마트폰·디지털 윤리 교육, 문화예술·1인 1자서전, 신중년 창직·창업 교육을 운영해요. 평생교육시설·복지관·주민센터·기관에 맞춤형 강의와 강사 파견도 합니다.\n' +
        '교육 위탁이나 강의 문의는 홈페이지 하단의 온라인 상담 및 제휴 신청서에 남겨 주시거나, 전화 010-7556-0189·이메일 cdaeyong@gmail.com으로 연락 주세요.',
      links: [{ label: '교육 문의하기', href: CONFIG.CONTACT_URL }]
    },
    {
      id: 'business',
      keywords: ['주요 사업', '사업', '무슨 일', '뭐 하는', '뭘 하는', '어떤 일', '소개', '이랑뉴스', '뉴스', '리봄', '연구소', '컨설팅', '마케팅', 'AX', '홈페이지 제작', '쇼핑몰', '미디어'],
      answer:
        '이랑협동조합의 주요 사업은 다섯 가지예요.\n' +
        '- 시니어·중장년 AI·스마트폰·디지털 윤리 교육\n' +
        '- 강의 용역 수주(기관 위탁, 강사 양성·파견)\n' +
        '- 부설연구소(리봄AI마케팅연구소)의 AI 마케팅 연구\n' +
        '- 컨설팅(AX·경영 자문)\n' +
        '- 부설 신문사(이랑뉴스·미디어) 운영\n' +
        '그 밖에 SNS 홍보·마케팅, 웹·앱과 온라인 쇼핑몰 구축도 함께 하고 있어요.',
      links: []
    },
    {
      id: 'about',
      keywords: ['대표', '최대용', '누구', '어떤 곳', '조합원 명단', '조합원이 몇', '몇 명', '멤버', '구성원', '설립 준비'],
      answer:
        '이랑협동조합은 AI 강의 용역을 받기 위해 설립을 준비 중인 일반협동조합(가칭)이에요.\n' +
        '대표는 최대용 대표이고, 조합원 8명(최대용, 신철, 권영례, 채준배, 진선임, 예쑤잉, 송현모, 조유란)이 함께 준비하고 있어요. 표어는 "세대를 잇고, 배움을 나누며, 함께 성장하는 공동체"입니다.',
      links: []
    },
    {
      id: 'contact',
      keywords: ['연락처', '전화', '이메일', '번호', '연락', '위치', '주소', '오시는 길', '어디', '문의처', '상담 신청', '제휴', '상담'],
      answer:
        '대표 직통 전화는 010-7556-0189, 이메일은 cdaeyong@gmail.com이에요.\n' +
        '온라인 상담 및 제휴 신청서는 홈페이지 하단에서 작성하실 수 있어요. 주된 사무소는 경기도 광명시입니다.',
      links: [{ label: '온라인 상담 및 제휴 신청서', href: CONFIG.CONTACT_URL }]
    },
    {
      id: 'fees',
      keywords: ['출자금', '회비', '비용', '얼마', '가입비', '출자 좌수', '좌수', '배당'],
      answer:
        '출자금은 1좌 10,000원이에요. 총 출자좌수의 30% 이내에서 보유할 수 있고, 출자 금액과 상관없이 1인 1표로 의결권과 선거권을 가집니다.\n' +
        '잉여금은 사업 이용실적배당과 출자배당(최대 10% 이내)으로 나눠요.',
      links: []
    },
    {
      id: 'ethics',
      keywords: ['윤리', '인성', '인문학', '도덕', '디지털 윤리', 'AI 윤리'],
      answer:
        '이랑협동조합은 스마트폰·AI 활용법뿐 아니라 AI 시대에 꼭 필요한 도덕·윤리와 인성·인문학을 함께 다루는 시니어·중장년 디지털 윤리 교육을 주요 사업으로 하고 있어요.',
      links: []
    }
  ];

  var DEFAULT_LINKS = [{ label: '온라인 상담 및 제휴 신청서', href: CONFIG.CONTACT_URL }];

  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/[.,!?'"“”‘’~]/g, '')
      .trim();
  }

  function isGreeting(text) {
    var t = normalize(text);
    if (!t) return false;
    if (/^(안녕|반가|반갑|하이|헬로|헬로우|hi\b|hello\b|좋은 (아침|오후|저녁))/.test(t)) return true;
    return t.indexOf('안녕') !== -1 && t.length <= 15;
  }

  function isThanks(text) {
    var t = normalize(text);
    return t.length <= 25 && /(고마워|고맙|감사합니다|감사해요|감사|thank)/.test(t);
  }

  /** 질문 글에서 FAQ 항목을 찾는다 (키워드 길이 가중치 합산, 2점 이상일 때만 채택) */
  function findFaq(text) {
    var norm = normalize(text);
    if (!norm) return null;
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < FAQ_ITEMS.length; i++) {
      var item = FAQ_ITEMS[i];
      var score = 0;
      for (var j = 0; j < item.keywords.length; j++) {
        var k = normalize(item.keywords[j]);
        if (k && norm.indexOf(k) !== -1) score += k.length;
      }
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }
    if (bestScore < 2) return null;
    return best;
  }

  /** 내장 FAQ 로 답한다 */
  function localAnswer(text) {
    var faq = findFaq(text);
    if (faq) return { text: faq.answer, links: faq.links || [], source: 'faq' };
    if (isGreeting(text)) return { text: GREETING_TEXT, links: [], source: 'greeting' };
    if (isThanks(text)) return { text: THANKS_TEXT, links: [], source: 'thanks' };
    return { text: DEFAULT_TEXT, links: DEFAULT_LINKS, source: 'default' };
  }

  /** AI 연결 실패 시: 내장 FAQ 답 + 솔직한 안내 문구 */
  function fallbackAnswer(res, userText) {
    var ans = localAnswer(userText);
    var note;
    if (res.status === 0 || res.code === 'NETWORK') {
      note = 'AI 상담 서버에 연결이 원활하지 않아 간편 안내로 답변드려요.';
    } else if (res.status === 429 || res.code === 'RATE_LIMITED' || res.code === 'AI_BUSY' || res.status === 503) {
      note = 'AI가 잠시 바빠요. 잠시 후 다시 물어보시면 더 자세히 안내해 드려요. (지금은 간편 안내)';
    } else {
      note = (res.message ? res.message + ' ' : '') + '간편 안내로 답변드려요.';
    }
    return { text: ans.text, links: ans.links, stamp: note };
  }

  /* ------------------------------------------------------------------------
     상태
     ------------------------------------------------------------------------ */
  var endpoint = '';
  var state = { open: false, sending: false, messages: [], seq: 0 };
  var els = {};
  var typingRow = null;

  function resolveEndpoint() {
    var attr = '';
    try {
      if (scriptEl && scriptEl.getAttribute) attr = scriptEl.getAttribute('data-endpoint') || '';
    } catch (e) { attr = ''; }
    var ep = String(attr || window.IRANG_CHATBOT_ENDPOINT || ENDPOINT || '').trim();
    if (!ep) return '';
    if (!/^(https?:\/\/|\/)/i.test(ep)) {
      try { console.warn('[이랑이랑] ENDPOINT 주소 형식이 올바르지 않아 간편 안내 모드로 동작합니다:', ep); } catch (e2) {}
      return '';
    }
    return ep;
  }

  /* ------------------------------------------------------------------------
     화면 만들기
     ------------------------------------------------------------------------ */
  var TEMPLATE =
    '<button type="button" class="irang-chat-launcher" aria-expanded="false" aria-controls="irangChatPanel">' +
      '<span class="irang-chat-launcher-icon" aria-hidden="true">💬</span>' +
      '<span class="irang-chat-launcher-label">이랑이랑 상담하기</span>' +
    '</button>' +
    '<section class="irang-chat-panel" id="irangChatPanel" role="dialog" aria-label="이랑이랑 상담하기" hidden>' +
      '<header class="irang-chat-head">' +
        '<div class="irang-chat-avatar" aria-hidden="true">🌱</div>' +
        '<div class="irang-chat-head-text">' +
          '<h2 class="irang-chat-title" id="irangChatTitle">이랑이랑 상담하기</h2>' +
          '<p class="irang-chat-sub">' +
            '<span class="irang-chat-mode" id="irangChatMode">간편 안내</span>' +
            '<span class="irang-chat-sub-text">이랑협동조합 안내 도우미</span>' +
          '</p>' +
        '</div>' +
        '<button type="button" class="irang-chat-iconbtn" data-chat-reset aria-label="대화 새로 시작" title="새 대화">&#8635;</button>' +
        '<button type="button" class="irang-chat-iconbtn" data-chat-close aria-label="상담 창 닫기" title="닫기">&#10005;</button>' +
      '</header>' +
      '<div class="irang-chat-log" id="irangChatLog" role="log" aria-live="polite" aria-relevant="additions text"></div>' +
      '<div class="irang-chat-bottom">' +
        '<div class="irang-chat-quick" id="irangChatQuick" aria-label="빠른 질문"></div>' +
        '<div class="irang-chat-shortcuts">' +
          '<a class="irang-chat-shortcut" href="' + CONFIG.JOIN_URL + '">조합원 가입 신청서 →</a>' +
          '<a class="irang-chat-shortcut" href="' + CONFIG.CONTACT_URL + '">교육 문의하기</a>' +
        '</div>' +
        '<form class="irang-chat-form" id="irangChatForm" autocomplete="off" novalidate>' +
          '<textarea class="irang-chat-input" id="irangChatInput" rows="1" maxlength="' + CONFIG.MAX_INPUT_CHARS + '" ' +
            'placeholder="궁금한 것을 물어보세요" aria-label="질문 입력" enterkeyhint="send"></textarea>' +
          '<button type="submit" class="irang-chat-send" id="irangChatSend" aria-label="질문 보내기" title="보내기" disabled>' +
            '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
              '<line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>' +
            '</svg>' +
          '</button>' +
        '</form>' +
        '<p class="irang-chat-note">안내 내용은 참고용이에요. 주민번호·계좌번호 같은 개인정보는 입력하지 마세요.</p>' +
      '</div>' +
    '</section>';

  function init() {
    if (!document.body) return;
    endpoint = resolveEndpoint();

    var root = document.createElement('div');
    root.className = 'irang-chat-root';
    root.id = 'irangChatRoot';
    root.innerHTML = TEMPLATE;
    document.body.appendChild(root);

    els.root = root;
    els.launcher = root.querySelector('.irang-chat-launcher');
    els.panel = root.querySelector('.irang-chat-panel');
    els.mode = root.querySelector('#irangChatMode');
    els.log = root.querySelector('#irangChatLog');
    els.quick = root.querySelector('#irangChatQuick');
    els.form = root.querySelector('#irangChatForm');
    els.input = root.querySelector('#irangChatInput');
    els.send = root.querySelector('#irangChatSend');
    els.reset = root.querySelector('[data-chat-reset]');
    els.close = root.querySelector('[data-chat-close]');

    // 이 모드 표시 (간편 안내 / AI 상담)
    if (endpoint) {
      els.mode.textContent = 'AI 상담';
      els.mode.className = 'irang-chat-mode irang-chat-mode--api';
    } else {
      els.mode.textContent = '간편 안내';
    }

    // 빠른 질문 버튼
    for (var i = 0; i < QUICK_QUESTIONS.length; i++) {
      var q = QUICK_QUESTIONS[i];
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'irang-chat-chip';
      btn.setAttribute('data-question', q);
      btn.textContent = q;
      els.quick.appendChild(btn);
    }

    // 첫 인사
    appendMessage('bot', WELCOME_TEXT);

    // 이벤트
    els.launcher.addEventListener('click', openChat);
    els.close.addEventListener('click', closeChat);
    els.reset.addEventListener('click', resetChat);

    els.quick.addEventListener('click', function (e) {
      var target = e.target && e.target.closest ? e.target.closest('.irang-chat-chip') : null;
      if (!target || state.sending) return;
      sendMessage(target.getAttribute('data-question') || target.textContent);
    });

    els.form.addEventListener('submit', function (e) {
      e.preventDefault();
      submitInput();
    });

    els.input.addEventListener('input', function () {
      autoGrow();
      updateSendState();
    });

    els.input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        submitInput();
      }
    });

    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Escape' || e.key === 'Esc') && state.open) closeChat();
    });

    window.IrangChatbot = {
      open: openChat,
      close: closeChat,
      reset: resetChat,
      isOpen: function () { return state.open; },
      isApiMode: function () { return !!endpoint; }
    };
  }

  /* ------------------------------------------------------------------------
     대화창 열기 / 닫기 / 새 대화
     ------------------------------------------------------------------------ */
  function openChat() {
    if (state.open) return;
    state.open = true;
    els.panel.hidden = false;
    els.root.classList.add('is-open');
    els.launcher.setAttribute('aria-expanded', 'true');
    scrollToBottom();
    try {
      if (window.matchMedia && window.matchMedia('(min-width: 641px)').matches) els.input.focus();
    } catch (e) {}
  }

  function closeChat() {
    if (!state.open) return;
    state.open = false;
    els.panel.hidden = true;
    els.root.classList.remove('is-open');
    els.launcher.setAttribute('aria-expanded', 'false');
    try { els.launcher.focus(); } catch (e) {}
  }

  function resetChat() {
    state.seq += 1;               // 진행 중이던 응답은 무시
    state.sending = false;
    state.messages = [];
    typingRow = null;
    els.log.innerHTML = '';
    appendMessage('bot', WELCOME_TEXT);
    setChipsDisabled(false);
    updateSendState();
    scrollToBottom();
    try { els.input.focus(); } catch (e) {}
  }

  /* ------------------------------------------------------------------------
     메시지 그리기
     ------------------------------------------------------------------------ */
  function scrollToBottom() {
    if (!els.log) return;
    els.log.scrollTop = els.log.scrollHeight;
  }

  /** http(s) 주소만 안전하게 링크로 바꿔 넣는다 (일반 텍스트는 textNode) */
  function appendLinkedText(el, text) {
    var str = String(text || '');
    var re = /https?:\/\/[^\s<>"'()\[\]{}가-힣]+/g;
    var last = 0;
    var m;
    while ((m = re.exec(str)) !== null) {
      var raw = m[0];
      var url = raw;
      var trailing = '';
      var tm = raw.match(/[.,;:!?)\]]+$/);
      if (tm) {
        trailing = tm[0];
        url = raw.slice(0, raw.length - trailing.length);
      }
      if (m.index > last) el.appendChild(document.createTextNode(str.slice(last, m.index)));
      var a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = url;
      el.appendChild(a);
      if (trailing) el.appendChild(document.createTextNode(trailing));
      last = m.index + raw.length;
    }
    if (last < str.length) el.appendChild(document.createTextNode(str.slice(last)));
  }

  function appendMessage(role, text, opts) {
    opts = opts || {};
    var row = document.createElement('div');
    row.className = 'irang-chat-row ' + (role === 'user' ? 'irang-chat-row--user' : 'irang-chat-row--bot');

    if (role !== 'user') {
      var avatar = document.createElement('div');
      avatar.className = 'irang-chat-mini-avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = '🌱';
      row.appendChild(avatar);
    }

    var bubble = document.createElement('div');
    bubble.className = 'irang-chat-bubble';
    appendLinkedText(bubble, text);

    if (opts.links && opts.links.length) {
      var linksBox = document.createElement('div');
      linksBox.className = 'irang-chat-links';
      for (var i = 0; i < opts.links.length; i++) {
        var link = opts.links[i];
        if (!link || !/^https?:\/\//i.test(link.href || '')) continue;
        var a = document.createElement('a');
        a.className = 'irang-chat-linkbtn';
        a.href = link.href;
        a.textContent = link.label || link.href;
        if (link.href.indexOf(CONFIG.HOME_URL) === 0) {
          // 같은 홈페이지 안의 바로가기 (새 창 대신 현재 창에서 이동)
          a.removeAttribute('target');
        } else {
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
        linksBox.appendChild(a);
      }
      if (linksBox.firstChild) bubble.appendChild(linksBox);
    }

    if (opts.stamp) {
      var stamp = document.createElement('div');
      stamp.className = 'irang-chat-stamp';
      stamp.textContent = opts.stamp;
      bubble.appendChild(stamp);
    }

    row.appendChild(bubble);
    els.log.appendChild(row);
    scrollToBottom();
    return row;
  }

  function showTyping() {
    removeTyping();
    var row = document.createElement('div');
    row.className = 'irang-chat-row irang-chat-row--bot irang-chat-typing-row';
    row.innerHTML =
      '<div class="irang-chat-mini-avatar" aria-hidden="true">🌱</div>' +
      '<div class="irang-chat-bubble irang-chat-typing-bubble">' +
        '<span class="irang-chat-typing" aria-hidden="true"><span></span><span></span><span></span></span>' +
        '<span class="irang-chat-sr">이랑이랑이 답변을 준비하고 있어요</span>' +
      '</div>';
    els.log.appendChild(row);
    typingRow = row;
    scrollToBottom();
  }

  function removeTyping() {
    if (typingRow && typingRow.parentNode) typingRow.parentNode.removeChild(typingRow);
    typingRow = null;
  }

  /* ------------------------------------------------------------------------
     입력 · 전송
     ------------------------------------------------------------------------ */
  function autoGrow() {
    if (!els.input) return;
    els.input.style.height = 'auto';
    var next = Math.min(els.input.scrollHeight || 44, 110);
    els.input.style.height = Math.max(44, next) + 'px';
  }

  function updateSendState() {
    if (!els.send || !els.input) return;
    var hasText = String(els.input.value || '').trim().length > 0;
    els.send.disabled = state.sending || !hasText;
  }

  function setChipsDisabled(disabled) {
    if (!els.quick) return;
    var chips = els.quick.querySelectorAll('.irang-chat-chip');
    for (var i = 0; i < chips.length; i++) chips[i].disabled = !!disabled;
  }

  function setSending(sending) {
    state.sending = !!sending;
    setChipsDisabled(state.sending);
    updateSendState();
  }

  function submitInput() {
    if (state.sending) return;
    var text = String(els.input.value || '').trim();
    if (!text) return;
    if (text.length > CONFIG.MAX_INPUT_CHARS) text = text.slice(0, CONFIG.MAX_INPUT_CHARS);
    els.input.value = '';
    autoGrow();
    sendMessage(text);
  }

  function sendMessage(rawText) {
    var text = String(rawText || '').trim();
    if (!text || state.sending) return;
    if (text.length > CONFIG.MAX_INPUT_CHARS) text = text.slice(0, CONFIG.MAX_INPUT_CHARS);

    var seq = state.seq;
    appendMessage('user', text);
    state.messages.push({ role: 'user', text: text });

    // 현재 질문을 빼고, 최근 대화만 문맥으로 보낸다
    var history = state.messages.slice(0, state.messages.length - 1).slice(-CONFIG.MAX_HISTORY_MESSAGES);

    setSending(true);
    showTyping();

    if (endpoint) {
      requestApi(text, history).then(function (res) {
        if (seq !== state.seq) return; // 새 대화로 초기화된 뒤 도착한 응답은 버림
        removeTyping();
        if (res.ok && res.reply) {
          state.messages.push({ role: 'model', text: res.reply });
          appendMessage('bot', res.reply);
        } else {
          var fb = fallbackAnswer(res, text);
          state.messages.push({ role: 'model', text: fb.text });
          appendMessage('bot', fb.text, { links: fb.links, stamp: fb.stamp });
        }
        setSending(false);
        updateSendState();
      });
    } else {
      // 내장 FAQ 간편 안내 모드
      setTimeout(function () {
        if (seq !== state.seq) return;
        removeTyping();
        var ans = localAnswer(text);
        state.messages.push({ role: 'model', text: ans.text });
        appendMessage('bot', ans.text, { links: ans.links });
        setSending(false);
        updateSendState();
      }, CONFIG.FAQ_DELAY_MS);
    }
  }

  /** Worker(/api/chat) 호출 */
  function requestApi(message, history) {
    var controller = null;
    var timer = null;
    var opts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: message, history: history })
    };
    try {
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        opts.signal = controller.signal;
        timer = setTimeout(function () {
          try { controller.abort(); } catch (e) {}
        }, CONFIG.REQUEST_TIMEOUT_MS);
      }
    } catch (e) { controller = null; timer = null; }

    function clearTimer() {
      if (timer) { clearTimeout(timer); timer = null; }
    }

    return fetch(endpoint, opts).then(function (res) {
      return res.text().then(function (raw) {
        clearTimer();
        var data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
        if (res.ok && data && data.ok && typeof data.reply === 'string' && data.reply) {
          return { ok: true, reply: data.reply, model: data.model || '' };
        }
        return {
          ok: false,
          status: res.status,
          code: data && data.error ? data.error : '',
          message: data && data.message ? data.message : ''
        };
      }, function () {
        clearTimer();
        return { ok: false, status: res.status, code: '', message: '' };
      });
    }, function () {
      clearTimer();
      return { ok: false, status: 0, code: 'NETWORK', message: '' };
    }).catch(function () {
      clearTimer();
      return { ok: false, status: 0, code: 'NETWORK', message: '' };
    });
  }

  /* ------------------------------------------------------------------------
     시작
     ------------------------------------------------------------------------ */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
