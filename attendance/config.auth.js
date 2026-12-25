/*
 * 이랑협동조합 출결관리 — 소셜 로그인 공개 설정 (레포에서는 attendance/config.auth.js)
 * --------------------------------------------------------------------------------------
 * 여기 들어가는 값은 "공개돼도 되는 값"만입니다.
 *   - supabaseUrl / supabasePublishableKey: Supabase Project URL · publishable key(sb_publishable_...)
 *   - apiUrl: 기존 Apps Script 웹 앱 /exec 주소 (공개 기재 중)
 *   - 절대 넣지 말 것: sb_secret_..., Google/Kakao Client Secret, 서비스 계정 키
 *
 * 적용(2026-12-25): Supabase irangcoop-auth (ap-northeast-2 서울), Google + Kakao 2종.
 */
window.IRANG_AUTH_CONFIG = {
  supabaseUrl: 'https://uzpqqgdawihgiqwpvndt.supabase.co',
  supabasePublishableKey: 'sb_publishable_S-E5XhAkxjXIgSfyKI5XLw_yS7j9G4-',
  apiUrl: 'https://script.google.com/macros/s/AKfycby_rpgTpr6KTPqOQ0rD5TnFpwxyztRZvfeQ8h_-4vxpEgbrS7x2iYqPwlhzm6QbDAsYng/exec',
  redirectTo: 'https://irangcoop.kr/attendance/',
  loginUrl: 'login.html'
};
