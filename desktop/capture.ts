// 고른 요소의 화면. 비밀이 보일 수 있는 것은 찍는 동안 화면에서 숨기고, 숨겼다고 확신할 수 없으면 이미지를 내보내지 않는다.
import { maskText } from "../shared/inspect";

/**
 * 사용자 스타일시트(cssOrigin user)로 넣는다. 페이지의 !important보다 앞서고 페이지가 지울 수 없다.
 * shadow root 안에는 적용되지 않으므로, 그 안에 숨길 것이 있으면 이미지를 내보내지 않는다(shadowHides).
 * 틀(iframe 등)은 안을 읽지 못하므로 모두 숨긴다. "글자 보기"로 text가 된 비밀번호 칸은 autocomplete·이름으로 잡는다.
 */
export const HIDDEN_IN_CAPTURE = [
  'input[type="password" i]',
  'input[autocomplete*="password" i]',
  'input[name*="pass" i]',
  'input[id*="pass" i]',
  'input[name*="pwd" i]',
  'input[id*="pwd" i]',
  "iframe",
  "frame",
  "object",
  "embed",
];
/**
 * 글자를 적는 칸의 내용은 모두 점으로 찍는다. "글자 보기"로 text가 됐거나 새 요소로 바뀐 비밀번호 칸은
 * 속성으로 알아볼 수 없어서, 어느 칸이었는지 따지지 않는다. 단추 모양의 input은 이름표라 그대로 둔다.
 */
export const MASKED_IN_CAPTURE = 'input:not([type="button" i], [type="submit" i], [type="reset" i]), textarea';
const STILL = "transition: none !important; animation: none !important;";
export const HIDE_CSS = `${HIDDEN_IN_CAPTURE.join(", ")} { visibility: hidden !important; ${STILL} }
${MASKED_IN_CAPTURE} { -webkit-text-security: disc !important; ${STILL} }`;

interface DomNode {
  nodeName: string;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: (DomNode & { shadowRootType?: string })[];
}

/** 스타일시트가 닿지 않는 곳에 있으면 안 되는 요소(틀, 글자를 적는 칸)인지. 속성은 CDP가 준 [이름, 값, …]을 본다. */
function shouldHide({ nodeName, attributes = [] }: DomNode): boolean {
  const tag = nodeName.toUpperCase();
  if (["IFRAME", "FRAME", "OBJECT", "EMBED", "TEXTAREA"].includes(tag)) return true;
  if (tag !== "INPUT") return false;
  const at = attributes.findIndex((a, i) => i % 2 === 0 && a.toLowerCase() === "type");
  // 글자가 보이지 않는 종류만 남긴다. 그 밖의 칸은 비밀번호 칸이었을 수 있다.
  return !["button", "submit", "reset", "checkbox", "radio", "range", "color"].includes(at < 0 ? "" : attributes[at + 1]!.toLowerCase());
}

/** 페이지의 shadow root(닫힌 것 포함) 안에 숨겨야 할 것이 있는지. 브라우저가 만든 shadow root는 보지 않는다. */
export function shadowHides(node: DomNode, inside = false): boolean {
  if (inside && shouldHide(node)) return true;
  return (
    !!node.children?.some((c) => shadowHides(c, inside)) ||
    !!node.shadowRoots?.some((r) => r.shadowRootType !== "user-agent" && shadowHides(r, true))
  );
}

/** 고른 요소를 보이게 하고 위치와 보이는 글을 잰다. 두 프레임을 기다려 숨김이 그려지게 한다. */
export const MEASURE = `async function () {
  const el = this.nodeType === 1 ? this : this.parentElement;
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise((r) => setTimeout(r, 500))]);
  const r = el.getBoundingClientRect();
  const x = Math.max(0, r.left), y = Math.max(0, r.top);
  return {
    x: x + scrollX, y: y + scrollY,
    width: Math.min(innerWidth, r.right) - x, height: Math.min(innerHeight, r.bottom) - y,
    text: el.innerText || el.textContent || "",
    exposed: Array.from(document.querySelectorAll('input[type="password" i]')).some((i) => getComputedStyle(i).visibility !== "hidden")
      || Array.from(document.querySelectorAll(${JSON.stringify(MASKED_IN_CAPTURE)})).some((i) => getComputedStyle(i).webkitTextSecurity !== "disc"),
  };
}`;

interface Measure {
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  exposed: boolean;
}

/** 이미지에는 글을 가릴 수 없다. 글이었다면 가렸을 것이 화면에 보이면 이미지를 뺀다. */
export const showsSecret = (text: string) => maskText(text) !== text || /\bBearer\s+[\w.~+/-]{8,}|\beyJ[\w-]{8,}\.[\w-]{8,}\./.test(text);

export interface CaptureGuest {
  insertCSS(css: string, options: { cssOrigin: "user" }): Promise<string>;
  removeInsertedCSS(key: string): Promise<void>;
  isDestroyed(): boolean;
}
export type Captured = { png: Buffer } | { note: string };
type Send = (method: string, params?: object) => Promise<any>;

export async function captureElement(guest: CaptureGuest, send: Send, objectId: string, fit: (png: Buffer) => Buffer | null): Promise<Captured> {
  const measure = async (): Promise<Measure | undefined> => {
    const { result, exceptionDetails } = await send("Runtime.callFunctionOn", { objectId, functionDeclaration: MEASURE, returnByValue: true, awaitPromise: true });
    return exceptionDetails ? undefined : result?.value;
  };
  // DOM을 읽지 못하면 던져서 이미지가 빠진다.
  const inShadow = async () => shadowHides((await send("DOM.getDocument", { depth: -1, pierce: true })).root);
  const shadowNote = { note: "shadow DOM 안의 입력 칸이나 틀은 가릴 수 없어 이미지를 뺐습니다" };
  let key: string | undefined;
  try {
    // 넣는 중에는 멈춤을 기다리지 않는다. 열쇠를 받아야 되돌릴 수 있다.
    key = await guest.insertCSS(HIDE_CSS, { cssOrigin: "user" });
    const before = await measure();
    if (!before) return { note: "화면을 재지 못해 이미지를 뺐습니다" };
    if (before.exposed) return { note: "비밀번호 칸을 숨기지 못해 이미지를 뺐습니다" };
    if (await inShadow()) return shadowNote;
    if (before.width < 1 || before.height < 1) return { note: "화면에 보이지 않는 요소라 이미지가 없습니다" };
    const { data } = await send("Page.captureScreenshot", { format: "png", clip: { x: before.x, y: before.y, width: before.width, height: before.height, scale: 1 } });
    const after = await measure();
    if (!after || after.exposed) return { note: "비밀번호 칸을 숨기지 못해 이미지를 뺐습니다" };
    if (await inShadow()) return shadowNote;
    if (showsSecret(before.text) || showsSecret(after.text)) return { note: "화면의 글에 주소의 값이나 토큰이 보여 이미지를 뺐습니다" };
    const png = fit(Buffer.from(data, "base64"));
    return png ? { png } : { note: "이미지가 너무 커서 뺐습니다" };
  } catch {
    return { note: "이미지를 찍지 못했습니다" };
  } finally {
    if (key !== undefined && !guest.isDestroyed()) await guest.removeInsertedCSS(key).catch(() => {});
  }
}

type Image = { getSize(): { width: number; height: number }; resize(o: { width: number }): Image; toPNG(): Buffer };

/** 붙일 수 있는 크기로 줄인다(긴 변 1568px부터, 3.5MB까지). 못 줄이면 null. */
export const fitPng = (images: { createFromBuffer(png: Buffer): Image }) => (png: Buffer): Buffer | null => {
  const image = images.createFromBuffer(png);
  const { width, height } = image.getSize();
  for (const edge of [1568, 1000, 640]) {
    const scale = Math.min(1, edge / Math.max(width, height));
    const out = (scale < 1 ? image.resize({ width: Math.max(1, Math.round(width * scale)) }) : image).toPNG();
    if (out.length && out.length <= 3_500_000) return out;
  }
  return null;
};
