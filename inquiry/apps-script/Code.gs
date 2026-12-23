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

/** 상태 확인용 (GET) */
function doGet(e) {
  e = e || {};
  var out = { ok: true, service: SERVICE_NAME };
  var callback = e.parameter && e.parameter.callback;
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
