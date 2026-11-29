// 플랫폼 이름: 가온(Gaon). 식별자는 전부 여기서만 정의한다.
export const BRAND: {
  name: string;
  appId: string;
  settingsDir: string;
  tokenHeader: string;
  serverPort: number;
  /** 폰 앱 접속 포트(맥 화면용 서버와 분리). */
  phonePort: number;
  webPort: number;
} = {
  name: "가온",
  appId: "dev.cntech.gaon",
  settingsDir: ".gaon",
  tokenHeader: "x-gaon-token",
  serverPort: 7777,
  phonePort: 7778,
  webPort: 5173,
};
