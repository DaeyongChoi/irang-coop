/**
 * 이랑협동조합 온라인 상담·제휴 신청서 / 조합원 가입 신청서 접수 — Google Apps Script 백엔드 (Code.gs)
 * ================================================================
 * irangcoop.kr 의
 *   1) "온라인 상담 및 제휴 신청서"(action 없음)가 제출되면
 *        → 이 스프레드시트의 "문의접수" 시트에 1행을 추가하고
 *        → cdaeyong@gmail.com 으로 새 문의 알림 메일을 보냅니다.
 *   2) "조합원 가입 신청서"(action: "join")가 제출되면
 *        → 이 스프레드시트의 "조합원가입" 시트에 1행을 추가하고
 *        → cdaeyong@gmail.com 으로 새 조합원 가입 신청 알림 메일을 보냅니다.
 *   3) "크리스마스 선물" 페이지(irangcoop.kr/book-gift/, action: "book_gift_apply")가 제출되면
 *        → 별도 시트 AI시대_전자책_선착순100명_이벤트 의 "선착순100명" 탭에 1행을 추가하고
 *        → 신청자 이메일로 개정증보판 PDF(비공개 드라이브 파일)를 첨부해 즉시 발송합니다.
 *        → 선착순 100명에서 자동 마감, 같은 이메일은 중복 접수하지 않습니다.
 *   GET .../exec?action=book_gift_status → { ok, limit, count, remaining, closed }
 *
 * ■ 웹 앱 배포
 *   [배포] → [새 배포] → 유형: 웹 앱 / 실행 계정: 나 / 액세스 권한: 모든 사용자
 *   → 배포 후 나오는 .../exec 주소를 홈페이지 script.js 의 INQUIRY_ENDPOINT 에 넣습니다.
 *   (코드를 고치면 [배포] → [배포 관리] → 편집 → 버전: 새 버전 → 배포)
 *
 * ■ 요청·응답
 *   GET  .../exec                  → { ok: true, service: "irangcoop-inquiry" }
 *   GET  .../exec?callback=함수명   → 위 JSON 을 JSONP 로 감싸서 반환
 *   POST .../exec (Content-Type: text/plain;charset=utf-8, 본문은 JSON)
 *        [문의] { name, phone, email, categoryCode, categoryLabel, message, website }
 *             → { ok: true, row: 2, emailSent: true }
 *        [가입] { action: "join", name, birth, phone, email, address, memberType,
 *                 shares, interests, motivation, agree, website }
 *             → { ok: true, row: 2, emailSent: true }
 *        → { ok: false, error: "..." }
 *   POST 본문은 application/x-www-form-urlencoded 형식도 받습니다.
 *   'website' 는 스팸 방지용 허니팟(사람에게는 안 보이는 칸)이며, 값이 있으면 조용히 버립니다.
 */

var SHEET_NAME = '문의접수';
var JOIN_SHEET_NAME = '조합원가입';
var SPREADSHEET_ID = '1qJ2IMOev1xCDbqej9DnHBTuXIhrs4fApdkcbZAyzdQU';
var NOTIFY_EMAIL = 'cdaeyong@gmail.com';
var SERVICE_NAME = 'irangcoop-inquiry';
var TIMEZONE = 'Asia/Seoul';

/* ── 크리스마스 선물: 《AI 시대, 생각하는 힘과 질문의 기술》 선착순 100명 이벤트 ──
 *  - 시트: AI시대_전자책_선착순100명_이벤트 (비공개) — 탭 '선착순100명', '설정'
 *  - 개정증보판 PDF 는 비공개 드라이브 파일입니다. 파일 ID 는 코드가 아니라
 *    비공개 시트 '설정' 탭 B1 에만 두어, 공개 저장소·웹페이지에 드라이브 주소가 새지 않게 합니다.
 *  - 초판 PDF 는 공개(링크가 있는 모든 사용자 보기) 드라이브 파일로, 웹페이지에서 바로 받습니다.
 */
var BOOK_GIFT_SHEET_ID = '1gn0oJdEJGlaMoan6Qe6UL6Gs0KyPLufePNai58oEOzc';
var BOOK_GIFT_SHEET_NAME = '선착순100명';
var BOOK_GIFT_CONFIG_SHEET = '설정';
var BOOK_GIFT_LIMIT = 100;
var BOOK_GIFT_FILE_NAME = 'AI시대_생각하는_힘과_질문의_기술_개정증보판_최대용.pdf';
var BOOK_GIFT_HEADERS = ['순번', '신청일시', '이름', '이메일', '발송상태', '비고'];
var BOOK_GIFT_PAGE_URL = 'https://irangcoop.kr/book-gift/';
var BOOK_GIFT_UPAPER_V2_URL = 'https://cdaeyong.upaper.kr/content/1236904';
var BOOK_GIFT_UPAPER_V1_URL = 'https://cdaeyong.upaper.kr/content/1236902';
var BOOK_GIFT_AUTHOR_URL = 'https://cdaeyong.upaper.kr/';
var BOOK_GIFT_V1_URL = 'https://drive.google.com/file/d/1ep0qLJOCUxPuTOXu3B4tX5BC8ao_wtbj/view';

var HEADERS = ['접수일시', '문의 유형', '성함/기관명', '연락처', '이메일', '상세 문의 내용', '처리 상태', '비고'];
var JOIN_HEADERS = ['신청일시', '성명', '생년월일', '연락처', '이메일', '주소', '조합원 유형', '희망 출자좌수', '관심·활동 분야', '가입 동기', '개인정보 동의', '처리 상태', '비고'];

var MEMBER_TYPE_LABELS = {
  producer: '생산자(강사/전문가)',
  consumer: '소비자',
  staff: '직원',
  sponsor: '후원'
};
var MEMBER_TYPES = ['생산자(강사/전문가)', '소비자', '직원', '후원'];
var INTEREST_LABELS = {
  edu: 'AI·시니어 교육',
  lecture: '강사 활동',
  pr: '홍보·콘텐츠',
  admin: '행정·기획',
  sponsor: '후원·기타'
};
var INTEREST_OPTIONS = ['AI·시니어 교육', '강사 활동', '홍보·콘텐츠', '행정·기획', '후원·기타'];

var CATEGORY_LABELS = {
  edu: '시니어 교육 프로그램 납품 및 위탁운영 문의',
  dispatch: '전문 강사 파견 의뢰 (주강사/보조강사)',
  life2: '신중년 인생 2막 설계 / 창직·창업 컨설팅',
  news: '이랑뉴스 취재 제보 / 홍보·마케팅 대행 문의',
  it: '홈페이지·웹앱 개발 / 온라인 쇼핑몰 구축',
  member: '조합원 가입 신청 (생산자/소비자/후원자)'
};

/* ============================== 진입점 ============================== */

/** 상태 확인용 (GET)
 *   .../exec                             → { ok: true, service: "irangcoop-inquiry" }
 *   .../exec?action=book_gift_status     → { ok, limit, count, remaining, closed }
 *   (+ callback=함수명 → JSONP)
 */
function doGet(e) {
  e = e || {};
  var params = e.parameter || {};
  var out = { ok: true, service: SERVICE_NAME };
  if (text_(params.action, 40).toLowerCase() === 'book_gift_status') {
    out = bookGiftStatus_();
  }
  var callback = params.callback;
  if (callback && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
    return ContentService
      .createTextOutput(callback + '(' + JSON.stringify(out) + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return json_(out);
}

/** 신청서 접수 (POST) — 문의접수 / 조합원가입 분기 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  var locked = false;
  try { locked = lock.tryLock(15000); } catch (err) {}

  try {
    var data = parseBody_(e);

    // 허니팟: 숨겨진 'website' 칸에 값이 있으면 봇으로 보고 조용히 버립니다.
    if (text_(data.website || data.hp, 200)) {
      return json_({ ok: true, skipped: true });
    }

    if (isBookGiftRequest_(data)) {
      return handleBookGiftApply_(data, locked);
    }

    if (isJoinRequest_(data)) {
      return handleJoin_(data);
    }

    return handleInquiry_(data);
  } catch (err) {
    return json_({ ok: false, error: '접수 처리 중 오류가 발생했습니다. 잠시 후 다시 시도하시거나 010-7556-0189 로 전화 주세요.' });
  } finally {
    if (locked) { try { lock.releaseLock(); } catch (e2) {} }
  }
}

/* ============================== 문의접수 ============================== */

function handleInquiry_(data) {
  var category = resolveCategory_(data);
  var name = text_(data.name, 120);
  var phone = text_(data.phone, 40);
  var email = text_(data.email, 120);
  var message = text_(data.message || data.content, 4000);

  if (!name || !phone || !message) {
    return json_({ ok: false, error: '성함(또는 기관명), 연락처, 상세 문의 내용을 모두 입력해 주세요.' });
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json_({ ok: false, error: '이메일 주소 형식을 확인해 주세요.' });
  }

  var sheet = getSheet_(SHEET_NAME, HEADERS);
  var now = new Date();
  var stamp = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
  var note = '';
  var row = [stamp, category, name, phone, email, message, '접수', note];
  sheet.appendRow(row.map(guardCell_));
  var rowNumber = sheet.getLastRow();

  var emailSent = false;
  try {
    sendNotification_(stamp, category, name, phone, email, message, rowNumber);
    emailSent = true;
  } catch (mailErr) {
    note = '메일 발송 실패: ' + String(mailErr && mailErr.message ? mailErr.message : mailErr).slice(0, 120);
    sheet.getRange(rowNumber, 8).setValue(guardCell_(note));
  }

  return json_({ ok: true, row: rowNumber, emailSent: emailSent });
}

/* ============================== 조합원가입 ============================== */

function isJoinRequest_(data) {
  var action = text_(data.action || data.formType || data.type || data.kind, 40).toLowerCase();
  return action === 'join' || action === 'member_join' || action === 'memberjoin' || action === '조합원가입';
}

function handleJoin_(data) {
  var name = text_(data.name, 60);
  var birth = text_(data.birth || data.birthdate, 20);
  var phone = text_(data.phone, 40);
  var email = text_(data.email, 120);
  var address = text_(data.address, 300);
  var memberType = resolveMemberType_(data);
  var shares = text_(data.shares || data.shareCount, 10);
  var interests = resolveInterests_(data);
  var motivation = text_(data.motivation || data.message || data.note, 2000);
  var agreed = resolveAgree_(data);

  if (!name || !birth || !phone || !address || !memberType) {
    return json_({ ok: false, error: '성명, 생년월일, 연락처, 주소, 조합원 유형을 모두 입력해 주세요.' });
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json_({ ok: false, error: '이메일 주소 형식을 확인해 주세요.' });
  }
  if (!shares || !/^[0-9]+$/.test(shares) || Number(shares) < 1 || Number(shares) > 1000) {
    return json_({ ok: false, error: '희망 출자좌수는 1좌 이상의 숫자로 입력해 주세요.' });
  }
  if (!agreed) {
    return json_({ ok: false, error: '개인정보 수집·이용에 동의해 주세요.' });
  }

  var sheet = getSheet_(JOIN_SHEET_NAME, JOIN_HEADERS);
  var now = new Date();
  var stamp = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
  var note = '';
  var row = [stamp, name, birth, phone, email, address, memberType, shares, interests, motivation, '동의', '접수', note];
  sheet.appendRow(row.map(guardCell_));
  var rowNumber = sheet.getLastRow();

  var emailSent = false;
  try {
    sendJoinNotification_(sheet, stamp, name, birth, phone, email, address, memberType, shares, interests, motivation, rowNumber);
    emailSent = true;
  } catch (mailErr) {
    note = '메일 발송 실패: ' + String(mailErr && mailErr.message ? mailErr.message : mailErr).slice(0, 120);
    sheet.getRange(rowNumber, 13).setValue(guardCell_(note));
  }

  return json_({ ok: true, row: rowNumber, emailSent: emailSent });
}

function resolveMemberType_(data) {
  var label = text_(data.memberTypeLabel || data.memberType || data.member_type, 60);
  if (label && MEMBER_TYPES.indexOf(label) !== -1) return label;
  var code = text_(data.memberTypeCode || data.typeCode || data.member_type_code || data.memberType, 40).toLowerCase();
  if (code && MEMBER_TYPE_LABELS[code]) return MEMBER_TYPE_LABELS[code];
  return label; // 직접 입력된 유형도 그대로 기록
}

function resolveInterests_(data) {
  var picked = [];
  var list = data.interests || data.fields || data.interestsList;
  if (Array.isArray(list)) {
    list.forEach(function (item) {
      var s = text_(item, 60);
      if (!s) return;
      if (INTEREST_LABELS[s]) s = INTEREST_LABELS[s];
      if (picked.indexOf(s) === -1) picked.push(s);
    });
  } else if (typeof list === 'string' && list.trim()) {
    list.split(/[,|/]/).forEach(function (item) {
      var s = text_(item, 60);
      if (!s) return;
      if (INTEREST_LABELS[s]) s = INTEREST_LABELS[s];
      if (picked.indexOf(s) === -1) picked.push(s);
    });
  }
  if (!picked.length) {
    var manual = text_(data.interestsText || data.interestText, 300);
    if (manual) picked.push(manual);
  }
  return picked.join(', ');
}

function resolveAgree_(data) {
  var v = data.agree;
  if (v === undefined) v = data.privacyAgree;
  if (v === undefined) v = data.consent;
  if (v === true) return true;
  var s = text_(v, 20).toLowerCase();
  return s === 'true' || s === '1' || s === 'on' || s === 'yes' || s === 'y' || s === '동의' || s === '동의함';
}

/* ============================== 크리스마스 선물 — 선착순 100명 ============================== */

function isBookGiftRequest_(data) {
  var action = text_(data.action, 40).toLowerCase();
  return action === 'book_gift_apply';
}

/** 잔여 수량 (GET ?action=book_gift_status) → { ok, limit, count, remaining, closed } */
function bookGiftStatus_() {
  try {
    var sheet = getBookGiftSheet_();
    var state = bookGiftState_(sheet);
    var out = bookGiftStatusJson_(state.count);
    // 모니터링용: 남은 Gmail 일일 발송 쿼터 (발송 한도 확인)
    try { out.mailQuota = MailApp.getRemainingDailyQuota(); } catch (qErr) {}
    return out;
  } catch (err) {
    return { ok: false, limit: BOOK_GIFT_LIMIT, count: 0, remaining: 0, closed: false, error: '잔여 수량을 불러오지 못했습니다.' };
  }
}

function bookGiftStatusJson_(count) {
  var c = Math.max(0, Math.min(BOOK_GIFT_LIMIT, Number(count) || 0));
  return {
    ok: true,
    limit: BOOK_GIFT_LIMIT,
    count: c,
    remaining: Math.max(0, BOOK_GIFT_LIMIT - c),
    closed: c >= BOOK_GIFT_LIMIT
  };
}

function getBookGiftSheet_() {
  var ss = SpreadsheetApp.openById(BOOK_GIFT_SHEET_ID);
  var sheet = ss.getSheetByName(BOOK_GIFT_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(BOOK_GIFT_SHEET_NAME);
  if (sheet.getLastRow() === 0) sheet.appendRow(BOOK_GIFT_HEADERS);
  return sheet;
}

/** 비공개 '설정' 탭 B1 에서 개정증보판 PDF 파일 ID 를 읽습니다. */
function getBookGiftFileId_() {
  var ss = SpreadsheetApp.openById(BOOK_GIFT_SHEET_ID);
  var cfg = ss.getSheetByName(BOOK_GIFT_CONFIG_SHEET);
  if (!cfg) throw new Error('설정 시트가 없습니다.');
  var id = String(cfg.getRange('B1').getValue() || '').trim();
  if (!id) throw new Error('개정증보판 파일 ID가 설정되지 않았습니다.');
  return id;
}

/** 시트의 순번(1열)을 세어 count 와 이메일→순번 맵을 만듭니다. */
function bookGiftState_(sheet) {
  var last = sheet.getLastRow();
  var count = 0;
  var emails = {};
  if (last >= 2) {
    var vals = sheet.getRange(2, 1, last - 1, 4).getValues();
    for (var i = 0; i < vals.length; i++) {
      var no = Number(vals[i][0]);
      if (!(no > 0)) continue;
      count++;
      var mail = text_(vals[i][3], 160).toLowerCase();
      if (mail && !emails[mail]) emails[mail] = no;
    }
  }
  return { count: count, emails: emails };
}

/** POST { action: 'book_gift_apply', name, email, agree, website }
 *   → LockService 로 동시 접속을 잠그고 정확히 100명까지만 접수합니다.
 *   → 접수 즉시 비공개 개정증보판 PDF 를 메일에 첨부해 발송합니다.
 */
function handleBookGiftApply_(data, locked) {
  if (!locked) {
    return json_({ ok: false, error: '지금 신청이 몰리고 있어요. 잠시 후 다시 시도해 주세요.' });
  }
  var name = text_(data.name, 60);
  var email = text_(data.email, 160).toLowerCase();
  var agreed = resolveAgree_(data);

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json_({ ok: false, error: '이메일 주소를 정확히 입력해 주세요.' });
  }
  if (!agreed) {
    return json_({ ok: false, error: '개인정보 수집·발송 안내에 동의해 주세요.' });
  }

  var sheet = getBookGiftSheet_();
  var state = bookGiftState_(sheet);

  // 이미 신청한 이메일 → 순번을 늘리지 않고 안내만 합니다.
  if (state.emails[email]) {
    var dupRes = bookGiftStatusJson_(state.count);
    dupRes.already_applied = true;
    dupRes.seq = state.emails[email];
    dupRes.message = '이미 신청하신 이메일입니다. 앞서 보내드린 메일함(스팸함 포함)을 확인해 주세요.';
    return json_(dupRes);
  }

  // 100명 마감 → 메일 발송 없이 closed 반환
  if (state.count >= BOOK_GIFT_LIMIT) {
    var closedRes = bookGiftStatusJson_(state.count);
    closedRes.closed = true;
    return json_(closedRes);
  }

  // 비공개 개정증보판 PDF 불러오기 (실패하면 순번을 잡지 않고 오류 반환)
  var blob = null;
  try {
    blob = DriveApp.getFileById(getBookGiftFileId_()).getBlob();
    blob.setName(BOOK_GIFT_FILE_NAME);
  } catch (fileErr) {
    return json_({ ok: false, error: 'PDF 파일을 불러오지 못했습니다. 잠시 후 다시 시도해 주시거나 cdaeyong@gmail.com 으로 알려 주세요.' });
  }

  var seq = state.count + 1;
  var stamp = Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
  sheet.appendRow([seq, guardCell_(stamp), guardCell_(name), guardCell_(email), '발송중', '']);
  var rowNumber = sheet.getLastRow();

  // Gmail 일일 발송 한도 확인 — 남은 쿼터가 없으면 순번만 확보하고 '대기(쿼터초과)'로 기록
  var quota = 0;
  try { quota = MailApp.getRemainingDailyQuota(); } catch (qErr) { quota = 0; }

  if (quota <= 0) {
    sheet.getRange(rowNumber, 5).setValue('대기(쿼터초과)');
    var qRes = bookGiftStatusJson_(seq);
    qRes.seq = seq;
    qRes.emailSent = false;
    qRes.queued = true;
    qRes.message = '100명 순번 확보 완료! 일일 발송 한도로 인해 순차 발송됩니다.';
    return json_(qRes);
  }

  try {
    sendBookGiftEmail_(email, name, seq, blob);
    sheet.getRange(rowNumber, 5).setValue('발송완료');
    var okRes = bookGiftStatusJson_(seq);
    okRes.seq = seq;
    okRes.emailSent = true;
    return json_(okRes);
  } catch (mailErr) {
    var msg = String(mailErr && mailErr.message ? mailErr.message : mailErr);
    var isQuota = /quota|limit|한도/i.test(msg);
    sheet.getRange(rowNumber, 5).setValue(isQuota ? '대기(쿼터초과)' : '발송실패');
    sheet.getRange(rowNumber, 6).setValue(guardCell_('메일 발송 실패: ' + msg.slice(0, 120)));
    var failRes = bookGiftStatusJson_(seq);
    failRes.seq = seq;
    failRes.emailSent = false;
    failRes.queued = isQuota;
    failRes.message = isQuota
      ? '100명 순번 확보 완료! 일일 발송 한도로 인해 순차 발송됩니다.'
      : '순번은 확보되었지만 메일 발송에 문제가 있었습니다. cdaeyong@gmail.com 으로 알려 주시면 확인 후 보내 드리겠습니다.';
    return json_(failRes);
  }
}

/** 선착순 100명 신청자에게 보내는 크리스마스 선물 메일 (개정증보판 PDF 첨부) */
function sendBookGiftEmail_(email, name, seq, pdfBlob) {
  var callName = name ? name + ' 님' : '독자님';
  var subject = '[크리스마스 선물] 《AI 시대, 생각하는 힘과 질문의 기술》 개정증보판 PDF가 도착했습니다 🎁';
  var lines = [
    '안녕하세요, ' + callName + '!',
    '',
    '메리 크리스마스입니다. 🎄',
    '',
    '최대용 작가의 첫 책 《AI 시대, 생각하는 힘과 질문의 기술》 개정증보판(82쪽 · 실생활 AI 프롬프트 100선 수록)을',
    '선착순 100명 크리스마스 선물로 신청해 주셔서 진심으로 감사드립니다.',
    '신청하신 순번은 ' + seq + '번입니다.',
    '',
    '■ 첨부 파일: ' + BOOK_GIFT_FILE_NAME + ' (3.4MB)',
    '   이 메일에 첨부된 PDF 파일을 열어 보시면 됩니다.',
    '',
    '■ 책 소개',
    '   - 소크라테스의 산파술부터 데카르트의 방법적 회의, 디지털 윤리, 인문학적 인성, 바이브 코딩까지 5부 14장',
    '   - 장마다 오늘의 현장 · 아쉬운 질문 vs 좋은 질문 · 사유 워크숍 · 실천 체크리스트',
    '   - 부록: 실생활 AI 프롬프트 100선 (#001~#100, 8개 분야)',
    '',
    '■ 독서 후기 부탁드립니다',
    '   읽어 보신 뒤 짧은 독서 후기나 소감을 이 메일 회신이나 SNS 댓글(또는 유페이퍼 리뷰)로 들려주시면 큰 응원이 됩니다. 따뜻한 크리스마스 보내세요!',
    '',
    '■ 무단 재배포는 자제해 주세요',
    '   이 PDF는 선착순 100분께 드리는 크리스마스 선물입니다. 저작권은 저자 최대용에게 있으며,',
    '   파일 그대로를 다른 분께 다시 배포하거나 판매하는 것은 삼가 주시면 감사하겠습니다.',
    '   (인용하실 때에는 책 제목과 저자를 밝혀 주세요.)',
    '',
    '■ 유페이퍼에서 만나요',
    '   - 개정증보판 (9,900원): ' + BOOK_GIFT_UPAPER_V2_URL,
    '   - 초판 (무료): ' + BOOK_GIFT_UPAPER_V1_URL,
    '   - 작가 페이지: ' + BOOK_GIFT_AUTHOR_URL,
    '   ※ 유페이퍼 정식 판매 심사 진행 중일 수 있습니다.',
    '',
    '크리스마스 선물 페이지: ' + BOOK_GIFT_PAGE_URL,
    '',
    '최대용 (광명최짱 · 스마트 시니어플래너) 드림'
  ];

  var htmlBody = '<div style="margin:0;padding:0;background:#FBF4E8;">' +
    '<div style="max-width:620px;margin:0 auto;padding:22px 14px;font-family:\'Apple SD Gothic Neo\',\'Malgun Gothic\',Arial,sans-serif;">' +
    '<div style="background:#12233F;border-radius:18px 18px 0 0;padding:28px 26px;color:#F6E7C1;">' +
    '<div style="font-size:12px;letter-spacing:2px;color:#D9B45B;font-weight:700;">MERRY CHRISTMAS · 2026</div>' +
    '<div style="font-size:22px;font-weight:800;line-height:1.4;margin-top:10px;color:#FFFFFF;">🎁 크리스마스 선물이 도착했습니다</div>' +
    '<div style="font-size:14px;margin-top:10px;color:#C9D6EA;">《AI 시대, 생각하는 힘과 질문의 기술》 개정증보판</div>' +
    '</div>' +
    '<div style="background:#FFFFFF;padding:26px 24px;border-radius:0 0 18px 18px;border:1px solid #EADFC6;border-top:none;color:#2A2A2A;font-size:15px;line-height:1.75;">' +
    '<p style="margin:0 0 14px;">안녕하세요, <b>' + esc_(callName) + '</b>!<br>메리 크리스마스입니다. 🎄</p>' +
    '<p style="margin:0 0 14px;">최대용 작가의 첫 책 《AI 시대, 생각하는 힘과 질문의 기술》 <b>개정증보판(82쪽 · 실생활 AI 프롬프트 100선 수록)</b>을 선착순 100명 크리스마스 선물로 신청해 주셔서 진심으로 감사드립니다.</p>' +
    '<p style="margin:0 0 18px;">신청하신 순번은 <b>' + seq + '번</b>입니다. 첨부된 PDF 파일(<b>' + esc_(BOOK_GIFT_FILE_NAME) + '</b>, 3.4MB)을 열어 보시면 됩니다.</p>' +
    '<div style="background:#FBF6EA;border:1px solid #EADFC6;border-radius:12px;padding:14px 16px;margin:0 0 18px;font-size:14px;line-height:1.75;">' +
    '<b style="color:#8A5A12;">■ 책 소개</b><br>· 소크라테스의 산파술부터 데카르트의 방법적 회의, 디지털 윤리, 인문학적 인성, 바이브 코딩까지 <b>5부 14장</b><br>· 장마다 <b>오늘의 현장 · 아쉬운 질문 vs 좋은 질문 · 사유 워크숍 · 실천 체크리스트</b><br>· 부록: <b>실생활 AI 프롬프트 100선</b> (#001~#100, 8개 분야)</div>' +
    '<div style="background:#F3F8F4;border:1px solid #D7EBDD;border-radius:12px;padding:14px 16px;margin:0 0 18px;font-size:14px;line-height:1.75;">' +
    '<b style="color:#1B5E3C;">■ 독서 후기 부탁드립니다</b><br>읽어 보신 뒤 짧은 독서 후기나 소감을 <b>이 메일 회신</b>이나 <b>SNS 댓글</b>(또는 유페이퍼 리뷰)로 들려주시면 큰 응원이 됩니다. 따뜻한 크리스마스 보내세요!</div>' +
    '<p style="margin:0 0 16px;font-size:13.5px;color:#555;"><b>■ 무단 재배포는 자제해 주세요</b><br>이 PDF는 선착순 100분께 드리는 크리스마스 선물입니다. 저작권은 저자 최대용에게 있으며, 파일 그대로를 다른 분께 다시 배포하거나 판매하는 것은 삼가 주시면 감사하겠습니다. (인용하실 때에는 책 제목과 저자를 밝혀 주세요.)</p>' +
    '<div style="border-top:1px solid #EADFC6;padding-top:16px;font-size:14px;line-height:1.9;">' +
    '<b style="color:#12233F;">■ 유페이퍼에서 만나요</b><br>' +
    '· 개정증보판 (9,900원): <a href="' + BOOK_GIFT_UPAPER_V2_URL + '" style="color:#8A5A12;">' + BOOK_GIFT_UPAPER_V2_URL + '</a><br>' +
    '· 초판 (무료): <a href="' + BOOK_GIFT_UPAPER_V1_URL + '" style="color:#8A5A12;">' + BOOK_GIFT_UPAPER_V1_URL + '</a><br>' +
    '· 작가 페이지: <a href="' + BOOK_GIFT_AUTHOR_URL + '" style="color:#8A5A12;">' + BOOK_GIFT_AUTHOR_URL + '</a>' +
    '<div style="font-size:12.5px;color:#8A8A8A;margin-top:4px;">※ 유페이퍼 정식 판매 심사 진행 중일 수 있습니다.</div>' +
    '</div>' +
    '<p style="margin:16px 0 0;font-size:13px;color:#666;">크리스마스 선물 페이지: <a href="' + BOOK_GIFT_PAGE_URL + '" style="color:#8A5A12;">' + BOOK_GIFT_PAGE_URL + '</a></p>' +
    '<p style="margin:18px 0 0;font-size:15px;"><b>최대용</b> (광명최짱 · 스마트 시니어플래너) 드림</p>' +
    '</div></div></div>';

  MailApp.sendEmail({
    to: email,
    subject: subject,
    body: lines.join('\n'),
    htmlBody: htmlBody,
    attachments: [pdfBlob],
    name: '최대용 (광명최짱)'
  });
}

/* ============================== 내부 함수 ============================== */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSheet_(sheetName, headers) {
  var ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (err) {}
  if (!ss) ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) sheet = ss.insertSheet(sheetName);
  if (sheet.getLastRow() === 0) sheet.appendRow(headers);
  return sheet;
}

function parseBody_(e) {
  var raw = (e && e.postData && typeof e.postData.contents === 'string') ? e.postData.contents : '';
  if (raw) {
    try {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (err) {}
    try {
      var obj = {};
      raw.split('&').forEach(function (pair) {
        if (!pair) return;
        var idx = pair.indexOf('=');
        var key = decodeURIComponent((idx < 0 ? pair : pair.slice(0, idx)).replace(/\+/g, ' '));
        var val = idx < 0 ? '' : decodeURIComponent(pair.slice(idx + 1).replace(/\+/g, ' '));
        obj[key] = val;
      });
      if (Object.keys(obj).length) return obj;
    } catch (err2) {}
  }
  return (e && e.parameter) || {};
}

function text_(value, max) {
  var s = String(value == null ? '' : value);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (max && s.length > max) s = s.slice(0, max);
  return s;
}

function resolveCategory_(data) {
  var label = text_(data.categoryLabel, 120);
  if (label) return label;
  var code = text_(data.categoryCode || data.category, 60);
  if (code && CATEGORY_LABELS[code]) return CATEGORY_LABELS[code];
  return code || '기타 문의';
}

/** '=' 등으로 시작해도 수식이 아닌 글자로 저장되도록 앞에 ' 를 붙입니다. */
function guardCell_(value) {
  var s = String(value == null ? '' : value);
  if (/^[=+\-@]/.test(s)) return "'" + s;
  return s;
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sheetTabUrl_(sheet) {
  var url = 'https://docs.google.com/spreadsheets/d/' + SPREADSHEET_ID + '/edit';
  try {
    if (sheet && typeof sheet.getSheetId === 'function') url += '#gid=' + sheet.getSheetId();
  } catch (err) {}
  return url;
}

function sendNotification_(stamp, category, name, phone, email, message, rowNumber) {
  var sheetUrl = 'https://docs.google.com/spreadsheets/d/' + SPREADSHEET_ID + '/edit';
  var subject = '[이랑협동조합] 새 온라인 문의 접수 - ' + category + ' (' + name + ')';
  var lines = [
    'irangcoop.kr 온라인 상담 및 제휴 신청서로 새 문의가 접수되었습니다.',
    '',
    '■ 접수일시: ' + stamp + ' (KST)',
    '■ 문의 유형: ' + category,
    '■ 성함/기관명: ' + name,
    '■ 연락처: ' + phone,
    '■ 이메일: ' + (email || '(미입력)'),
    '',
    '■ 상세 문의 내용',
    message,
    '',
    '■ 접수현황 시트 (' + rowNumber + '행): ' + sheetUrl
  ];

  var htmlBody = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.7;color:#222">' +
    '<p><b>irangcoop.kr</b> 온라인 상담 및 제휴 신청서로 새 문의가 접수되었습니다.</p>' +
    '<table cellpadding="6" cellspacing="0" style="border-collapse:collapse;border:1px solid #ddd">' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd;white-space:nowrap">접수일시</th><td style="border:1px solid #ddd">' + esc_(stamp) + ' (KST)</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">문의 유형</th><td style="border:1px solid #ddd">' + esc_(category) + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">성함/기관명</th><td style="border:1px solid #ddd">' + esc_(name) + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">연락처</th><td style="border:1px solid #ddd">' + esc_(phone) + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">이메일</th><td style="border:1px solid #ddd">' + (email ? esc_(email) : '(미입력)') + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">상세 문의 내용</th><td style="border:1px solid #ddd">' + esc_(message).replace(/\n/g, '<br>') + '</td></tr>' +
    '</table>' +
    '<p style="margin-top:14px">접수현황 시트에서 확인하기: <a href="' + sheetUrl + '">' + sheetUrl + '</a></p>' +
    '</div>';

  MailApp.sendEmail({
    to: NOTIFY_EMAIL,
    subject: subject,
    body: lines.join('\n'),
    htmlBody: htmlBody,
    name: '이랑협동조합 홈페이지'
  });
}

function sendJoinNotification_(sheet, stamp, name, birth, phone, email, address, memberType, shares, interests, motivation, rowNumber) {
  var sheetUrl = sheetTabUrl_(sheet);
  var subject = '[이랑협동조합] 새 조합원 가입 신청 - ' + name + ' (' + memberType + ')';
  var lines = [
    'irangcoop.kr 조합원 가입 신청서로 새 조합원 가입 신청이 접수되었습니다.',
    '',
    '■ 신청일시: ' + stamp + ' (KST)',
    '■ 성명: ' + name,
    '■ 생년월일: ' + birth,
    '■ 연락처: ' + phone,
    '■ 이메일: ' + (email || '(미입력)'),
    '■ 주소: ' + address,
    '■ 조합원 유형: ' + memberType,
    '■ 희망 출자좌수: ' + shares + '좌',
    '■ 관심·활동 분야: ' + (interests || '(미선택)'),
    '',
    '■ 가입 동기 및 한마디',
    motivation || '(미입력)',
    '',
    '■ 개인정보 수집·이용 동의: 동의',
    '',
    '■ 조합원가입 시트 (' + rowNumber + '행): ' + sheetUrl
  ];

  var htmlBody = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.7;color:#222">' +
    '<p><b>irangcoop.kr</b> 조합원 가입 신청서로 새 가입 신청이 접수되었습니다.</p>' +
    '<table cellpadding="6" cellspacing="0" style="border-collapse:collapse;border:1px solid #ddd">' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd;white-space:nowrap">신청일시</th><td style="border:1px solid #ddd">' + esc_(stamp) + ' (KST)</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">성명</th><td style="border:1px solid #ddd">' + esc_(name) + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">생년월일</th><td style="border:1px solid #ddd">' + esc_(birth) + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">연락처</th><td style="border:1px solid #ddd">' + esc_(phone) + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">이메일</th><td style="border:1px solid #ddd">' + (email ? esc_(email) : '(미입력)') + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">주소</th><td style="border:1px solid #ddd">' + esc_(address) + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">조합원 유형</th><td style="border:1px solid #ddd">' + esc_(memberType) + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">희망 출자좌수</th><td style="border:1px solid #ddd">' + esc_(shares) + '좌</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">관심·활동 분야</th><td style="border:1px solid #ddd">' + (interests ? esc_(interests) : '(미선택)') + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">가입 동기 및 한마디</th><td style="border:1px solid #ddd">' + (motivation ? esc_(motivation).replace(/\n/g, '<br>') : '(미입력)') + '</td></tr>' +
    '<tr><th align="left" style="background:#f4f6f8;border:1px solid #ddd">개인정보 동의</th><td style="border:1px solid #ddd">동의</td></tr>' +
    '</table>' +
    '<p style="margin-top:14px">조합원가입 시트에서 확인하기: <a href="' + sheetUrl + '">' + sheetUrl + '</a></p>' +
    '</div>';

  MailApp.sendEmail({
    to: NOTIFY_EMAIL,
    subject: subject,
    body: lines.join('\n'),
    htmlBody: htmlBody,
    name: '이랑협동조합 홈페이지'
  });
}


/** 운영 점검용: 개정증보판 PDF 파일 접근 확인 (편집기에서 한 번 실행해 Drive 권한을 승인) */
function bookGiftAuthCheck() {
  var f = DriveApp.getFileById(getBookGiftFileId_());
  Logger.log('book_gift_auth_ok ' + f.getName() + ' ' + f.getSize());
}
