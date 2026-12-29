/**
 * 확대·축소는 메인의 한 곳으로 모은다: 메뉴 클릭과 단축키가 같은 함수를 부르고, 단축키는 before-input-event에서
 * 가로채 화면과 메뉴 가속키가 다시 받지 않는다. 그래서 한 번 누르면 한 곳만 바뀐다.
 */
export type ZoomDir = "in" | "out" | "reset";

type Key = { type: string; code: string; meta: boolean; control: boolean; alt: boolean };
type Contents = { getZoomLevel(): number; setZoomLevel(level: number): void; send(channel: string, dir: ZoomDir): void };

const CODES: Record<string, ZoomDir> = { Equal: "in", NumpadAdd: "in", Minus: "out", NumpadSubtract: "out", Digit0: "reset", Numpad0: "reset" };

export function zoomShortcut(k: Key): ZoomDir | null {
  return k.type === "keyDown" && k.meta && !k.control && !k.alt ? (CODES[k.code] ?? null) : null;
}

/** 앱 화면이면 화면이 대상을 정한다. 브라우저 칸(webview) 같은 다른 곳에 초점이 있으면 지금처럼 거기를 확대한다. */
export function applyZoom(dir: ZoomDir, host: Contents, focused: Contents | null): void {
  if (!focused || focused === host) return host.send("gaon:zoom", dir);
  focused.setZoomLevel(dir === "reset" ? 0 : focused.getZoomLevel() + (dir === "in" ? 0.5 : -0.5));
}

export function interceptZoomKeys(host: { on(event: "before-input-event", listener: (e: { preventDefault(): void }, input: Key) => void): unknown }, zoom: (dir: ZoomDir) => void): void {
  host.on("before-input-event", (e, input) => {
    const dir = zoomShortcut(input);
    if (!dir) return;
    e.preventDefault();
    zoom(dir);
  });
}

/**
 * hover: 마우스를 올린 앱·브라우저 화면(webview)의 webContents id. 막대 위도 그 화면으로 친다.
 * stale: 초점이 있다고 나와도 믿지 않을 화면. 탭을 닫아 숨겼거나 앱 화면의 다른 곳을 눌러도 Electron은 초점이 남았다고 답한다.
 */
const SCREEN = `(() => {
  const hovered = document.querySelector(".web-app:hover webview") ?? document.querySelector("webview:hover");
  const stale = [...document.querySelectorAll("webview")].filter((v) => v !== document.activeElement || getComputedStyle(v).visibility === "hidden");
  return { hover: hovered?.getWebContentsId() ?? null, stale: stale.map((v) => v.getWebContentsId()) };
})()`;

/** 확대·축소 한 번. 마우스를 올린 화면이 먼저고, 없으면 초점이 있는 곳이다(초점은 보고 있는 화면과 다른 칸에 남을 수 있다). */
export async function zoomPointed<T extends Contents>(dir: ZoomDir, host: T & { executeJavaScript(code: string): Promise<unknown> }, fromId: (id: number) => T | undefined, focused: () => T | null): Promise<void> {
  const screen = (await host.executeJavaScript(SCREEN).catch(() => null)) as { hover: number | null; stale: number[] } | null;
  const hovered = typeof screen?.hover === "number" ? fromId(screen.hover) : undefined;
  if (hovered) return applyZoom(dir, host, hovered);
  const target = focused();
  applyZoom(dir, host, target && screen?.stale.some((id) => fromId(id) === target) ? null : target);
}
