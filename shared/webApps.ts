// 업무 앱 화면(지라·구글 챗 등)의 webview가 메인·화면에서 같이 쓰는 값.

/** 업무 앱 전용 세션. 브라우저 칸(gaon-local)·팩 browser 위젯(persist:gaon-browser)과 나눈다. */
export const APPS_PARTITION = "persist:gaon-apps";
/** 업무 앱 화면이 새 창으로 열려던 https 주소를 앱 창에 알리는 채널. 화면은 "웹"에서 연다. */
export const APP_OPEN = "gaon:apps:open";

export function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}
