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
 * ■ 웹앱과 주고받는 JSON
 *   GET  .../exec                       → { ok, records: [{ no, name, content, start, end, note, hours }], updatedAt }
 *   GET  .../exec?callback=함수이름     → 위 JSON을 JSONP로 감싸서 반환
 *   POST .../exec  (Content-Type: text/plain;charset=utf-8, 본문은 JSON)
 *     { "action": "add", "name": "...", "content": "...", "start": "2026-10-20T16:30", "end": "2026-10-20T18:30", "note": "..." }
 *     { "action": "delete", "name": "...", "content": "...", "start": "2026-10-20T16:30", "end": "2026-10-20T18:30" }
 *     → { ok, records: [...], deleted?: 0|1, error?: "..." }
 */

var SHEET_NAME = '출결 및 시간투자';
var SHEET_ID = ''; // 스프레드시트에 바인딩(확장 프로그램)해서 쓰면 비워 두세요. 별도 스크립트라면 스프레드시트 ID를 적어 주세요.

var MEMBERS = ['최대용', '채준배', '진선임', '권영래', '예쑤잉', '송현모', '조유란'];
var HEADERS = ['순번', '이름', '내용', '시작 시간', '종료 시간', '비고', '투자시간(시간)'];

var MAX_CONTENT = 80;
var MAX_NOTE = 200;

/* ============================== 진입점 ============================== */

/** 기록 전체 읽기 (GET) */
function doGet(e) {
  e = e || {};
  try {
    var records = readRecords_();
    return respond_({
      ok: true,
      records: records,
      updatedAt: new Date().toISOString()
    }, e);
  } catch (err) {
    return respond_({ ok: false, error: errorMessage_(err) }, e);
  }
}

/** 기록 추가·삭제 (POST) */
function doPost(e) {
  e = e || {};
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    var body = parseBody_(e);
    var action = String(body.action == null ? '' : body.action).trim().toLowerCase();

    if (action !== 'add' && action !== 'delete' && action !== 'update') {
      return respond_({ ok: false, error: '알 수 없는 요청이에요. (action: add, update 또는 delete)' }, e);
    }

    hasLock = lock.tryLock(20000);
    if (!hasLock) {
      return respond_({ ok: false, error: '다른 조합원이 저장 중이에요. 잠시 후 다시 시도해 주세요.' }, e);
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
  if (MEMBERS.indexOf(rec.name) === -1) {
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
