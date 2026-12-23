/**
 * 이랑협동조합 출결·시간투자 — Google Apps Script 백엔드 (Code.gs)
 * ================================================================
 * 출결 웹앱(https://daeyongchoi.github.io/irang-coop/attendance/)이
 * Google 스프레드시트의 "출결 및 시간투자" 시트를 함께 읽고 쓰게 해 주는 스크립트입니다.
 *
 * ■ 준비 방법
 * 1. Google 스프레드시트를 하나 새로 만듭니다. (시트 이름은 상관없어요.
 *    스크립트가 "출결 및 시간투자" 시트를 자동으로 만들고 머리글도 넣어 줍니다.)
 * 2. 시트 메뉴에서 [확장 프로그램] → [Apps Script] 를 엽니다.
 * 3. 편집기에 있던 기본 코드를 모두 지우고, 이 파일 내용을 그대로 붙여넣은 뒤 저장합니다.
 * 4. 오른쪽 위 [배포] → [새 배포] → 유형 선택(웹 앱)
 *      - 설명: 이랑협동조합 출결 (아무거나)
 *      - 실행 계정: 나
 *      - 다음 사용자로 실행: 액세스 권한이 있는 사용자 → 액세스 권한: "모든 사용자"
 *    → [배포] → [액세스 승인] (처음 한 번 구글 계정 권한을 허용)
 * 5. 배포가 끝나면 나오는 웹 앱 URL(https://script.google.com/macros/s/.../exec)을 복사해
 *    출결 웹앱의 "공유 시트 연동 설정"에 붙여넣고 [저장하고 연결]을 누릅니다.
 *
 * ※ 코드를 고친 뒤에는 [배포] → [배포 관리] → 연필(수정) → 버전: 새 버전 → [배포] 로 다시 배포해야 반영됩니다.
 * ※ 스프레드시트에 바인딩하지 않고 별도 스크립트로 만들었다면 아래 SHEET_ID 에 스프레드시트 ID를 적어 주세요.
 *
 * ■ 시트 구성 ("출결 및 시간투자" 시트, A~G열)
 *   A 순번 | B 이름 | C 내용 | D 시작 시간 | E 종료 시간 | F 비고 | G 투자시간(시간)
 *
 * ■ 권한 ("멤버별 요약" 시트, A~D열)
 *   A 이름 | B 참여 횟수 | C 총 투자시간(시간) | D 권한(관리자 / 부관리자 / 일반)
 *   - 기본 접속 상태는 보기 전용(Read-Only)입니다.
 *   - 관리자(최대용): 모든 기능 + 조합원 추가 + 권한 관리 + PIN 변경
 *   - 부관리자: 출결 기록 등록·수정·삭제만 가능
 *   - PIN은 ScriptProperties(ADMIN_PIN / SUBADMIN_PIN)에만 저장하고 응답에 절대 포함하지 않습니다.
 *
 * ■ 웹앱과 주고받는 JSON
 *   GET  .../exec                       → { ok, records: [{ no, name, content, start, end, note, hours }], members: [...], roles: { 이름: '관리자'|'부관리자'|'일반' } }
 *   GET  .../exec?callback=함수이름     → 위 JSON을 JSONP로 감싸서 반환
 *   POST .../exec  (Content-Type: text/plain;charset=utf-8, 본문은 JSON)
 *     편집 요청에는 body.auth = { actor: '이름', pin: 'PIN' } 이 함께 옵니다.
 *     { "action": "verifyAuth", "auth": { actor, pin } }                 → { ok, actor, role }
 *     { "action": "add", "auth": {...}, "name": "...", "content": "...", "start": "2026-10-20T16:30", "end": "2026-10-20T18:30", "note": "..." }
 *     { "action": "update", "auth": {...}, "old": {...}, "new": {...} }
 *     { "action": "delete", "auth": {...}, "name": "...", "content": "...", "start": "2026-10-20T16:30", "end": "2026-10-20T18:30" }
 *     { "action": "addMember", "auth": {...}, "name": "..." }          → 멤버별 요약 시트 합계 행 위에 새 조합원 행 추가 (D열 = '일반')
 *     { "action": "setRole", "auth": {...}, "targetName": "...", "role": "부관리자"|"일반" } → { ok, members, roles }
 *     { "action": "changePins", "auth": {...}, "newAdminPin"?: "...", "newSubadminPin"?: "..." } → { ok }
 *     → { ok, records: [...], members: [...], addedMember?: "...", deleted?: 0|1, error?: "..." }
 *
 * ■ 조합원 명단과 권한
 *   "멤버별 요약" 시트 A2:D (합계·빈 칸 제외)를 조합원 명단과 권한으로 씁니다.
 *   시트가 없거나 비어 있으면 DEFAULT_MEMBERS(8명)를 씁니다.
 *   '최대용'은 시트에 없더라도 항상 '관리자'로 보장합니다.
 *   초기 PIN: 관리자 '0109', 부관리자 '1221' (ScriptProperties에 없을 때만 사용)
 */

var SHEET_NAME = '출결 및 시간투자';
var SUMMARY_SHEET_NAME = '멤버별 요약';
var SHEET_ID = ''; // 스프레드시트에 바인딩(확장 프로그램)해서 쓰면 비워 두세요. 별도 스크립트라면 스프레드시트 ID를 적어 주세요.

var DEFAULT_MEMBERS = ['최대용', '채준배', '진선임', '권영례', '예쑤잉', '송현모', '조유란', '신철'];
var HEADERS = ['순번', '이름', '내용', '시작 시간', '종료 시간', '비고', '투자시간(시간)'];
var SUMMARY_HEADERS = ['이름', '참여 횟수', '총 투자시간(시간)', '권한'];
var MAX_MEMBER = 20;

var MAX_CONTENT = 80;
var MAX_NOTE = 200;

// 권한
var ADMIN_NAME = '최대용';
var ROLE_ADMIN = '관리자';
var ROLE_SUBADMIN = '부관리자';
var ROLE_MEMBER = '일반';
var PROP_ADMIN_PIN = 'ADMIN_PIN';
var PROP_SUBADMIN_PIN = 'SUBADMIN_PIN';
var DEFAULT_ADMIN_PIN = '0109';
var DEFAULT_SUBADMIN_PIN = '1221';

/* ============================== 진입점 ============================== */

/** 기록 전체 읽기 (GET) */
function doGet(e) {
  e = e || {};
  try {
    var info = getMembersAndRoles_();
    return respond_({
      ok: true,
      records: readRecords_(),
      members: info.members,
      roles: info.roles
    }, e);
  } catch (err) {
    return respond_({ ok: false, error: errorMessage_(err) }, e);
  }
}

/** 기록 추가·수정·삭제, 조합원 추가, 권한/PIN 관리, 로그인 확인 (POST) */
function doPost(e) {
  e = e || {};
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    var body = parseBody_(e);
    var action = String(body.action == null ? '' : body.action).trim().toLowerCase();

    // 로그인 확인 — 관리자 또는 부관리자 PIN이 맞는지 알려 준다. (잠금 불필요)
    if (action === 'verifyauth') {
      var verifiedRole = verifyAuth_(body.auth, 'editor');
      return respond_({
        ok: true,
        actor: clean_(body.auth && body.auth.actor),
        role: verifiedRole
      }, e);
    }

    if (action !== 'add' && action !== 'delete' && action !== 'update' && action !== 'addmember' &&
        action !== 'setrole' && action !== 'changepins') {
      return respond_({ ok: false, error: '알 수 없는 요청이에요. (action: add, update, delete, addMember, setRole, changePins 또는 verifyAuth)' }, e);
    }

    // 권한 확인: 기록 편집은 관리자·부관리자, 조합원 추가·권한/PIN 관리는 관리자만
    var requiredLevel = (action === 'addmember' || action === 'setrole' || action === 'changepins') ? 'admin' : 'editor';
    verifyAuth_(body.auth, requiredLevel);

    hasLock = lock.tryLock(20000);
    if (!hasLock) {
      return respond_({ ok: false, error: '다른 조합원이 저장 중이에요. 잠시 후 다시 시도해 주세요.' }, e);
    }

    if (action === 'addmember') {
      var addedMember = addMember_(body);
      var afterAdd = getMembersAndRoles_();
      return respond_({
        ok: true,
        addedMember: addedMember,
        members: afterAdd.members,
        roles: afterAdd.roles,
        records: readRecords_()
      }, e);
    }

    if (action === 'setrole') {
      setRole_(body);
      var afterSet = getMembersAndRoles_();
      return respond_({
        ok: true,
        members: afterSet.members,
        roles: afterSet.roles
      }, e);
    }

    if (action === 'changepins') {
      changePins_(body);
      return respond_({ ok: true }, e);
    }

    var sheet = getSheet_();
    var list = readRecords_();

    if (action === 'update') {
      var oldTarget = normalizeInput_(body.old || {});
      var newRec = normalizeInput_(body['new'] || {});
      if (!oldTarget.name || !oldTarget.content || !oldTarget.start) {
        return respond_({ ok: false, error: '수정할 기존 기록 정보가 부족해요.' }, e);
      }
      validateRecord_(newRec);

      var oldIdx = -1;
      for (var u = 0; u < list.length; u++) {
        var cur = list[u];
        if (cur.name === oldTarget.name && cur.content === oldTarget.content && cur.start === oldTarget.start &&
            (!oldTarget.end || cur.end === oldTarget.end)) {
          oldIdx = u;
          break;
        }
      }
      if (oldIdx === -1) {
        return respond_({ ok: false, error: '수정하려는 기존 기록을 시트에서 찾지 못했어요. 새로고침 후 다시 시도해 주세요.' }, e);
      }

      for (var d = 0; d < list.length; d++) {
        if (d === oldIdx) continue;
        if (list[d].name === newRec.name && list[d].content === newRec.content && list[d].start === newRec.start) {
          return respond_({ ok: false, error: '같은 이름·내용·시작 시간의 기록이 이미 있어요.' }, e);
        }
      }

      list[oldIdx] = newRec;
      list.sort(compareRecords_);
      writeRecords_(sheet, list);
      return respond_({ ok: true, updated: newRec, records: readRecords_() }, e);
    }

    if (action === 'add') {
      var rec = normalizeInput_(body);
      validateRecord_(rec);

      var duplicate = false;
      for (var i = 0; i < list.length; i++) {
        if (list[i].name === rec.name && list[i].content === rec.content && list[i].start === rec.start) {
          duplicate = true;
          break;
        }
      }
      if (duplicate) {
        return respond_({ ok: false, error: '같은 이름·내용·시작 시간의 기록이 이미 있어요.' }, e);
      }

      list.push(rec);
      list.sort(compareRecords_);
      writeRecords_(sheet, list);
      return respond_({ ok: true, added: rec, records: readRecords_() }, e);
    }

    // action === 'delete' — 이름·내용·시작 시간(·종료 시간)이 모두 같은 기록 한 건을 지웁니다.
    var target = normalizeInput_(body);
    if (!target.name || !target.content || !target.start) {
      return respond_({ ok: false, error: '삭제할 기록 정보가 부족해요.' }, e);
    }

    var index = -1;
    for (var j = 0; j < list.length; j++) {
      var r = list[j];
      if (r.name === target.name && r.content === target.content && r.start === target.start &&
          (!target.end || r.end === target.end)) {
        index = j;
        break;
      }
    }
    if (index === -1) {
      // 이미 다른 사람이 지웠거나 없는 기록 → 오류 대신 현재 목록을 그대로 돌려줍니다.
      return respond_({ ok: true, deleted: 0, records: list, message: '이미 삭제된 기록이에요.' }, e);
    }

    list.splice(index, 1);
    list.sort(compareRecords_);
    writeRecords_(sheet, list);
    return respond_({ ok: true, deleted: 1, records: readRecords_() }, e);
  } catch (err) {
    return respond_({ ok: false, error: errorMessage_(err) }, e);
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

/* ============================== 응답 ============================== */

function respond_(payload, e) {
  var json = JSON.stringify(payload);
  var cb = e && e.parameter ? e.parameter.callback : '';
  if (cb && /^[A-Za-z_$][A-Za-z0-9_$]{0,80}$/.test(cb)) {
    // JSONP 요청 (script 태그로 읽을 때)
    return ContentService.createTextOutput(cb + '(' + json + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function errorMessage_(err) {
  if (err && err.message) return String(err.message);
  return String(err);
}

function parseBody_(e) {
  var raw = e && e.postData && e.postData.contents ? e.postData.contents : '';
  if (!raw) return {};
  try {
    var obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? obj : {};
  } catch (err) {
    return {};
  }
}

/* ============================== 시트 준비 ============================== */

function getSpreadsheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  if (SHEET_ID) return SpreadsheetApp.openById(SHEET_ID);
  throw new Error('스프레드시트를 찾을 수 없어요. 시트의 [확장 프로그램] → [Apps Script]에서 열거나, 코드의 SHEET_ID를 설정해 주세요.');
}

function getSheet_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  ensureHeader_(sheet);
  return sheet;
}

function ensureHeader_(sheet) {
  if (sheet.getLastRow() === 0) {
    writeHeader_(sheet);
    return;
  }
  var first = String(sheet.getRange(1, 1).getValue()).trim();
  if (first === HEADERS[0]) return;
  // 머리글이 없이 데이터가 바로 들어있는 시트라면 맨 위에 머리글 행을 넣습니다.
  sheet.insertRowBefore(1);
  writeHeader_(sheet);
}

function writeHeader_(sheet) {
  sheet.getRange(1, 1, 1, HEADERS.length)
    .setValues([HEADERS])
    .setFontWeight('bold')
    .setBackground('#1F2937')
    .setFontColor('#FFFFFF');
  sheet.setFrozenRows(1);
  var widths = [56, 84, 230, 140, 140, 320, 110];
  for (var c = 0; c < widths.length; c++) {
    sheet.setColumnWidth(c + 1, widths[c]);
  }
}

function sheetTimezone_() {
  try {
    var tz = getSpreadsheet_().getSpreadsheetTimeZone();
    if (tz) return tz;
  } catch (err) {}
  return Session.getScriptTimeZone() || 'Asia/Seoul';
}

/* ============================== 조합원 명단과 권한 ============================== */

/** "멤버별 요약" 시트 A2:D에서 조합원 명단과 권한을 읽는다. (합계·빈 칸 제외) */
function getMembersAndRoles_() {
  var members = [];
  var roles = {};
  try {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName(SUMMARY_SHEET_NAME);
    if (sheet && sheet.getLastRow() >= 2) {
      var lastRow = sheet.getLastRow();
      var values = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
      for (var i = 0; i < values.length; i++) {
        var name = clean_(values[i][0]);
        if (!name || name === '합계' || name === '이름') continue;
        if (members.indexOf(name) === -1) members.push(name);
        var sheetRole = clean_(values[i][3]);
        if (name === ADMIN_NAME) {
          roles[name] = ROLE_ADMIN;
        } else {
          roles[name] = (sheetRole === ROLE_SUBADMIN) ? ROLE_SUBADMIN : ROLE_MEMBER;
        }
      }
    }
  } catch (err) {}
  if (!members.length) members = DEFAULT_MEMBERS.slice();
  for (var k = 0; k < members.length; k++) {
    if (!roles[members[k]]) roles[members[k]] = ROLE_MEMBER;
  }
  // '최대용'은 시트에 없더라도 항상 관리자로 보장한다.
  if (members.indexOf(ADMIN_NAME) === -1) members.unshift(ADMIN_NAME);
  roles[ADMIN_NAME] = ROLE_ADMIN;
  return { members: members, roles: roles };
}

/** 조합원 이름 목록 (권한 제외) */
function getMembers_() {
  return getMembersAndRoles_().members;
}

/** "멤버별 요약" 시트를 찾고, 없으면 머리글과 함께 만든다. */
function getSummarySheet_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SUMMARY_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SUMMARY_SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, SUMMARY_HEADERS.length).setValues([SUMMARY_HEADERS])
      .setFontWeight('bold')
      .setBackground('#1F2937')
      .setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }
  ensureSummaryHeader_(sheet);
  return sheet;
}

/** "멤버별 요약" 시트 D1에 '권한' 머리글이 없으면 A~C열 머리글 서식으로 채운다. */
function ensureSummaryHeader_(sheet) {
  if (clean_(sheet.getRange(1, 4).getValue()) === '권한') return;
  sheet.getRange(1, 3).copyTo(
    sheet.getRange(1, 4),
    SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
    false
  );
  sheet.getRange(1, 4).setValue('권한');
}

/** 새 조합원을 "멤버별 요약" 시트 합계 행 바로 위에 추가하고 합계 범위를 넓힌다. */
function addMember_(body) {
  var name = clean_(body && body.name);
  if (!name) {
    throw new Error('추가할 조합원 이름을 입력해 주세요.');
  }
  if (/[\r\n]/.test(name)) {
    throw new Error('조합원 이름에는 줄바꿈을 넣을 수 없어요.');
  }
  if (name.length > MAX_MEMBER) {
    throw new Error('조합원 이름은 ' + MAX_MEMBER + '자까지 입력할 수 있어요.');
  }
  if (name === '합계' || name === '이름') {
    throw new Error('사용할 수 없는 이름이에요.');
  }
  var members = getMembers_();
  if (members.indexOf(name) !== -1) {
    throw new Error('이미 등록된 조합원이에요: ' + name);
  }

  var summary = getSummarySheet_();
  var lastRow = summary.getLastRow();
  var totalRow = -1;
  if (lastRow >= 1) {
    var colA = summary.getRange(1, 1, lastRow, 1).getValues();
    for (var i = 0; i < colA.length; i++) {
      if (clean_(colA[i][0]) === '합계') { totalRow = i + 1; break; }
    }
  }

  var insertRow;
  if (totalRow === -1) {
    // 합계 행이 없으면 마지막 행 뒤에 추가한다.
    insertRow = lastRow + 1;
  } else {
    insertRow = totalRow;
    summary.insertRowBefore(insertRow);
  }

  // 기존 조합원 행(바로 위 행)의 서식을 새 행에 맞춘다.
  if (insertRow > 2) {
    summary.getRange(insertRow - 1, 1, 1, 4).copyTo(
      summary.getRange(insertRow, 1, 1, 4),
      SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
      false
    );
  }

  summary.getRange(insertRow, 1, 1, 4).setValues([[
    name,
    "=COUNTIF('출결 및 시간투자'!$B$2:$B$1000,A" + insertRow + ")",
    "=SUMIF('출결 및 시간투자'!$B$2:$B$1000,A" + insertRow + ",'출결 및 시간투자'!$G$2:$G$1000)",
    ROLE_MEMBER
  ]]);

  // 합계 행의 SUM 범위를 새 조합원 행까지 포함하도록 갱신한다.
  if (totalRow !== -1) {
    var totalRowAfter = totalRow + 1;
    if (clean_(summary.getRange(totalRowAfter, 1).getValue()) === '합계') {
      var lastMemberRow = totalRowAfter - 1;
      summary.getRange(totalRowAfter, 2, 1, 2).setValues([[
        '=SUM(B2:B' + lastMemberRow + ')',
        '=SUM(C2:C' + lastMemberRow + ')'
      ]]);
    }
  }

  return name;
}

/* ============================== 인증 · 권한 · PIN ============================== */

function getAdminPin_() {
  var v = '';
  try { v = PropertiesService.getScriptProperties().getProperty(PROP_ADMIN_PIN); } catch (err) {}
  v = clean_(v);
  return v || DEFAULT_ADMIN_PIN;
}

function getSubadminPin_() {
  var v = '';
  try { v = PropertiesService.getScriptProperties().getProperty(PROP_SUBADMIN_PIN); } catch (err) {}
  v = clean_(v);
  return v || DEFAULT_SUBADMIN_PIN;
}

/**
 * auth = { actor, pin } 을 검증한다.
 *  - actor === '최대용' && roles['최대용'] === '관리자' && pin === 관리자 PIN → '관리자'
 *  - roles[actor] === '부관리자' && pin === 부관리자 PIN → '부관리자'
 *  - requiredLevel: 'admin' → 관리자만, 'editor' → 관리자 또는 부관리자
 *  - 실패 시 명확한 메시지로 throw (doPost의 catch에서 { ok:false, error } 로 응답)
 */
function verifyAuth_(auth, requiredLevel) {
  var actor = clean_(auth && auth.actor);
  var pin = String(auth && auth.pin != null ? auth.pin : '').trim();
  var info = getMembersAndRoles_();
  var role = '';

  if (actor === ADMIN_NAME && info.roles[ADMIN_NAME] === ROLE_ADMIN && pin !== '' && pin === getAdminPin_()) {
    role = ROLE_ADMIN;
  } else if (actor && info.roles[actor] === ROLE_SUBADMIN && pin !== '' && pin === getSubadminPin_()) {
    role = ROLE_SUBADMIN;
  }

  if (!role) {
    throw new Error('관리자 또는 부관리자 PIN을 확인해 주세요.');
  }
  if (requiredLevel === 'admin' && role !== ROLE_ADMIN) {
    throw new Error('관리자만 할 수 있는 작업이에요.');
  }
  return role;
}

/** 조합원 권한 변경 (관리자 전용). targetName이 '최대용'이면 변경 불가. */
function setRole_(body) {
  var targetName = clean_(body && body.targetName);
  var role = clean_(body && body.role);
  if (!targetName) {
    throw new Error('권한을 바꿀 조합원을 선택해 주세요.');
  }
  if (targetName === ADMIN_NAME) {
    throw new Error('관리자(최대용)의 권한은 변경할 수 없어요.');
  }
  if (role !== ROLE_SUBADMIN && role !== ROLE_MEMBER) {
    throw new Error('권한은 부관리자 또는 일반만 지정할 수 있어요.');
  }

  var summary = getSummarySheet_();
  var lastRow = summary.getLastRow();
  if (lastRow < 2) {
    throw new Error('멤버별 요약 시트에서 조합원을 찾지 못했어요: ' + targetName);
  }
  var colA = summary.getRange(2, 1, lastRow - 1, 1).getValues();
  var row = -1;
  for (var i = 0; i < colA.length; i++) {
    if (clean_(colA[i][0]) === targetName) { row = i + 2; break; }
  }
  if (row === -1) {
    throw new Error('멤버별 요약 시트에서 조합원을 찾지 못했어요: ' + targetName);
  }
  summary.getRange(row, 4).setValues([[role]]);
}

/** 관리자/부관리자 PIN 변경 (관리자 전용). 전달된 항목만 바꾼다. */
function changePins_(body) {
  var newAdminPin = body && body.newAdminPin != null ? String(body.newAdminPin).trim() : '';
  var newSubadminPin = body && body.newSubadminPin != null ? String(body.newSubadminPin).trim() : '';
  if (!newAdminPin && !newSubadminPin) {
    throw new Error('변경할 PIN을 입력해 주세요.');
  }
  if (newAdminPin) validatePin_(newAdminPin, '관리자');
  if (newSubadminPin) validatePin_(newSubadminPin, '부관리자');

  var props = PropertiesService.getScriptProperties();
  if (newAdminPin) props.setProperty(PROP_ADMIN_PIN, newAdminPin);
  if (newSubadminPin) props.setProperty(PROP_SUBADMIN_PIN, newSubadminPin);
}

function validatePin_(pin, label) {
  if (!/^[0-9A-Za-z]{4,12}$/.test(pin)) {
    throw new Error(label + ' PIN은 4~12자리 숫자 또는 영문이어야 해요.');
  }
}

/* ============================== 읽기 ============================== */

function readRecords_() {
  var sheet = getSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var tz = sheetTimezone_();
  var values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  var out = [];

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var name = clean_(row[1]);
    var content = clean_(row[2]);
    var start = toWallString_(row[3], tz);
    var end = toWallString_(row[4], tz);
    var note = clean_(row[5]);

    if (!name && !content && !start && !end) continue;

    out.push({
      no: 0,
      name: name,
      content: content,
      start: start,
      end: end,
      note: note,
      hours: hoursBetween_(start, end)
    });
  }

  out.sort(compareRecords_);
  for (var k = 0; k < out.length; k++) out[k].no = k + 1;
  return out;
}

/** 셀 값을 "YYYY-MM-DDTHH:mm" 문자열로 바꿉니다. */
function toWallString_(value, tz) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, tz, "yyyy-MM-dd'T'HH:mm");
  }
  if (typeof value === 'number' && isFinite(value)) {
    // 시간대가 없는 일련번호(엑셀·시트 직렬값) → UTC 기준으로 벽시계 그대로 읽습니다.
    var ms = Math.round((value - 25569) * 86400 * 1000);
    return Utilities.formatDate(new Date(ms), 'UTC', "yyyy-MM-dd'T'HH:mm");
  }
  return normalizeDT_(value);
}

function normalizeDT_(value) {
  var s = String(value == null ? '' : value).trim();
  if (!s) return '';
  var m = /^(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})[T\s]+(\d{1,2}):(\d{2})/.exec(s);
  if (!m) return '';
  return m[1] + '-' + pad2_(m[2]) + '-' + pad2_(m[3]) + 'T' + pad2_(m[4]) + ':' + m[5];
}

/** "YYYY-MM-DDTHH:mm" → 분(minute) 정수. 시간대와 무관한 벽시계 기준. */
function wallToMinutes_(value) {
  var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(value || ''));
  if (!m) return null;
  var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  if (isNaN(d.getTime())) return null;
  return Math.round(d.getTime() / 60000);
}

function hoursBetween_(start, end) {
  var a = wallToMinutes_(start);
  var b = wallToMinutes_(end);
  if (a === null || b === null || b <= a) return 0;
  return Math.round(((b - a) / 60) * 100) / 100;
}

function parseWallDate_(value, tz) {
  var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(value || ''));
  if (!m) return null;
  try {
    return Utilities.parseDate(m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5], tz, 'yyyy-MM-dd HH:mm');
  } catch (err) {
    return null;
  }
}

/* ============================== 쓰기 ============================== */

function writeRecords_(sheet, list) {
  var tz = sheetTimezone_();
  var lastRow = sheet.getLastRow();

  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, HEADERS.length).clearContent();
  }
  if (!list || !list.length) return;

  var rows = [];
  for (var i = 0; i < list.length; i++) {
    var rec = list[i];
    var startDate = parseWallDate_(rec.start, tz);
    var endDate = parseWallDate_(rec.end, tz);
    rows.push([
      i + 1,
      rec.name,
      rec.content,
      startDate || rec.start,
      endDate || rec.end,
      rec.note || '',
      hoursBetween_(rec.start, rec.end)
    ]);
  }

  sheet.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
  sheet.getRange(2, 4, rows.length, 2).setNumberFormat('yyyy-mm-dd hh:mm');
  sheet.getRange(2, 7, rows.length, 1).setNumberFormat('0.##');
}

/* ============================== 입력 검사 ============================== */

function normalizeInput_(body) {
  var src = (body && body.record && typeof body.record === 'object') ? body.record : (body || {});
  return {
    name: clean_(src.name),
    content: clean_(src.content),
    start: normalizeDT_(src.start),
    end: normalizeDT_(src.end),
    note: clean_(src.note)
  };
}

function validateRecord_(rec) {
  var members = getMembers_();
  if (members.indexOf(rec.name) === -1) {
    throw new Error('조합원 이름을 확인해 주세요.');
  }
  if (!rec.content) {
    throw new Error('내용을 입력해 주세요.');
  }
  if (rec.content.length > MAX_CONTENT) {
    throw new Error('내용은 ' + MAX_CONTENT + '자까지 입력할 수 있어요.');
  }
  if (rec.note.length > MAX_NOTE) {
    throw new Error('비고는 ' + MAX_NOTE + '자까지 입력할 수 있어요.');
  }
  if (!rec.start || !rec.end) {
    throw new Error('시작 시간과 종료 시간을 모두 입력해 주세요.');
  }
  var a = wallToMinutes_(rec.start);
  var b = wallToMinutes_(rec.end);
  if (a === null || b === null) {
    throw new Error('시간 형식을 확인해 주세요.');
  }
  if (b <= a) {
    throw new Error('종료 시간은 시작 시간보다 늦어야 해요.');
  }
}

/* ============================== 작은 도우미 ============================== */

function compareRecords_(a, b) {
  var s = String(a.start || '').localeCompare(String(b.start || ''));
  if (s !== 0) return s;
  var e = String(a.end || '').localeCompare(String(b.end || ''));
  if (e !== 0) return e;
  var n = String(a.name || '').localeCompare(String(b.name || ''));
  if (n !== 0) return n;
  return String(a.content || '').localeCompare(String(b.content || ''));
}

function clean_(v) {
  return String(v == null ? '' : v).trim();
}

function pad2_(n) {
  n = String(n);
  return n.length < 2 ? ('0' + n) : n;
}
