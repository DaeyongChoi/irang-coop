# 🤖 「이랑이랑 상담하기」 챗봇 (irangcoop.kr)

(가칭)이랑협동조합 홈페이지 우측 하단에 붙는 AI 상담 위젯과 그 백엔드(Cloudflare Workers + Gemini API)입니다.
**아직 라이브 홈페이지(main)에는 적용하지 않은 준비 단계 산출물**이며, `feat/chatbot-prep` 브랜치에 있습니다.

## 폴더 구성

| 파일 | 설명 |
| --- | --- |
| `worker.js` | Cloudflare Workers 백엔드 — `POST /api/chat`, `GET /api/health`, CORS, 입력 길이·대화 턴·요청 속도 제한, Gemini 호출 |
| `wrangler.toml` | Worker 이름·모델(`GEMINI_MODEL`)·허용 도메인(`ALLOWED_ORIGINS`) 설정. **비밀값은 여기 적지 않습니다** |
| `widget/chatbot-widget.js` | 프런트엔드 위젯 — 플로팅 버튼·대화창·빠른 질문·바로가기, `ENDPOINT` 빈값이면 내장 FAQ 모드 |
| `widget/chatbot-widget.css` | 위젯 스타일 (에메랄드 `#1B5E3C`·민트, 모바일 390px 대응) |
| `demo.html` | 로컬 미리보기용 데모 페이지 |
| `tools/mobile-preview.html` | 데모 페이지를 390×844px 폰 프레임 안에 띄우는 모바일 미리보기 |
| `tools/api-stub-test.html` | 모의 Worker 응답으로 AI 상담 경로(ENDPOINT·오류 폴백)를 확인하는 개발용 테스트 페이지 |

## 로컬 미리보기

```bash
# 저장소 루트에서
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000/chatbot/demo.html
```

`http://localhost:*` 는 Worker CORS에서도 항상 허용됩니다.
- 모바일 390px: `http://localhost:8000/chatbot/tools/mobile-preview.html`
- AI 상담 경로(모의 응답): `http://localhost:8000/chatbot/tools/api-stub-test.html`

## 배포·적용 순서 (요약)

자세한 내용은 `downloads/irangcoop-chatbot-2026-12-24/SETUP.md` 를 보세요.

1. Google AI Studio에서 Gemini API 키 발급 (무료 티어)
2. `cd chatbot && npx wrangler login && npx wrangler secret put GEMINI_API_KEY && npx wrangler deploy`
3. `widget/chatbot-widget.js` 맨 위 `var ENDPOINT = '';` 에 배포된 Worker 주소 입력 (`https://…workers.dev/api/chat`)
4. 이 브랜치를 `main` 에 병합 → 홈페이지 `index.html` 의 `</body>` 앞에 아래 2줄 추가

```html
<link rel="stylesheet" href="/chatbot/widget/chatbot-widget.css">
<script src="/chatbot/widget/chatbot-widget.js" defer></script>
```

## 자주 고치는 곳

- 안내 사실(일정·조합원·사업·문의처): `worker.js` 의 `SYSTEM_PROMPT` 와 `widget/chatbot-widget.js` 의 `FAQ_ITEMS`
- 모델 바꾸기: `wrangler.toml` `[vars]` `GEMINI_MODEL` (기본 `gemini-2.5-flash`, 대체 모델 `GEMINI_FALLBACK_MODELS`)
- 위젯 주소 연결: `widget/chatbot-widget.js` 맨 위 `ENDPOINT` (또는 `<script data-endpoint="…">`, `window.IRANG_CHATBOT_ENDPOINT` 로도 지정 가능)
- 허용 도메인: `wrangler.toml` `ALLOWED_ORIGINS`
