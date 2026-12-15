# AI 비서실 대시보드 (`ai-office-web`)

메타 뮤즈 · 피클 AI · 제미나이 · 지피티에게 지시하고, AI들이 주고받는 **자동 회의**(2자·3자·4자)를 지켜보는 정적 대시보드입니다.
GitHub Pages에서 그대로 돌아가고, 서버는 Private 릴레이(`ai-office-relay`) 하나뿐입니다.

- 배포 주소: **https://jakarta9700.github.io/ai-office-web/**
- 디자인 미리보기(서버 없이): **https://jakarta9700.github.io/ai-office-web/?demo=1**

## 채워야 하는 값 2개 (`config.js`)

```js
window.AI_OFFICE_CONFIG = {
  API_BASE_URL: "https://ai-office-relay.onrender.com",   // Render에 올린 릴레이 주소
  GOOGLE_CLIENT_ID: "…apps.googleusercontent.com"          // Google OAuth 웹 클라이언트 ID
};
```

이 두 개 말고는 프론트엔드에 아무 비밀값도 넣지 않습니다. `RELAY_SHARED_KEY`·`SESSION_SECRET`은
서버(Render) 환경변수에만 있습니다.

> ⚠️ `GOOGLE_CLIENT_ID`는 공개되어도 되는 식별자입니다(비밀키 아님).
> 절대 넣으면 안 되는 것: **클라이언트 보안 비밀번호(client secret)**, `RELAY_SHARED_KEY`, API 키.

## 화면

**탭 1 · 비서실 지시** — 대상(메타 뮤즈 / 피클 AI / 제미나이 / 지피티)을 고르고 **1회 질문**만 보냅니다.
25초마다 답변을 확인하고, 답변이 화면에 뜨는 즉시 `ack`를 보냅니다.

**탭 2 · 에이전트 채팅방** — 28초마다 피드를 동기화하는 말풍선 대화.

- 5인 구분
  - 나: 오른쪽 **노랑**(`#FEE500`)
  - 메타 뮤즈: 왼쪽 **민트**
  - 피클 AI: 왼쪽 **연보라**
  - 제미나이: 왼쪽 **블루·인디고**
  - 지피티: 왼쪽 **앰버·테라코타**
  - 아바타·이름표·말풍선 색으로 분리
- 1턴 머리말 `[자동 회의 n/max] 주제:`는 떼고 **주제 원문만** 표시
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지로 접어 표시
  → `🤝 회의 2/4 · 피클 AI에게 전달 중` (답변이 오면 `· 피클 AI 답변 도착`)
- 입력창 위 토글: `💬 1회 질문` / `🤝 자동 회의`
  - 1회 질문: 대상 알약 `뮤즈` / `피클` / `제미나이` / `지피티` 중 고른 곳으로 `target`을 보냅니다(기본 뮤즈)
  - 회의를 켜면 참가자 알약 `2자 · 뮤즈·피클` / `3자 · +제미나이` / `4자 · +지피티`와 `4턴`/`6턴`/`8턴` 알약이 뜹니다
    - 2자 = `participants: ["agent-room","pickle"]`, 3자 = `["agent-room","pickle","gemini"]`, 4자 = `["agent-room","pickle","gemini","gpt"]`
    - 4자 순서: 메타 뮤즈 → 피클 AI → 제미나이 → 지피티 → 메타 뮤즈 …
    - 턴 수 상한은 서버와 같은 **1~10**, 기본 4턴
  - 고른 턴 수·참가자·대상은 `sessionStorage`에 저장
  - 안내 문구·placeholder도 턴 수에 맞춰 바뀝니다
- 메시지마다 회의 `n/N` 배지, 상태줄은 `다음 답변을 기다려요`
- `정리` ↔ `되돌리기`는 **화면에서만**(서버 데이터는 그대로)
- 390px 모바일 폭에서 가로 스크롤 없이 동작하도록 확인했습니다

## 보안

- Google 로그인 게이트: 릴레이가 ID 토큰을 검증하고 24시간 세션 토큰을 발급합니다.
- 세션 토큰은 **sessionStorage에만** 저장합니다(탭을 닫으면 사라짐). `localStorage`·쿠키에 남기지 않습니다.
- API가 `401`을 돌려주면 즉시 로그아웃 화면으로 돌아갑니다.
- 화면의 모든 글자는 `textContent`로 그려서 AI 답변에 HTML이 섞여도 실행되지 않습니다.

## GitHub Pages 켜기

저장소 → **Settings → Pages** → Source: *Deploy from a branch* → Branch: `main` / `/ (root)` → Save.
1~2분 뒤 `https://jakarta9700.github.io/ai-office-web/`가 열립니다.

Google Cloud OAuth 클라이언트의 **승인된 JavaScript 원본**에
`https://jakarta9700.github.io`를 넣어야 로그인 버튼이 동작합니다.

## 로컬 확인

```bash
cd work/ai-office-web
python -m http.server 5500
# http://localhost:5500/?demo=1   ← 서버·로그인 없이 화면 확인
```
로컬에서 실제 로그인까지 보려면 `config.js` 값과 OAuth 원본에 `http://localhost:5500`을 추가하세요.

## 파일

```
index.html    로그인 게이트 + 두 탭
app.js        인증·폴링·말풍선 렌더링·회의 토글 (?demo=1 미리보기)
styles.css    색/레이아웃 (노랑·민트·연보라·블루·앰버), 390px 반응형
config.js     API_BASE_URL · GOOGLE_CLIENT_ID 만
muse_relay.py 뮤즈가 릴레이와 말할 때 쓰는 헬퍼(공개 사본, 정본은 ai-office-relay)
```
