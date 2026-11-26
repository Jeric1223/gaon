// CSP는 프레임 자신의 이동(location = "https://…?d=비밀")을 막지 못한다.
// 하위 프레임(=custom 위젯 iframe)은 srcdoc·blank 외의 주소로 못 가게 해 조회한 데이터가 URL로 새지 않게 한다.
export function blocksFrameNavigation(isMainFrame: boolean, url: string): boolean {
  return !isMainFrame && url !== "about:srcdoc" && url !== "about:blank";
}
