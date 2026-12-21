/*
 * 이랑협동조합 출결·시간투자 웹앱 설정
 * (공개 GitHub Pages: https://daeyongchoi.github.io/irang-coop/attendance/)
 *
 * 1) 구글 폼(기본) — 페이지에서 기록을 추가하면 구글 폼에도 함께 제출되어
 *    한곳(구글 설문지 응답)에 중앙 기록됩니다.
 *    · formActionUrl : 구글 폼 응답 제출 주소 (.../formResponse)
 *    · formViewUrl   : 구글 폼 직접 작성 링크 (responderUri)
 *    · formEntries   : 질문별 entry ID (폼 미리보기 주소의 entry.번호)
 *
 * 2) 구글 시트 연동(선택) — Google Apps Script 웹 앱 URL(.../exec)을 apiUrl에 넣으면
 *    조합원 모두가 같은 Google 스프레드시트("출결 및 시간투자" 시트)를 보고 함께 추가·삭제합니다.
 *    준비 방법은 attendance/apps-script/Code.gs 주석을 참고하세요.
 *    우선순위: 주소의 ?api=... 파라미터 > 이 브라우저의 "공유 시트 연동 설정" 저장값 > 이 파일의 apiUrl
 *
 * apiUrl을 비워 두고 formActionUrl만 설정하면:
 *   이 브라우저 목록 + 구글 폼 중앙 제출 모드로 동작합니다.
 */
window.IRANG_CONFIG = {
  apiUrl: "https://script.google.com/macros/s/AKfycby_rpgTpr6KTPqOQ0rD5TnFpwxyztRZvfeQ8h_-4vxpEgbrS7x2iYqPwlhzm6QbDAsYng/exec",

  formActionUrl: "https://docs.google.com/forms/d/e/1FAIpQLSfxVJSyn3Ztfe0tR5H-wDSeQpDBu1mzCshPM7LWvl6zoWRtKw/formResponse",
  formViewUrl: "https://docs.google.com/forms/d/e/1FAIpQLSfxVJSyn3Ztfe0tR5H-wDSeQpDBu1mzCshPM7LWvl6zoWRtKw/viewform",
  formEntries: {
    name: "entry.1007832038",
    content: "entry.1217297081",
    start: "entry.237532224",
    end: "entry.593513685",
    note: "entry.1443021881"
  }
};
