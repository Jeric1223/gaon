declare module "*.css";
declare module "*?raw" {
  const text: string;
  export default text;
}

interface GaonBridge {
  /** Electron 데스크톱 앱이면 true. browser 위젯(webview)은 여기서만 열린다. */
  webview?: true;
  pickFolder(): Promise<string | null>;
  /** 독 배지 숫자와, 응답 중이라 시스템이 잠들면 안 되는지. */
  setStatus(s: { badge: number; busy: boolean }): void;
}

interface Window {
  gaon?: GaonBridge;
}
