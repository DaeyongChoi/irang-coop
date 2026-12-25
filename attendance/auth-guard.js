/*!
 * [전환 준비본 · 라이브 미반영] 이랑협동조합 출결관리 — 프런트 로그인 가드 (auth-guard.js)
 * =====================================================================
 * 로그인 제공자: Google + Kakao 2종(Supabase Auth) — 네이버 제외 확정(2026-12-25).
 *
 * 역할
 *   1) Supabase Auth(구글·카카오) 로그인 시작/로그아웃
 *   2) 로그인 세션(access_token)을 Apps Script 요청 본문에 실어 보냄
 *      (만료 임박 시 supabase-js 자동 갱신 + AUTH_REQUIRED면 refreshSession() 1회 재시도)
 *   3) Apps Script의 {action:'session'} 결과(조합원 이름·역할)로 화면을 연다
 *   4) NOT_ALLOWED → 승인대기 화면 상태, AUTH_REQUIRED(재시도 후에도 실패) → 로그인 화면으로
 *
 * ⚠️ 이 파일은 "화면"만 다룹니다. 실제 잠금은 Apps Script(Code.gs)가 합니다.
 *    - 여기서 하는 숨김/표시는 사용자 편의이며, 우회해도 서버가 거부합니다.
 *    - 토큰·비밀값을 console.log로 찍지 않습니다.
 *
 * 붙이는 방법 (attendance/ 파일 구성)
 *   config.js  →  config.auth.js  →  auth-guard.js  →  index.html 본문 스크립트
 *   config.auth.js 는 window.IRANG_AUTH_CONFIG 를 정의하는 공개 설정 파일입니다
 *   (drafts/supabase-config.js 와 같은 내용, 비밀값 아님).
 */
(function (global) {
  'use strict';

  var SUPABASE_ESM_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
  var STATE = { LOADING: 'loading', SIGNED_OUT: 'signed_out', PENDING: 'pending', READY: 'ready', ERROR: 'error' };
  var ALLOWED_PROVIDERS = ['google', 'kakao'];
  var API_TIMEOUT_MS = 15000;

  var state = STATE.LOADING;
  var supabase = null;
  var member = null;        // { name, role, provider }
  var listeners = [];
  var initPromise = null;
  var authSubscribed = false;
  var redirecting = false;
  var readyHandler = null;

  function cfg() {
    var c = global.IRANG_AUTH_CONFIG;
    if (!c || typeof c !== 'object') throw new Error('IRANG_AUTH_CONFIG가 없어요.');
    if (!c.supabaseUrl || !c.supabasePublishableKey || !c.apiUrl) {
      throw new Error('IRANG_AUTH_CONFIG에 supabaseUrl / supabasePublishableKey / apiUrl이 필요해요.');
    }
    return c;
  }

  function setState(next, detail) {
    state = next;
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i]({ state: state, member: member, detail: detail || null }); } catch (e) {}
    }
  }

  function onChange(fn) {
    if (typeof fn === 'function') listeners.push(fn);
  }

  function providerToSupabase(provider) {
    var p = String(provider || '').toLowerCase();
    if (ALLOWED_PROVIDERS.indexOf(p) === -1) {
      throw new Error('구글 또는 카카오 로그인만 사용할 수 있어요: ' + provider);
    }
    return p;
  }

  function goLogin() {
    if (redirecting) return;
    var c = global.IRANG_AUTH_CONFIG || {};
    if (!c.loginUrl) return;
    redirecting = true;
    global.location.replace(c.loginUrl);
  }

  /** supabase-js 를 CDN에서 동적 로드하고 PKCE 클라이언트를 만든다. */
  function ensureClient() {
    var c = cfg();
    if (supabase) return Promise.resolve(supabase);
    return import(SUPABASE_ESM_URL).then(function (mod) {
      if (!mod || typeof mod.createClient !== 'function') throw new Error('Supabase 라이브러리를 불러오지 못했어요.');
      supabase = mod.createClient(c.supabaseUrl, c.supabasePublishableKey, {
        auth: {
          flowType: 'pkce',          // 인증 코드 가로채기 방지
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,  // OAuth 복귀 시 세션 처리
          storageKey: 'irang_supabase_auth_v1'
        }
      });
      if (!authSubscribed) {
        authSubscribed = true;
        supabase.auth.onAuthStateChange(function (event) {
          if (event === 'SIGNED_OUT') {
            member = null;
            clearAttendanceCaches();
            setState(STATE.SIGNED_OUT);
          }
          // SIGNED_IN / TOKEN_REFRESHED 는 init()·apiCall()의 검증 흐름에서 처리
        });
      }
      return supabase;
    });
  }

  /** Supabase OAuth 시작 (로그인 화면의 버튼 → 이 함수) */
  function signIn(provider) {
    var sbProvider;
    try { sbProvider = providerToSupabase(provider); } catch (e) { return Promise.reject(e); }
    return ensureClient().then(function (client) {
      var c = cfg();
      return client.auth.signInWithOAuth({
        provider: sbProvider,
        options: {
          redirectTo: c.redirectTo || (global.location.origin + '/attendance/'),
          scopes: sbProvider === 'google' ? 'email profile' : undefined
        }
      }).then(function (res) {
        if (res && res.error) throw new Error(res.error.message || '로그인을 시작하지 못했어요.');
        return res;
      });
    });
  }

  function signOut() {
    return ensureClient().then(function (client) {
      return client.auth.signOut().catch(function () {});
    }).then(function () {
      member = null;
      clearAttendanceCaches();
      setState(STATE.SIGNED_OUT);
      goLogin();
    });
  }

  /** 로그아웃·계정 전환 시 이 브라우저에 남은 출결 페이지 캐시 삭제 */
  function clearAttendanceCaches() {
    try {
      global.localStorage.removeItem('irang_shared_cache_v1'); // 기록 캐시
      global.localStorage.removeItem('irang_api_url_v1');       // 예전 ?api= 저장값
      global.localStorage.removeItem('irang_auth_v1');
      global.sessionStorage.removeItem('irang_auth_v1');        // 예전 PIN 세션
    } catch (e) {}
  }

  /** 현재 세션의 access_token (만료 임박 시 supabase-js가 갱신) */
  function getAccessToken(forceRefresh) {
    return ensureClient().then(function (client) {
      var p = forceRefresh ? client.auth.refreshSession() : client.auth.getSession();
      return p.then(function (res) {
        if (res && res.error) throw new Error(res.error.message || '세션을 확인하지 못했어요.');
        var session = res && res.data ? res.data.session : null;
        if (!session || !session.access_token) throw new Error('로그인이 필요해요.');
        return session.access_token;
      });
    });
  }

  /** 지금 세션이 있는지(로그인 화면에서 이미 로그인한 경우를 건너뛰기 위한 확인용) */
  function hasSession() {
    return ensureClient().then(function (client) {
      return client.auth.getSession().then(function (res) {
        var session = res && res.data ? res.data.session : null;
        return !!(session && session.access_token);
      });
    }).catch(function () { return false; });
  }

  /**
   * Apps Script 호출 래퍼.
   *  본문: { action, token, ...payload }  Content-Type: text/plain (CORS preflight 회피, 기존 방식 유지)
   *  AUTH_REQUIRED → 토큰 강제 갱신 후 1회 재시도, 그래도 실패하면 로그인 화면으로 보낸다.
   *  NOT_ALLOWED  → 승인대기 상태(PENDING)로 바꾼다.
   */
  function apiCall(action, payload, opts) {
    opts = opts || {};
    var c = cfg();
    function once(forceRefresh) {
      return getAccessToken(forceRefresh).then(function (token) {
        var body = {};
        if (payload && typeof payload === 'object') {
          for (var k in payload) { if (Object.prototype.hasOwnProperty.call(payload, k)) body[k] = payload[k]; }
        }
        body.action = action;
        body.token = token;
        var ctrl = null;
        var timer = 0;
        var options = {
          method: 'POST',
          redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(body)
        };
        try {
          if (typeof AbortController === 'function') {
            ctrl = new AbortController();
            options.signal = ctrl.signal;
            timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, opts.timeoutMs || API_TIMEOUT_MS);
          }
        } catch (e) {}
        return fetch(c.apiUrl + (c.apiUrl.indexOf('?') === -1 ? '?' : '&') + 't=' + Date.now(), options)
          .then(function (res) {
            if (timer) clearTimeout(timer);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.text();
          }, function (err) {
            if (timer) clearTimeout(timer);
            throw new Error('응답 시간이 길어요.');
          })
          .then(function (txt) {
            var data;
            try { data = JSON.parse(txt); } catch (e) { throw new Error('응답을 읽지 못했어요.'); }
            return data;
          });
      });
    }
    function finalize(data) {
      if (data && data.ok === false && data.code === 'AUTH_REQUIRED') {
        member = null;
        clearAttendanceCaches();
        setState(STATE.SIGNED_OUT, data.error || '다시 로그인해 주세요.');
        goLogin();
      } else if (data && data.ok === false && data.code === 'NOT_ALLOWED') {
        member = null;
        clearAttendanceCaches();
        setState(STATE.PENDING, data.error || '관리자 승인을 기다리고 있어요.');
      }
      return data;
    }
    return once(false).then(function (data) {
      if (data && data.ok === false && data.code === 'AUTH_REQUIRED' && !opts.noRetry) {
        return once(true).then(finalize, function (refreshErr) {
          // refreshSession 실패 = 세션 만료 → 로그인 화면으로
          member = null;
          clearAttendanceCaches();
          setState(STATE.SIGNED_OUT, '다시 로그인해 주세요.');
          goLogin();
          return { ok: false, code: 'AUTH_REQUIRED', error: '다시 로그인해 주세요.' };
        });
      }
      return finalize(data);
    });
  }

  /** 서버(session)에 물어 이 사람이 허용된 조합원인지 확인 */
  function verifyWithServer() {
    return apiCall('session', {}, { noRetry: false }).then(function (res) {
      if (res && res.ok && res.user) {
        member = res.user; // { name, role, provider }
        setState(STATE.READY);
        return member;
      }
      if (res && res.code === 'NOT_ALLOWED') {
        // 승인대기 기록 요청(서버가 최초 1회만 기록)
        return apiCall('requestAccess', {}, { noRetry: true }).catch(function () { return null; }).then(function () {
          member = null;
          setState(STATE.PENDING, res.error || '관리자 승인을 기다리고 있어요.');
          return null;
        });
      }
      if (res && (res.code === 'FORBIDDEN' || res.code === 'AUTH_REQUIRED')) {
        member = null;
        setState(STATE.SIGNED_OUT, res.error || '다시 로그인해 주세요.');
        goLogin();
        return null;
      }
      throw new Error((res && res.error) || '로그인 확인에 실패했어요.');
    });
  }

  /**
   * 페이지 시작점.
   *  options.loginUrl : 로그인 전 화면 주소 (없으면 상태만 바뀜)
   *  options.onReady(member) : 서버 확인까지 끝난 뒤 호출 → 여기서 앱을 렌더링
   *  options.onStateChange(info) : 상태 변화 알림
   */
  function init(options) {
    options = options || {};
    if (typeof options.onStateChange === 'function') onChange(options.onStateChange);
    if (typeof options.onReady === 'function') readyHandler = options.onReady;
    if (initPromise) return initPromise;

    initPromise = ensureClient().then(function (client) {
      return client.auth.getSession().then(function (res) {
        var session = res && res.data ? res.data.session : null;
        if (!session) {
          setState(STATE.SIGNED_OUT);
          goLogin();
          return null;
        }
        return verifyWithServer().then(function (m) {
          if (m && readyHandler) {
            try { readyHandler(m); } catch (e) { setTimeout(function () { throw e; }, 0); }
          }
          return m;
        });
      });
    }).catch(function (err) {
      setState(STATE.ERROR, (err && err.message) || '로그인을 확인하지 못했어요.');
      return null;
    });
    return initPromise;
  }

  /** 승인대기 화면의 "다시 확인" — 서버에 다시 물어 통과하면 onReady를 다시 호출 */
  function recheck() {
    return ensureClient().then(function (client) {
      return client.auth.getSession().then(function (res) {
        var session = res && res.data ? res.data.session : null;
        if (!session) { goLogin(); return null; }
        return verifyWithServer().then(function (m) {
          if (m && readyHandler) {
            try { readyHandler(m); } catch (e) { setTimeout(function () { throw e; }, 0); }
          }
          return m;
        });
      });
    }).catch(function (err) {
      setState(STATE.ERROR, (err && err.message) || '로그인을 확인하지 못했어요.');
      return null;
    });
  }

  /** 역할별 UI 반영 — attendance/index.html의 요소 id에 맞춘 기본 헬퍼 */
  function applyRoleToAttendance(role) {
    function el(id) { return global.document ? global.document.getElementById(id) : null; }
    var isAdmin = role === '관리자';
    var canEdit = isAdmin || role === '부관리자';
    var formCard = el('form-card');
    var memberAddWrap = el('member-add-wrap');
    var adminCard = el('admin-card');
    var viewOnlyNote = el('view-only-note');
    var roleBadge = el('role-badge');
    var logoutBtn = el('auth-logout-btn');

    if (formCard) formCard.hidden = !canEdit;
    if (memberAddWrap) memberAddWrap.hidden = !isAdmin;
    if (adminCard) adminCard.hidden = !isAdmin;
    if (viewOnlyNote) viewOnlyNote.hidden = canEdit;
    if (roleBadge) {
      roleBadge.textContent = role === '관리자'
        ? '👑 ' + (member && member.name ? member.name : '') + ' (관리자)'
        : role === '부관리자'
          ? '🛡️ ' + (member && member.name ? member.name : '') + ' (부관리자)'
          : '👁️ 보기 전용 · ' + (member && member.name ? member.name : '조합원');
      roleBadge.className = 'role-badge' + (role === '관리자' ? ' role-admin' : role === '부관리자' ? ' role-subadmin' : '');
    }
    if (logoutBtn) logoutBtn.hidden = false;
  }

  global.IRANG_AUTH_GUARD = {
    STATE: STATE,
    ALLOWED_PROVIDERS: ALLOWED_PROVIDERS.slice(),
    init: init,
    recheck: recheck,
    signIn: signIn,
    signOut: signOut,
    apiCall: apiCall,
    getAccessToken: getAccessToken,
    hasSession: hasSession,
    getMember: function () { return member; },
    getState: function () { return state; },
    onChange: onChange,
    verifyWithServer: verifyWithServer,
    applyRoleToAttendance: applyRoleToAttendance,
    clearAttendanceCaches: clearAttendanceCaches
  };
})(window);
