/**
 * [전환 준비본 · 라이브 미배포] 이랑협동조합 출결·시간투자 — Apps Script 백엔드 (소셜 로그인 전용)
 * ==========================================================================================
 * - Google + Kakao 2종(Supabase Auth) 전용입니다. PIN 인증 경로(verifyAuth / changePins /
 *   ADMIN_PIN / SUBADMIN_PIN / LEGACY_*)는 **완전히 제거**했습니다.
 * - 이 파일은 "feat/social-login-google-kakao" 브랜치에 커밋된 전환용 Code.gs와 같은 내용입니다.
 *   기존 시트의 Apps Script 프로젝트에 이 내용을 붙여넣고 "새 버전"으로 배포해야 반영됩니다.
 *   (기존 /exec URL은 유지됩니다. 라이브 배포 전에는 절대 덮어쓰지 마세요.)
 *
 * ■ 이 백엔드가 하는 일
 *   1) doGet(e)  : 상태 확인용 JSON만 반환(데이터 없음, JSONP 제거).
 *   2) doPost(e) : 모든 요청 본문에 token(Supabase access_token)이 있어야 함.
 *        - session / requestAccess : 로그인만 하면 됨(허용 여부 확인 / 승인 요청)
 *        - load                    : 허용계정에 등록된 조합원(일반 이상)
 *        - add / update / delete   : 부관리자 이상
 *        - addMember / setRole     : 관리자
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
 *     { action:'addMember'|'setRole', token, ... }     (관리자)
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

    var allowedActions = ['session', 'requestaccess', 'load', 'add', 'update', 'delete', 'addmember', 'setrole'];
    if (allowedActions.indexOf(action) === -1) {
      return respond_({
        ok: false,
        code: 'BAD_ACTION',
        error: '알 수 없는 요청이에요. (action: session, requestAccess, load, add, update, delete, addMember, setRole)'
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
    if (action === 'addmember' || action === 'setrole') requiredLevel = 'admin';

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
      setRole_(body);
      auditLog_(session, 'setRole', clean_(body.targetName) + ' → ' + clean_(body.role));
      var afterSet = getMembersAndRoles_();
      return respond_({ ok: true, members: afterSet.members, roles: afterSet.roles });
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
      status: clean_(row[4])
    });
  }
  return out;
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
  clearRolesCache_();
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
