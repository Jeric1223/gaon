/**
 * Mermaid는 그리는 동안 SVG를 문서에 잠깐 넣는다. 다이어그램 안의 외부 이미지 주소(@{ img: … })를 앱 문서에서 그리면 그 주소를 불러와
 * 모델이 쓴 글로 정보가 밖으로 샐 수 있다. 그래서 네트워크를 모두 막은 칸(sandbox iframe + CSP)에서 그리고 SVG 글만 받아 온다.
 */

/** 그리는 칸의 CSP. 어떤 주소에도 요청하지 않는다(이미지·글꼴은 data:만). */
export const FRAME_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:";

// 칸 안에서 도는 코드: 부모가 보낸 글을 그려 SVG를 돌려준다.
const RUNNER = `
mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
addEventListener("message", async (e) => {
  const { id, source, dark } = e.data || {};
  if (typeof id !== "number" || typeof source !== "string") return;
  try {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
    const { svg, width } = await mermaid.render("gaon-mermaid-" + id, source);
    parent.postMessage(typeof width === "number" ? { id, svg, width } : { id, svg }, "*");
  } catch (err) {
    parent.postMessage({ id, error: err && err.message ? String(err.message) : String(err) }, "*");
  }
});
parent.postMessage({ ready: true }, "*");
`;

/** 칸 문서. 라이브러리 글 안의 `</script`는 HTML이 스크립트를 일찍 닫지 않게 바꾼다(JS에서는 같은 뜻). */
export function frameDoc(lib: string): string {
  const safe = (js: string) => js.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><meta charset="utf-8"></head><body><script>${safe(lib)}</script><script>${safe(RUNNER)}</script></body></html>`;
}

export type Reply = { ready: true } | { id: number; svg: string; width?: number } | { id: number; error: string };

/** 칸에서 온 답의 모양을 확인한다. 아니면 null. */
export function readReply(data: unknown): Reply | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.ready === true) return { ready: true };
  if (typeof d.id !== "number") return null;
  if (typeof d.error === "string") return { id: d.id, error: d.error };
  if (typeof d.svg !== "string") return null;
  return typeof d.width === "number" ? { id: d.id, svg: d.svg, width: d.width } : { id: d.id, svg: d.svg };
}

let frame: Promise<HTMLIFrameElement> | undefined;
let seq = 0;
const waiting = new Map<number, { resolve: (r: { svg: string; width?: number }) => void; reject: (e: Error) => void }>();

/** 칸 하나를 처음 쓸 때 만든다. 라이브러리(raw 글)도 그때 불러온다. */
function getFrame(): Promise<HTMLIFrameElement> {
  frame ??= (async () => {
    const { default: lib } = await import("mermaid/dist/mermaid.min.js?raw");
    const el = document.createElement("iframe");
    // allow-same-origin을 주지 않아 앱과 다른(빈) 출처가 된다. 크기를 재야 하므로 화면 밖에 둔다.
    el.setAttribute("sandbox", "allow-scripts");
    el.setAttribute("aria-hidden", "true");
    el.tabIndex = -1;
    el.style.cssText = "position:fixed;left:-10000px;top:0;width:1200px;height:900px;border:0;visibility:hidden";
    const ready = new Promise<void>((resolve) => {
      addEventListener("message", (e) => {
        if (e.source !== el.contentWindow) return;
        const r = readReply(e.data);
        if (!r) return;
        if ("ready" in r) return resolve();
        const w = waiting.get(r.id);
        waiting.delete(r.id);
        if ("error" in r) w?.reject(new Error(r.error));
        else w?.resolve(r.width === undefined ? { svg: r.svg } : { svg: r.svg, width: r.width });
      });
    });
    el.srcdoc = frameDoc(lib);
    document.body.append(el);
    await ready;
    return el;
  })();
  return frame;
}

/** 다이어그램 글을 네트워크가 막힌 칸에서 그려 SVG 글을 받는다. */
export async function renderMermaid(source: string, dark: boolean): Promise<{ svg: string; width?: number }> {
  const el = await getFrame();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    // 칸은 빈 출처라 대상 출처를 "*"로 줄 수밖에 없다. 받는 쪽은 이 칸의 창 하나뿐이다.
    el.contentWindow!.postMessage({ id, source, dark }, "*");
  });
}
