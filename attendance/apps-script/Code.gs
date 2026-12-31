/**
 * 이랑협동조합 출결·시간투자 — Apps Script 백엔드 (소셜 로그인 전용 · 라이브)
 * ==========================================================================================
 * - Google + Kakao 2종(Supabase Auth) 전용입니다. PIN 인증 경로(verifyAuth / changePins /
 *   ADMIN_PIN / SUBADMIN_PIN / LEGACY_*)는 **완전히 제거**했습니다.
 * - 2026-12-25 소셜 로그인 라이브 전환(버전 5), 2026-12-28 관리자 지정·계정 승인 기능 추가(버전 6·7),
 *   2027-01-01 조합원 삭제(deleteMember) 기능 추가(버전 8).
 * - 이 파일은 DaeyongChoi/irang-coop 저장소 attendance/apps-script/Code.gs 와 같은 내용입니다.
 *   기존 시트의 Apps Script 프로젝트에 이 내용을 붙여넣고 "새 버전"으로 배포합니다(기존 /exec URL 유지).
 *   개인 이메일·카카오 ID·토큰은 이 파일에 두지 않습니다(모두 시트에만 저장).
 *
 * ■ 이 백엔드가 하는 일
 *   1) doGet(e)  : 상태 확인용 JSON만 반환(데이터 없음, JSONP 제거).
 *   2) doPost(e) : 모든 요청 본문에 token(Supabase access_token)이 있어야 함.
 *        - session / requestAccess : 로그인만 하면 됨(허용 여부 확인 / 승인 요청)
 *        - load                    : 허용계정에 등록된 조합원(일반 이상)
 *        - add / update / delete   : 부관리자 이상
 *        - addMember / setRole / deleteMember : 관리자
 *          (deleteMember: 최고관리자(최대용)·본인·마지막 관리자는 삭제 불가, 출결 기록이 남은 조합원은
 *           HAS_RECORDS로 차단(기록은 지우지 않음), 멤버별 요약 행 삭제 + 합계 SUM 수식 재계산,
 *           허용계정 활성 계정은 '중지' 처리, 감사로그 기록)
 *        - listAccounts / addAccount / setAccountStatus / approvePending : 관리자
 *          (허용계정·승인대기 관리 — 관리자 화면 「권한 관리 › 계정 관리」가 사용)
 *   3) 토큰 검증 : GET https://uzpqqgdawihgiqwpvndt.supabase.co/auth/v1/user
 *                  headers { apikey: <publishable key>, Authorization: 'Bearer ' + token }
 *                  → HTTP 200이면 유효(401/403은 AUTH_REQUIRED). 결과는 토큰 해시 기준 300초 캐시.
 *   4) 신원 매칭 : 새 시트 "허용계정" (A 이름 | B 제공자 | C 제공자 사용자 ID | D 이메일(선택) | E 상태 | F 메모)
 *                  상태가 "사용"(또는 빈칸)인 행 중
 *                   ① 제공자 + 제공자 사용자 ID 일치 (기본)
 *                   ② 이메일 일치 (선택 보조 — 구글처럼 이메일이 있는 제공자만)
 *                  으로 조합원 이름을 찾음.
 *                  - 이메일로만 일치했고 그 행의 C열이 비어 있으면, 이번 로그인의 제공자 사용자 ID를
 *                    C열에 자동으로 채워 넣습니다(첫 관리자 부트스트랩: 최대용/google/빈 ID/cdaeyong@gmail.com).
 *                  - 없으면 "승인대기" 시트에 기록하고 NOT_ALLOWED 응답(데이터 미반환).
 *   5) 역할      : "멤버별 요약" D열(관리자/부관리자/일반) + 최대용=관리자 고정 (서버가 결정)
 *                  - 관리자: 모든 권한(기록 편집 + 조합원 추가 + 권한 변경 + 계정 승인)
 *                  - 부관리자: 출결 기록 등록·수정·삭제 / 일반: 보기 전용
 *                  - 안전장치: 최대용은 관리자 고정(변경 불가), 마지막 관리자는 강등·계정 중지 불가
 *
 * ■ ScriptProperties (프로젝트 설정 > 스크립트 속성) — 모두 선택 사항
 *   SUPABASE_URL              (비우면 기본값 https://uzpqqgdawihgiqwpvndt.supabase.co)
 *   SUPABASE_PUBLISHABLE_KEY  (비우면 기본값 sb_publishable_S-E5XhAkxjXIgSfyKI5XLw_yS7j9G4-)
 *   WHITELIST_SHEET_NAME      = 허용계정        (비우면 기본값)
 *   PENDING_SHEET_NAME        = 승인대기
 *   AUDIT_SHEET_NAME          = 감사로그        (비우면 기본값 사용)
 *   ※ SUPABASE_SECRET_KEY(sb_secret_...)는 절대 넣지 않습니다. 이 스크립트는 publishable key만 씁니다.
 *
 * ■ 요청/응답
 *   GET  .../exec                         → { ok:true, service:'irangcoop-attendance', auth:'required' }
 *   POST .../exec  (text/plain;charset=utf-8, JSON)
 *     { action:'session', token }
 *        → { ok:true, user:{ name, role, provider } }
 *        → { ok:false, code:'NOT_ALLOWED'|'AUTH_REQUIRED'|'TOKEN_EXPIRED', error }
 *     { action:'requestAccess', token }  → { ok:true, pending:true }  (허용계정에 없을 때 승인대기 기록)
 *     { action:'load', token }           → { ok:true, records, members, roles, user }
 *     { action:'add'|'update'|'delete', token, ... }   (부관리자 이상)
 *     { action:'addMember'|'setRole'|'deleteMember', token, ... }   (관리자)
 *     { action:'deleteMember', token, name }  → { ok:true, deletedMember, suspendedAccounts, members, roles, accounts, pending }
 *                                              → { ok:false, code:'HAS_RECORDS', recordCount, error }  (출결 기록이 있어 삭제 차단)
 */

var SHEET_NAME = '출결 및 시간투자';
var SUMMARY_SHEET_NAME = '멤버별 요약';
var SHEET_ID = ''; // 스프레드시트에 바인딩(확장 프로그램)해서 쓰면 비워 두세요.

var DEFAULT_MEMBERS = ['최대용', '채준배', '진선임', '권영례', '예쑤잉', '송현모', '조유란', '신철'];
var HEADERS = ['순번', '이름', '내용', '시작 시간', '종료 시간', '비고', '투자시간(시간)'];
var SUMMARY_HEADERS = ['이름', '참여 횟수', '총 투자시간(시간)', '권한'];
var MAX_MEMBER = 20;
var MAX_CONTENT = 80;
var MAX_NOTE = 200;

var ADMIN_NAME = '최대용';
var ROLE_ADMIN = '관리자';
var ROLE_SUBADMIN = '부관리자';
var ROLE_MEMBER = '일반';

// 소셜 로그인 검증 설정 (Google + Kakao 2종 — Supabase Auth)
var DEFAULT_SUPABASE_URL = 'https://uzpqqgdawihgiqwpvndt.supabase.co';
var DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_S-E5XhAkxjXIgSfyKI5XLw_yS7j9G4-';
var WHITELIST_SHEET_NAME = '허용계정';
var PENDING_SHEET_NAME = '승인대기';
var AUDIT_SHEET_NAME = '감사로그';
var WHITELIST_HEADERS = ['이름', '제공자', '제공자 사용자 ID', '이메일(선택)', '상태', '메모'];
var PENDING_HEADERS = ['요청시각', '제공자', '제공자 사용자 ID', '이메일', '닉네임', '처리'];
var AUDIT_HEADERS = ['시각', '이름', '제공자', '이메일(마스킹)', 'action', '요약'];
var TOKEN_CACHE_SECONDS = 300;
var ROLE_CACHE_SECONDS = 60;
var SUPPORTED_PROVIDERS = ['google', 'kakao'];

var PROP_SUPABASE_URL = 'SUPABASE_URL';
var PROP_SUPABASE_KEY = 'SUPABASE_PUBLISHABLE_KEY';

/* ============================== 진입점 ============================== */

/** 상태 확인 전용 (GET). 데이터는 반환하지 않는다. */
function doGet(e) {
  return respond_({
    ok: true,
    service: 'irangcoop-attendance',
    auth: 'required',
    message: '로그인이 필요합니다.'
  });
}

/** 세션 확인·데이터 읽기·쓰기 (POST) — token 필수 */
function doPost(e) {
  e = e || {};
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    var body = parseBody_(e);
    var action = String(body.action == null ? '' : body.action).trim().toLowerCase();
    var token = clean_(body.token || body.access_token);

    var allowedActions = ['session', 'requestaccess', 'load', 'add', 'update', 'delete', 'addmember', 'setrole', 'deletemember',
      'listaccounts', 'addaccount', 'setaccountstatus', 'approvepending'];
    if (allowedActions.indexOf(action) === -1) {
      return respond_({
        ok: false,
        code: 'BAD_ACTION',
        error: '알 수 없는 요청이에요. (action: session, requestAccess, load, add, update, delete, addMember, setRole, deleteMember, listAccounts, addAccount, setAccountStatus, approvePending)'
      });
    }

    if (!token) {
      return respond_({ ok: false, code: 'AUTH_REQUIRED', error: '다시 로그인해 주세요.' });
    }

    /* ---------- 1) 로그인 확인만 필요한 액션 ---------- */
    if (action === 'session' || action === 'requestaccess') {
      var identity = verifySupabaseToken_(token);
      var member = resolveMember_(identity);
      if (!member) {
        // 허용계정에 없음 → 승인대기 기록 후 거부
        appendPending_(identity);
        if (action === 'requestaccess') {
          return respond_({ ok: true, pending: true, message: '관리자 승인을 기다리고 있어요.' });
        }
        return respond_({ ok: false, code: 'NOT_ALLOWED', error: '관리자 승인을 기다리고 있어요.', pending: true });
      }
      if (action === 'requestaccess') {
        return respond_({ ok: true, pending: false, user: { name: member.name, role: member.role, provider: identity.provider } });
      }
      return respond_({
        ok: true,
        user: { name: member.name, role: member.role, provider: identity.provider }
      });
    }

    /* ---------- 2) 권한 수준 결정 후 토큰 검증 ---------- */
    var requiredLevel = 'member';
    if (action === 'add' || action === 'update' || action === 'delete') requiredLevel = 'editor';
    if (action === 'addmember' || action === 'setrole' || action === 'deletemember' || action === 'listaccounts' ||
        action === 'addaccount' || action === 'setaccountstatus' || action === 'approvepending') requiredLevel = 'admin';

    var session = requireAuth_(token, requiredLevel);

    /* ---------- 3) 읽기 ---------- */
    if (action === 'load') {
      var info = getMembersAndRoles_();
      return respond_({
        ok: true,
        records: readRecords_(),
        members: info.members,
        roles: info.roles,
        user: { name: session.name, role: session.role, provider: session.provider }
      });
    }

    if (action === 'listaccounts') {
      // 관리자 전용 목록 읽기 — 시트를 바꾸지 않으므로 잠금 없이 반환
      return respond_(adminStatePayload_());
    }

    /* ---------- 4) 쓰기 — 잠금 ---------- */
    hasLock = lock.tryLock(20000);
    if (!hasLock) {
      return respond_({ ok: false, error: '다른 조합원이 저장 중이에요. 잠시 후 다시 시도해 주세요.' });
    }

    if (action === 'addmember') {
      var addedMember = addMember_(body);
      auditLog_(session, 'addMember', addedMember);
      var afterAdd = getMembersAndRoles_();
      return respond_({
        ok: true,
        addedMember: addedMember,
        members: afterAdd.members,
        roles: afterAdd.roles,
        records: readRecords_()
      });
    }

    if (action === 'setrole') {
      setRole_(body, session);
      auditLog_(session, 'setRole', clean_(body.targetName) + ' → ' + clean_(body.role));
      return respond_(adminStatePayload_());
    }

    if (action === 'addaccount') {
      var addedAcct = addAccount_(body, session);
      auditLog_(session, 'addAccount', addedAcct.name + ' · ' + addedAcct.provider +
        (addedAcct.email ? ' · ' + maskEmail_(addedAcct.email) : '') +
        (addedAcct.providerUserId ? ' · ID=' + maskId_(addedAcct.providerUserId) : ''));
      return respond_(adminStatePayload_());
    }

    if (action === 'setaccountstatus') {
      var changedAcct = setAccountStatus_(body, session);
      auditLog_(session, 'setAccountStatus', changedAcct.name + ' · ' + changedAcct.provider + ' → ' + changedAcct.status);
      return respond_(adminStatePayload_());
    }

    if (action === 'approvepending') {
      var approved = approvePending_(body, session);
      auditLog_(session, 'approvePending', approved.name + ' · ' + approved.provider + ' · ID=' + maskId_(approved.providerUserId) + ' · ' + approved.role);
      return respond_(adminStatePayload_());
    }

    if (action === 'deletemember') {
      var deleted = deleteMember_(body, session);
      if (deleted && deleted.code === 'HAS_RECORDS') {
        // 출결 기록이 남아 있으면 삭제하지 않고 차단한다(기록은 절대 지우지 않음)
        return respond_(deleted);
      }
      auditLog_(session, 'deleteMember', deleted.name + ' · 명단에서 삭제 · 출결 기록 0건(보존) · 허용계정 ' +
        deleted.suspendedAccounts + '개 중지');
      var afterDelete = adminStatePayload_();
      afterDelete.deletedMember = deleted.name;
      afterDelete.suspendedAccounts = deleted.suspendedAccounts;
      return respond_(afterDelete);
    }

    var sheet = getSheet_();
    var list = readRecords_();

    if (action === 'update') {
      var oldTarget = normalizeInput_(body.old || {});
      var newRec = normalizeInput_(body['new'] || {});
      if (!oldTarget.name || !oldTarget.content || !oldTarget.start) {
        return respond_({ ok: false, error: '수정할 기존 기록 정보가 부족해요.' });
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
        return respond_({ ok: false, error: '수정하려는 기존 기록을 시트에서 찾지 못했어요. 새로고침 후 다시 시도해 주세요.' });
      }

      for (var d = 0; d < list.length; d++) {
        if (d === oldIdx) continue;
        if (list[d].name === newRec.name && list[d].content === newRec.content && list[d].start === newRec.start) {
          return respond_({ ok: false, error: '같은 이름·내용·시작 시간의 기록이 이미 있어요.' });
        }
      }

      list[oldIdx] = newRec;
      list.sort(compareRecords_);
      writeRecords_(sheet, list);
      auditLog_(session, 'update', newRec.name + ' · ' + newRec.content);
      return respond_({ ok: true, updated: newRec, records: readRecords_() });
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
        return respond_({ ok: false, error: '같은 이름·내용·시작 시간의 기록이 이미 있어요.' });
      }

      list.push(rec);
      list.sort(compareRecords_);
      writeRecords_(sheet, list);
      auditLog_(session, 'add', rec.name + ' · ' + rec.content);
      return respond_({ ok: true, added: rec, records: readRecords_() });
    }

    // action === 'delete'
    var target = normalizeInput_(body);
    if (!target.name || !target.content || !target.start) {
      return respond_({ ok: false, error: '삭제할 기록 정보가 부족해요.' });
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
      return respond_({ ok: true, deleted: 0, records: list, message: '이미 삭제된 기록이에요.' });
    }

    list.splice(index, 1);
    list.sort(compareRecords_);
    writeRecords_(sheet, list);
    auditLog_(session, 'delete', target.name + ' · ' + target.content);
    return respond_({ ok: true, deleted: 1, records: readRecords_() });
  } catch (err) {
    if (err && err.authCode) {
      return respond_({ ok: false, code: err.authCode, error: errorMessage_(err) });
    }
    return respond_({ ok: false, error: errorMessage_(err) });
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

/* ============================== 응답 ============================== */

function respond_(payload) {
  // JSONP 제거: callback 파라미터를 무시하고 항상 JSON만 반환
  return ContentService.createTextOutput(JSON.stringify(payload))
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

/* ============================== 인증 (Supabase 토큰) ============================== */

function getScriptProps_() {
  return PropertiesService.getScriptProperties();
}

function getAuthConfig_() {
  var url = DEFAULT_SUPABASE_URL;
  var key = DEFAULT_SUPABASE_PUBLISHABLE_KEY;
  try {
    var props = getScriptProps_();
    var pu = clean_(props.getProperty(PROP_SUPABASE_URL));
    var pk = clean_(props.getProperty(PROP_SUPABASE_KEY));
    if (pu) url = pu;
    if (pk) key = pk;
  } catch (err) {}
  if (!url || !key) {
    throw new Error('인증 설정(SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY)이 없어요.');
  }
  return { url: url.replace(/\/+$/, ''), key: key };
}

function makeAuthError_(code, message) {
  var err = new Error(message);
  err.authCode = code;
  return err;
}

/**
 * Supabase access_token 검증.
 *  GET {SUPABASE_URL}/auth/v1/user  headers: apikey(publishable), Authorization: Bearer <token>
 *  200 → { uid, email, provider, providerUserId, nickname }
 *  결과는 토큰 해시 기준 300초 캐시.
 */
function verifySupabaseToken_(token) {
  token = clean_(token);
  if (!token || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    throw makeAuthError_('AUTH_REQUIRED', '다시 로그인해 주세요.');
  }

  var cache = null;
  var cacheKey = tokenCacheKey_(token);
  try {
    cache = CacheService.getScriptCache();
    var hit = cache.get(cacheKey);
    if (hit) {
      try { return JSON.parse(hit); } catch (ignore) {}
    }
  } catch (err) {}

  var cfg = getAuthConfig_();
  var res;
  try {
    res = UrlFetchApp.fetch(cfg.url + '/auth/v1/user', {
      method: 'get',
      headers: {
        'apikey': cfg.key,
        'Authorization': 'Bearer ' + token
      },
      muteHttpExceptions: true
    });
  } catch (netErr) {
    throw makeAuthError_('AUTH_UNAVAILABLE', '로그인 확인 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }

  var code = res.getResponseCode();
  if (code !== 200) {
    if (code === 401 || code === 403) {
      throw makeAuthError_('AUTH_REQUIRED', '로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
    throw makeAuthError_('AUTH_UNAVAILABLE', '로그인 확인에 실패했어요. (' + code + ')');
  }

  var user;
  try {
    user = JSON.parse(res.getContentText());
  } catch (parseErr) {
    throw makeAuthError_('AUTH_UNAVAILABLE', '로그인 확인 응답을 읽지 못했어요.');
  }

  var identity = identityFromSupabaseUser_(user);
  if (SUPPORTED_PROVIDERS.indexOf(identity.provider) === -1) {
    throw makeAuthError_('AUTH_REQUIRED', '구글 또는 카카오 로그인만 사용할 수 있어요.');
  }
  if (!identity.providerUserId) {
    throw makeAuthError_('AUTH_UNAVAILABLE', '로그인 사용자 정보를 확인하지 못했어요.');
  }
  try {
    if (cache) cache.put(cacheKey, JSON.stringify(identity), TOKEN_CACHE_SECONDS);
  } catch (ignore2) {}
  return identity;
}

function tokenCacheKey_(token) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < digest.length; i++) {
    var b = (digest[i] + 256) % 256;
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return 'tok_' + hex.slice(0, 40);
}

/** Supabase /auth/v1/user 응답 → { uid, email, provider, providerUserId, nickname } */
function identityFromSupabaseUser_(user) {
  user = user || {};
  var appMeta = (user.app_metadata && typeof user.app_metadata === 'object') ? user.app_metadata : {};
  var userMeta = (user.user_metadata && typeof user.user_metadata === 'object') ? user.user_metadata : {};
  var rawProvider = clean_(appMeta.provider || '').toLowerCase();
  var idents = Array.isArray(user.identities) ? user.identities : [];

  var chosen = null;
  for (var i = 0; i < idents.length; i++) {
    if (clean_(idents[i] && idents[i].provider).toLowerCase() === rawProvider) { chosen = idents[i]; break; }
  }
  if (!chosen && idents.length) chosen = idents[0];

  var provider = normalizeProvider_(chosen ? chosen.provider : rawProvider);
  var providerUserId = clean_(chosen && chosen.id);
  var identityData = (chosen && chosen.identity_data && typeof chosen.identity_data === 'object') ? chosen.identity_data : {};

  if (!providerUserId) providerUserId = clean_(identityData.sub || identityData.provider_id || user.id);

  var email = clean_(user.email || identityData.email || '').toLowerCase();
  var nickname = clean_(userMeta.nickname || userMeta.name || userMeta.full_name || identityData.nickname || identityData.name || identityData.full_name || '');

  return {
    uid: clean_(user.id),
    email: email,
    provider: provider,
    providerUserId: providerUserId,
    nickname: nickname
  };
}

function normalizeProvider_(p) {
  p = clean_(p).toLowerCase();
  if (p === 'google') return 'google';
  if (p === 'kakao') return 'kakao';
  return p; // 구글·카카오 외 제공자(예: naver)는 SUPPORTED_PROVIDERS 검사에서 거부된다
}

/**
 * 허용계정 시트에서 신원 매칭.
 * 1) 제공자 + 제공자 사용자 ID 일치(상태 '사용')
 * 2) 이메일 일치(상태 '사용', 이메일이 있을 때만)
 * 이메일로만 일치했고 그 행의 제공자 사용자 ID가 비어 있으면 자동으로 채워 넣는다(부트스트랩).
 * 정확히 한 이름으로만 매칭되면 { name, role } 반환, 없으면 null.
 */
function resolveMember_(identity) {
  if (!identity) return null;
  var rows = readWhitelistRows_();
  var nameById = '';
  var nameByEmail = '';
  var emailRow = null;

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!isActiveStatus_(r.status)) continue;
    if (!r.name) continue;
    var rowProvider = normalizeProvider_(r.provider);
    if (rowProvider === identity.provider && r.providerUserId && r.providerUserId === identity.providerUserId) {
      if (nameById && nameById !== r.name) {
        throw makeAuthError_('NOT_ALLOWED', '계정 매칭이 겹쳐 관리자 확인이 필요해요.');
      }
      nameById = r.name;
    }
    if (identity.email && r.email && r.email === identity.email && rowProvider === identity.provider) {
      if (nameByEmail && nameByEmail !== r.name) {
        throw makeAuthError_('NOT_ALLOWED', '계정 매칭이 겹쳐 관리자 확인이 필요해요.');
      }
      if (nameByEmail !== r.name) emailRow = r;
      nameByEmail = r.name;
    }
  }

  var name = nameById || nameByEmail;
  if (!name) return null;

  // 첫 로그인 부트스트랩: 이메일로만 일치한 행의 빈 ID칸에 제공자 사용자 ID를 자동 기록
  if (!nameById && emailRow && !emailRow.providerUserId) {
    var clash = false;
    for (var k = 0; k < rows.length; k++) {
      if (normalizeProvider_(rows[k].provider) === identity.provider &&
          rows[k].providerUserId === identity.providerUserId && rows[k].name !== emailRow.name) {
        clash = true;
        break;
      }
    }
    if (!clash) bindProviderUserId_(emailRow.row, identity.providerUserId);
  }

  var info = getMembersAndRolesCached_();
  if (info.members.indexOf(name) === -1) {
    throw makeAuthError_('NOT_ALLOWED', '조합원 명단에서 이름을 찾지 못했어요: ' + name);
  }
  return { name: name, role: info.roles[name] || ROLE_MEMBER };
}

/** 허용계정 C열(제공자 사용자 ID)이 비어 있을 때 첫 로그인 값으로 채운다. */
function bindProviderUserId_(rowNumber, providerUserId) {
  if (!rowNumber || rowNumber < 2 || !providerUserId) return;
  var lock = LockService.getScriptLock();
  var got = false;
  try {
    got = lock.tryLock(10000);
    if (!got) return;
    var sheet = getSpreadsheet_().getSheetByName(whitelistSheetName_());
    if (!sheet || sheet.getLastRow() < rowNumber) return;
    var cell = sheet.getRange(rowNumber, 3);
    if (clean_(cell.getValue())) return; // 그사이 다른 요청이 채웠으면 그대로 둔다
    cell.setValue(providerUserId);
  } catch (err) {
    // 자동 기록 실패가 로그인을 막지 않게 한다
  } finally {
    if (got) { try { lock.releaseLock(); } catch (ignore) {} }
  }
}

function isActiveStatus_(status) {
  var s = clean_(status).toLowerCase();
  return s === '' || s === '사용' || s === 'y' || s === 'yes' || s === 'ok' || s === '활성';
}

/**
 * 토큰 검증 + 허용계정 + 역할 검사.
 * level: 'member' | 'editor' | 'admin'
 * 반환: { name, role, email, provider, providerUserId, uid }
 */
function requireAuth_(token, level) {
  var identity = verifySupabaseToken_(token);
  var member = resolveMember_(identity);
  if (!member) {
    appendPending_(identity);
    throw makeAuthError_('NOT_ALLOWED', '조합원만 이용할 수 있어요. 관리자 승인을 기다리고 있어요.');
  }
  var role = member.role;
  if (level === 'admin' && role !== ROLE_ADMIN) {
    throw makeAuthError_('FORBIDDEN', '관리자만 할 수 있는 작업이에요.');
  }
  if (level === 'editor' && role !== ROLE_ADMIN && role !== ROLE_SUBADMIN) {
    throw makeAuthError_('FORBIDDEN', '관리자 또는 부관리자만 할 수 있는 작업이에요.');
  }
  return {
    name: member.name,
    role: role,
    email: identity.email,
    provider: identity.provider,
    providerUserId: identity.providerUserId,
    uid: identity.uid
  };
}

/** "멤버별 요약" 기반 members/roles를 60초 캐시 (역할 변경 직후 반영을 위해 짧게) */
function getMembersAndRolesCached_() {
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
    var hit = cache.get('roles_v1');
    if (hit) {
      try { return JSON.parse(hit); } catch (ignore) {}
    }
  } catch (err) {}
  var info = getMembersAndRoles_();
  try {
    if (cache) cache.put('roles_v1', JSON.stringify(info), ROLE_CACHE_SECONDS);
  } catch (ignore2) {}
  return info;
}

function clearRolesCache_() {
  try { CacheService.getScriptCache().remove('roles_v1'); } catch (err) {}
}

/* ---------- 허용계정 · 승인대기 · 감사로그 시트 ---------- */

function getOrCreateAuxSheet_(name, headers, headerBg) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold')
      .setBackground(headerBg || '#1F2937')
      .setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function whitelistSheetName_() {
  try {
    return clean_(getScriptProps_().getProperty('WHITELIST_SHEET_NAME')) || WHITELIST_SHEET_NAME;
  } catch (err) { return WHITELIST_SHEET_NAME; }
}
function pendingSheetName_() {
  try {
    return clean_(getScriptProps_().getProperty('PENDING_SHEET_NAME')) || PENDING_SHEET_NAME;
  } catch (err) { return PENDING_SHEET_NAME; }
}
function auditSheetName_() {
  try {
    return clean_(getScriptProps_().getProperty('AUDIT_SHEET_NAME')) || AUDIT_SHEET_NAME;
  } catch (err) { return AUDIT_SHEET_NAME; }
}

/** 허용계정 시트 읽기 → [{ row, name, provider, providerUserId, email, status }] */
function readWhitelistRows_() {
  var sheetName = whitelistSheetName_();
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    getOrCreateAuxSheet_(sheetName, WHITELIST_HEADERS, '#1E5E35');
    return [];
  }
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var name = clean_(row[0]);
    if (!name) continue;
    out.push({
      row: i + 2,
      name: name,
      provider: clean_(row[1]).toLowerCase(),
      providerUserId: clean_(row[2]),
      email: clean_(row[3]).toLowerCase(),
      status: clean_(row[4]),
      note: clean_(row[5])
    });
  }
  return out;
}

/** 승인대기 시트 읽기 → [{ row, requestedAt, provider, providerUserId, email, nickname, status, waiting }] */
function readPendingRows_() {
  var sheetName = pendingSheetName_();
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
  var tz = sheetTimezone_();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var provider = normalizeProvider_(clean_(r[1]));
    var providerUserId = clean_(r[2]);
    var nickname = clean_(r[4]);
    var handled = clean_(r[5]);
    if (!provider && !providerUserId && !nickname) continue;
    var waiting = (handled === '' || handled === '대기');
    var reqRaw = r[0];
    var requestedAt = '';
    if (reqRaw instanceof Date && !isNaN(reqRaw.getTime())) {
      requestedAt = Utilities.formatDate(reqRaw, tz, 'yyyy-MM-dd HH:mm');
    } else {
      requestedAt = clean_(reqRaw);
    }
    out.push({
      row: i + 2,
      requestedAt: requestedAt,
      provider: provider,
      providerUserId: providerUserId,
      email: clean_(r[3]).toLowerCase(),
      nickname: nickname,
      status: waiting ? '대기' : handled,
      waiting: waiting
    });
  }
  return out;
}

/** 관리자(관리자 권한) 응답용 — 조합원·역할·허용계정·승인대기를 한 번에 */
function adminStatePayload_() {
  var info = getMembersAndRoles_();
  return {
    ok: true,
    members: info.members,
    roles: info.roles,
    accounts: readWhitelistRows_(),
    pending: readPendingRows_()
  };
}

/** 감사로그용 ID 마스킹(끝 4자리만 보임) */
function maskId_(id) {
  id = clean_(id);
  if (!id) return '';
  if (id.length <= 4) return '***';
  return '***' + id.slice(-4);
}

/** 허용되지 않은 로그인 시도 → 승인대기 시트에 한 번만 기록 */
function appendPending_(identity) {
  if (!identity) return;
  try {
    var sheet = getOrCreateAuxSheet_(pendingSheetName_(), PENDING_HEADERS, '#7C2D12');
    var lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      var from = Math.max(2, lastRow - 49);
      var recent = sheet.getRange(from, 2, lastRow - from + 1, 2).getValues();
      for (var i = 0; i < recent.length; i++) {
        if (normalizeProvider_(recent[i][0]) === identity.provider && clean_(recent[i][1]) === identity.providerUserId) {
          return; // 이미 대기 중
        }
      }
    }
    var tz = sheetTimezone_();
    var now = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');
    sheet.appendRow([
      now,
      identity.provider,
      identity.providerUserId,
      identity.email || '',
      identity.nickname || '',
      '대기'
    ]);
  } catch (err) {
    // 기록 실패가 로그인 흐름을 막지 않게 함
  }
}

/** 쓰기 성공 시 감사로그 한 줄 (실패해도 본 작업은 성공 처리) */
function auditLog_(session, action, detail) {
  try {
    var sheet = getOrCreateAuxSheet_(auditSheetName_(), AUDIT_HEADERS, '#334155');
    var tz = sheetTimezone_();
    var now = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');
    sheet.appendRow([
      now,
      session && session.name ? session.name : '',
      session && session.provider ? session.provider : '',
      maskEmail_(session && session.email),
      action,
      String(detail || '').slice(0, 120)
    ]);
  } catch (err) {}
}

function maskEmail_(email) {
  email = clean_(email);
  if (!email) return '';
  var at = email.indexOf('@');
  if (at <= 0) return '***';
  var id = email.slice(0, at);
  var domain = email.slice(at);
  if (id.length <= 2) return id.charAt(0) + '***' + domain;
  return id.slice(0, 2) + '***' + domain;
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
        } else if (sheetRole === ROLE_ADMIN) {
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
  if (members.indexOf(ADMIN_NAME) === -1) members.unshift(ADMIN_NAME);
  roles[ADMIN_NAME] = ROLE_ADMIN;
  return { members: members, roles: roles };
}

function getMembers_() {
  return getMembersAndRoles_().members;
}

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

function ensureSummaryHeader_(sheet) {
  if (clean_(sheet.getRange(1, 4).getValue()) === '권한') return;
  sheet.getRange(1, 3).copyTo(
    sheet.getRange(1, 4),
    SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
    false
  );
  sheet.getRange(1, 4).setValue('권한');
}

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
    insertRow = lastRow + 1;
  } else {
    insertRow = totalRow;
    summary.insertRowBefore(insertRow);
  }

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

  clearRolesCache_();
  return name;
}

/** "멤버별 요약" D열에 조합원 권한을 쓴다. */
function setMemberRole_(targetName, role) {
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
  clearRolesCache_();
}

/**
 * 조합원 권한 변경 (관리자 전용 — doPost에서 requireAuth_(token,'admin') 통과 후 호출).
 *  - 관리자 / 부관리자 / 일반 세 가지를 지정할 수 있다.
 *  - 최고관리자(최대용)는 관리자 고정 — 실수로 강등되지 않게 변경 불가.
 *  - 안전장치: 관리자 권한을 빼서 관리자가 0명이 되는(마지막 관리자 강등) 변경은 거부.
 */
function setRole_(body, session) {
  var targetName = clean_(body && body.targetName);
  var role = clean_(body && body.role);
  if (!targetName) {
    throw new Error('권한을 바꿀 조합원을 선택해 주세요.');
  }
  if (targetName === ADMIN_NAME) {
    throw new Error('최고관리자(최대용)의 권한은 변경할 수 없어요. (최소 1명의 관리자를 지키는 안전장치)');
  }
  if (role !== ROLE_ADMIN && role !== ROLE_SUBADMIN && role !== ROLE_MEMBER) {
    throw new Error('권한은 관리자, 부관리자, 일반 중에서 선택해 주세요.');
  }

  var info = getMembersAndRoles_();
  if (info.members.indexOf(targetName) === -1) {
    throw new Error('멤버별 요약 시트에서 조합원을 찾지 못했어요: ' + targetName);
  }

  // 안전장치: 관리자를 0명으로 만드는 변경 금지
  var currentRole = info.roles[targetName] || ROLE_MEMBER;
  if (currentRole === ROLE_ADMIN && role !== ROLE_ADMIN) {
    var adminCount = 0;
    for (var k = 0; k < info.members.length; k++) {
      if ((info.roles[info.members[k]] || ROLE_MEMBER) === ROLE_ADMIN) adminCount++;
    }
    if (adminCount <= 1) {
      throw new Error('관리자가 최소 1명은 있어야 해요. 마지막 관리자는 일반·부관리자로 바꿀 수 없어요.');
    }
  }

  setMemberRole_(targetName, role);
}

/**
 * 허용계정에 소셜 로그인 계정을 관리자가 직접 추가한다 (관리자 전용).
 *  - 구글: 이메일을 넣으면 첫 로그인 때 제공자 사용자 ID가 자동 기록된다(이메일 매칭).
 *          제공자 사용자 ID를 알면 함께 넣어도 된다.
 *  - 카카오: 제공자 사용자 ID 필수 (카카오는 이메일을 받지 않으므로).
 *  - role을 함께 주면 "멤버별 요약" D열 권한도 바꾼다(관리자로 바로 지정 가능).
 */
function addAccount_(body, session) {
  body = body || {};
  var name = clean_(body.name);
  var provider = normalizeProvider_(clean_(body.provider));
  var providerUserId = clean_(body.providerUserId);
  var email = clean_(body.email).toLowerCase();
  var role = clean_(body.role);
  var note = clean_(body.note);

  if (!name) throw new Error('조합원 이름을 선택해 주세요.');
  var info = getMembersAndRoles_();
  if (info.members.indexOf(name) === -1) throw new Error('조합원 명단에 없는 이름이에요: ' + name);
  if (SUPPORTED_PROVIDERS.indexOf(provider) === -1) throw new Error('로그인 방법은 구글(google) 또는 카카오(kakao)만 등록할 수 있어요.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('이메일 형식을 확인해 주세요.');
  if (provider === 'google' && !email && !providerUserId) {
    throw new Error('구글 계정은 이메일을 입력해 주세요. 첫 로그인 때 사용자 ID가 자동으로 연결돼요.');
  }
  if (provider === 'kakao' && !providerUserId) {
    throw new Error('카카오 계정은 제공자 사용자 ID(숫자)가 필요해요. 먼저 카카오로 로그인하면 승인대기에 나타나며, 그 줄에서 바로 승인할 수 있어요.');
  }
  if (providerUserId.length > 64) throw new Error('제공자 사용자 ID가 너무 길어요.');
  if (email.length > 120) throw new Error('이메일이 너무 길어요.');
  if (role) {
    if (role !== ROLE_ADMIN && role !== ROLE_SUBADMIN && role !== ROLE_MEMBER) {
      throw new Error('권한은 관리자, 부관리자, 일반 중에서 선택해 주세요.');
    }
    if (name === ADMIN_NAME && role !== ROLE_ADMIN) {
      throw new Error('최고관리자(최대용)의 권한은 관리자로 고정되어 있어요.');
    }
  }
  if (note.length > MAX_NOTE) throw new Error('메모는 ' + MAX_NOTE + '자까지 입력할 수 있어요.');

  var rows = readWhitelistRows_();
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var rp = normalizeProvider_(r.provider);
    if (providerUserId && rp === provider && r.providerUserId === providerUserId && r.name !== name) {
      throw new Error('이미 다른 조합원(' + r.name + ')에게 등록된 계정이에요. 그 계정을 먼저 중지해 주세요.');
    }
    if (email && rp === provider && r.email === email && r.name !== name) {
      throw new Error('이미 다른 조합원(' + r.name + ')에게 등록된 이메일이에요.');
    }
    if (rp === provider && r.name === name) {
      var sameId = !!(providerUserId && r.providerUserId && r.providerUserId === providerUserId);
      var sameEmail = !!(email && r.email && r.email === email);
      if (sameId || sameEmail) {
        throw new Error(name + ' 님의 같은 ' + (provider === 'google' ? '구글' : '카카오') + ' 계정이 이미 등록되어 있어요. (허용계정 ' + r.row + '행)');
      }
    }
  }

  var sheet = getOrCreateAuxSheet_(whitelistSheetName_(), WHITELIST_HEADERS, '#1E5E35');
  var memoParts = [];
  if (note) memoParts.push(note);
  memoParts.push('관리자 ' + (session && session.name ? session.name : '') + ' 등록 (' +
    Utilities.formatDate(new Date(), sheetTimezone_(), 'yyyy-MM-dd HH:mm') + ')');
  var newRow = sheet.getLastRow() + 1;
  sheet.getRange(newRow, 1, 1, 6).setValues([[
    name,
    provider,
    providerUserId,
    email,
    '사용',
    memoParts.join(' · ').slice(0, 300)
  ]]);

  if (role && name !== ADMIN_NAME) {
    setMemberRole_(name, role);
  }
  return { name: name, provider: provider, providerUserId: providerUserId, email: email, role: role || '' };
}

/**
 * 허용계정 사용/중지 변경 (관리자 전용).
 *  - 행을 지우지 않고 E열 상태만 '사용' / '중지'로 바꿔 기록·이력을 보존한다.
 *  - 안전장치: 관리자 계정이 모두 중지되어 아무도 관리할 수 없게 되는 경우는 거부.
 */
function setAccountStatus_(body, session) {
  body = body || {};
  var row = parseInt(body.row, 10);
  var status = clean_(body.status);
  if (!(row >= 2)) throw new Error('변경할 계정을 찾지 못했어요. 새로고침 후 다시 시도해 주세요.');
  if (status !== '사용' && status !== '중지') throw new Error('상태는 사용 또는 중지로만 바꿀 수 있어요.');

  var sheet = getOrCreateAuxSheet_(whitelistSheetName_(), WHITELIST_HEADERS, '#1E5E35');
  if (sheet.getLastRow() < row) throw new Error('변경할 계정을 찾지 못했어요. 새로고침 후 다시 시도해 주세요.');
  var cur = sheet.getRange(row, 1, 1, 6).getValues()[0];
  var name = clean_(cur[0]);
  var provider = normalizeProvider_(clean_(cur[1]));
  if (!name) throw new Error('변경할 계정을 찾지 못했어요. 새로고침 후 다시 시도해 주세요.');

  if (status === '중지' && isActiveStatus_(clean_(cur[4]))) {
    var info = getMembersAndRoles_();
    var rows = readWhitelistRows_();
    var targetIsAdmin = (name === ADMIN_NAME) || info.roles[name] === ROLE_ADMIN;
    if (targetIsAdmin) {
      var otherAdminAccounts = 0;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].row === row) continue;
        if (!isActiveStatus_(rows[i].status)) continue;
        if (rows[i].name === ADMIN_NAME || info.roles[rows[i].name] === ROLE_ADMIN) otherAdminAccounts++;
      }
      if (otherAdminAccounts < 1) {
        throw new Error('마지막 관리자 계정은 중지할 수 없어요. 관리자가 최소 1개 계정으로 로그인할 수 있어야 해요.');
      }
    }
  }

  sheet.getRange(row, 5).setValue(status);
  return { name: name, provider: provider, status: status };
}

/**
 * 승인대기 한 줄을 승인한다 (관리자 전용).
 *  - 허용계정에 (이름, 제공자, 제공자 사용자 ID, 이메일, 상태=사용) 행을 추가하고(이미 있으면 상태를 '사용'으로),
 *    승인대기 F열 "처리"를 '승인 — …'으로 바꾼다.
 *  - 조합원 이름(name)과 권한(role)을 함께 받아 권한도 바로 지정할 수 있다(예: 관리자).
 */
function approvePending_(body, session) {
  body = body || {};
  var prow = parseInt(body.pendingRow, 10);
  var name = clean_(body.name);
  var role = clean_(body.role) || ROLE_MEMBER;
  var requestedPid = clean_(body.providerUserId);
  if (!(prow >= 2)) throw new Error('승인할 대기 요청을 찾지 못했어요. 새로고침 후 다시 시도해 주세요.');
  if (!name) throw new Error('승인할 조합원을 선택해 주세요.');
  var info = getMembersAndRoles_();
  if (info.members.indexOf(name) === -1) throw new Error('조합원 명단에 없는 이름이에요: ' + name);
  if (role !== ROLE_ADMIN && role !== ROLE_SUBADMIN && role !== ROLE_MEMBER) {
    throw new Error('권한은 관리자, 부관리자, 일반 중에서 선택해 주세요.');
  }
  if (name === ADMIN_NAME && role !== ROLE_ADMIN) {
    throw new Error('최고관리자(최대용)의 권한은 관리자로 고정되어 있어요.');
  }

  var psheet = getOrCreateAuxSheet_(pendingSheetName_(), PENDING_HEADERS, '#7C2D12');
  if (psheet.getLastRow() < prow) throw new Error('승인할 대기 요청을 찾지 못했어요. 새로고침 후 다시 시도해 주세요.');
  var cur = psheet.getRange(prow, 1, 1, 6).getValues()[0];
  var provider = normalizeProvider_(clean_(cur[1]));
  var providerUserId = clean_(cur[2]);
  var email = clean_(cur[3]).toLowerCase();
  var nickname = clean_(cur[4]);
  var handled = clean_(cur[5]);
  if (requestedPid && requestedPid !== providerUserId) {
    throw new Error('대기 요청의 제공자 사용자 ID가 달라졌어요. 새로고침 후 다시 시도해 주세요.');
  }
  if (!provider || SUPPORTED_PROVIDERS.indexOf(provider) === -1 || !providerUserId) {
    throw new Error('대기 요청 정보가 부족해 승인할 수 없어요. 새로고침 후 다시 시도해 주세요.');
  }
  if (handled && handled !== '대기') {
    throw new Error('이미 처리된 요청이에요: ' + handled);
  }

  var wsheet = getOrCreateAuxSheet_(whitelistSheetName_(), WHITELIST_HEADERS, '#1E5E35');
  var rows = readWhitelistRows_();
  var existing = null;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (normalizeProvider_(r.provider) === provider && r.providerUserId === providerUserId) {
      if (r.name !== name) {
        throw new Error('같은 계정이 이미 다른 조합원(' + r.name + ')에게 등록되어 있어요.');
      }
      existing = r;
      break;
    }
  }

  var nowText = Utilities.formatDate(new Date(), sheetTimezone_(), 'yyyy-MM-dd HH:mm');
  var accountRow;
  if (existing) {
    // 이미 있는 행(중지 상태 등)을 다시 '사용'으로 되돌린다
    wsheet.getRange(existing.row, 5).setValue('사용');
    if (email && !existing.email) wsheet.getRange(existing.row, 4).setValue(email);
    accountRow = existing.row;
  } else {
    accountRow = wsheet.getLastRow() + 1;
    var memo = '관리자 ' + (session && session.name ? session.name : '') + ' 승인 (' + nowText + ')' +
      (nickname ? ' · 닉네임: ' + nickname.slice(0, 40) : '');
    wsheet.getRange(accountRow, 1, 1, 6).setValues([[
      name,
      provider,
      providerUserId,
      email,
      '사용',
      memo.slice(0, 300)
    ]]);
  }
  psheet.getRange(prow, 6).setValue('승인 — 허용계정 ' + accountRow + '행 등록 (' + nowText + ')');

  if (name !== ADMIN_NAME) {
    setMemberRole_(name, role);
  }
  return { name: name, provider: provider, providerUserId: providerUserId, role: role };
}

/**
 * 출결 및 시간투자 시트에서 해당 이름의 기록 건수를 센다(읽기만 함).
 */
function countMemberRecords_(name) {
  var sheet = getSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  var values = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
  var n = 0;
  for (var i = 0; i < values.length; i++) {
    if (clean_(values[i][0]) === name) n++;
  }
  return n;
}

/**
 * 조합원 삭제 (관리자 전용 — doPost에서 requireAuth_(token,'admin')을 먼저 통과해야 호출된다).
 *  - 보호 규칙: 최고관리자(최대용) 삭제 불가 / 본인 삭제 불가 / 마지막 관리자 삭제 불가.
 *  - 출결 기록 보존: '출결 및 시간투자'에 그 이름의 기록이 하나라도 있으면 삭제하지 않고
 *    { ok:false, code:'HAS_RECORDS', recordCount, error } 를 돌려준다. 기록을 지우는 방법은 없다.
 *  - '멤버별 요약'에서 그 조합원 행을 지우고, '합계' 행의 SUM 수식 범위를 남은 조합원에 맞게 다시 쓴다.
 *  - '허용계정'에서 그 이름의 활성 계정은 행을 지우지 않고 상태를 '중지'로 바꾼다(메모에 사유 기록).
 *  - 권한 캐시를 비운다(삭제된 이름으로는 바로 로그인·기록이 막히도록).
 *  반환(성공): { name, suspendedAccounts }
 */
function deleteMember_(body, session) {
  body = body || {};
  var name = clean_(body.name || body.targetName);
  if (!name) {
    throw new Error('삭제할 조합원을 선택해 주세요.');
  }
  if (name === '합계' || name === '이름') {
    throw new Error('삭제할 수 없는 이름이에요.');
  }
  if (name === ADMIN_NAME) {
    throw new Error('최고관리자(최대용)는 삭제할 수 없어요. (최소 1명의 관리자를 지키는 안전장치)');
  }
  if (session && session.name && name === session.name) {
    throw new Error('본인은 삭제할 수 없어요. 다른 관리자에게 요청해 주세요.');
  }

  var info = getMembersAndRoles_();
  if (info.members.indexOf(name) === -1) {
    throw new Error('조합원 명단에서 이름을 찾지 못했어요: ' + name);
  }
  var currentRole = info.roles[name] || ROLE_MEMBER;
  if (currentRole === ROLE_ADMIN) {
    var otherAdmins = 0;
    for (var a = 0; a < info.members.length; a++) {
      var m = info.members[a];
      if (m !== name && (info.roles[m] || ROLE_MEMBER) === ROLE_ADMIN) otherAdmins++;
    }
    if (otherAdmins === 0) {
      throw new Error('관리자가 최소 1명은 있어야 해요. 마지막 관리자는 삭제할 수 없어요.');
    }
  }

  // 1) 출결 기록이 남아 있으면 삭제하지 않고 차단한다(기록 보존이 기본).
  var recordCount = countMemberRecords_(name);
  if (recordCount > 0) {
    return {
      ok: false,
      code: 'HAS_RECORDS',
      recordCount: recordCount,
      error: name + ' 님은 출결 기록이 ' + recordCount + '건 있어 삭제할 수 없어요. 과거 기록을 지키기 위해 기록이 있는 조합원은 삭제하지 않아요. 기록을 먼저 삭제한 뒤 다시 시도해 주세요.'
    };
  }

  // 2) 명단(멤버별 요약)에서 행을 지운다 — 여기서부터 시트가 바뀐다.
  var removedRow = removeMemberRow_(name);
  if (!removedRow) {
    throw new Error('멤버별 요약 시트에서 조합원을 찾지 못했어요: ' + name);
  }

  // 3) 허용계정의 활성 계정을 중지한다(행은 보존, 메모에 사유 기록).
  var suspended = suspendAccountsFor_(name, session);

  clearRolesCache_();
  return { name: name, suspendedAccounts: suspended };
}

/**
 * '멤버별 요약'에서 조합원 행을 지우고 '합계' 행의 SUM 범위를 남은 조합원에 맞게 다시 쓴다.
 *  - 합계 행은 B=SUM(B2:B<마지막 조합원 행>), C=SUM(C2:C<마지막 조합원 행>)을 유지한다.
 */
function removeMemberRow_(name) {
  var summary = getSummarySheet_();
  var lastRow = summary.getLastRow();
  if (lastRow < 2) return 0;
  var colA = summary.getRange(2, 1, lastRow - 1, 1).getValues();
  var row = -1;
  for (var i = 0; i < colA.length; i++) {
    if (clean_(colA[i][0]) === name) { row = i + 2; break; }
  }
  if (row === -1) return 0;

  summary.deleteRow(row);

  var afterLast = summary.getLastRow();
  var totalRow = -1;
  if (afterLast >= 1) {
    var allA = summary.getRange(1, 1, afterLast, 1).getValues();
    for (var k = 0; k < allA.length; k++) {
      if (clean_(allA[k][0]) === '합계') { totalRow = k + 1; break; }
    }
  }
  if (totalRow !== -1) {
    var lastMemberRow = totalRow - 1;
    if (lastMemberRow >= 2) {
      summary.getRange(totalRow, 2, 1, 2).setValues([[
        '=SUM(B2:B' + lastMemberRow + ')',
        '=SUM(C2:C' + lastMemberRow + ')'
      ]]);
    } else {
      summary.getRange(totalRow, 2, 1, 2).setValues([[0, 0]]);
    }
  }
  return row;
}

/**
 * '허용계정'에서 해당 이름의 활성 계정(상태 사용/빈칸)을 '중지'로 바꾼다.
 *  - 행은 지우지 않고 상태만 바꿔 이력을 보존하며, F열 메모에 사유를 덧붙인다.
 *  반환: 중지한 계정 수
 */
function suspendAccountsFor_(name, session) {
  var rows = readWhitelistRows_();
  var targets = [];
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].name === name && isActiveStatus_(rows[i].status)) targets.push(rows[i]);
  }
  if (!targets.length) return 0;

  var sheet = getOrCreateAuxSheet_(whitelistSheetName_(), WHITELIST_HEADERS, '#1E5E35');
  var nowText = Utilities.formatDate(new Date(), sheetTimezone_(), 'yyyy-MM-dd HH:mm');
  var who = (session && session.name) ? session.name : '';
  for (var k = 0; k < targets.length; k++) {
    var r = targets[k];
    sheet.getRange(r.row, 5).setValue('중지');
    var memo = r.note ? (r.note + ' · ') : '';
    memo += '조합원 삭제로 자동 중지 (' + nowText + (who ? ', 관리자 ' + who : '') + ')';
    sheet.getRange(r.row, 6).setValue(memo.slice(0, 300));
  }
  return targets.length;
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

function toWallString_(value, tz) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, tz, "yyyy-MM-dd'T'HH:mm");
  }
  if (typeof value === 'number' && isFinite(value)) {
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
