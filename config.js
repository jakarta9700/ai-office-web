/* AI 비서실 대시보드 설정 — 여기에는 비밀값을 절대 넣지 않습니다.
 * 들어갈 수 있는 값은 두 개뿐입니다: API 주소와 Google OAuth 클라이언트 ID.
 * RELAY_SHARED_KEY·SESSION_SECRET 등은 서버(Render) 환경변수에만 둡니다.
 */
window.AI_OFFICE_CONFIG = {
  // Render에 올린 Private 릴레이 주소 (끝에 / 없이)
  API_BASE_URL: "https://ai-office-relay-5ibl.onrender.com",

  // Google Cloud > API 및 서비스 > 사용자 인증 정보 > OAuth 2.0 클라이언트 ID(웹 애플리케이션)
  // 승인된 JavaScript 원본: https://jakarta9700.github.io
  GOOGLE_CLIENT_ID: "950607403884-19tjls4irnb4od1jq74deohr224ghejd.apps.googleusercontent.com"
};
