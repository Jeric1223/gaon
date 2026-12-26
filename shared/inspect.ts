// 브라우저 칸의 "요소 고르기": 페이지에서 모은 것을 채팅에 넣을 모양으로 만든다. 주소의 비밀일 수 있는 부분은 여기서 가린다.

/** 페이지의 격리 환경에서 허용한 속성만 모은 요소. */
export interface RawNode {
  tag: string;
  attrs: [string, string][];
  children: (RawNode | string)[];
}
export interface RawPick {
  selector: string;
  tree: RawNode;
  styles: [string, string][];
  /** 요소가 너무 많아 뒤를 뺐다. */
  cut: boolean;
}
export interface PickedElement {
  url: string;
  selector: string;
  html: string;
  styles: [string, string][];
}
/** image: 입력창에 붙일 PNG(base64). file: 터미널 채팅에 경로로 넘길 파일. imageNote: 이미지가 없는 이유. */
export type PickReply = { ok: true; element: PickedElement; image?: string; file?: string; imageNote?: string } | { ok: false; cancelled?: true; reason?: string };

const HIDDEN = "…";
export const HTML_MAX = 2000;

const params = (q: string) =>
  q
    .split(/([&;])/)
    .map((p) => (p === "&" || p === ";" || !p ? p : p.includes("=") ? `${p.slice(0, p.indexOf("="))}=${HIDDEN}` : HIDDEN))
    .join("");

function maskHash(hash: string): string {
  if (!hash) return "";
  // #/경로?질의 꼴(해시 라우터)은 경로를 남기고 질의 값만 가린다.
  if (/^!?\//.test(hash)) {
    const q = hash.indexOf("?");
    const route = q < 0 ? hash : hash.slice(0, q);
    return (/[&=]/.test(route) ? params(route) : route) + (q < 0 ? "" : `?${params(hash.slice(q + 1))}`);
  }
  // #a=1&b=2는 값을 가리고, 그 밖의 해시는 값 자체일 수 있어 통째로 가린다.
  return hash.includes("=") ? params(hash) : HIDDEN;
}

/** 주소의 쿼리 값·해시 값·user:pass@를 가린다. data:·javascript:는 내용을 넣지 않는다. 상대 주소도 받는다. */
export function maskUrl(url: string): string {
  const inline = /^\s*(data|javascript|vbscript):/i.exec(url);
  if (inline) return `${inline[1]!.toLowerCase()}:(생략)`;
  const h = url.indexOf("#");
  const base = h < 0 ? url : url.slice(0, h);
  const q = base.indexOf("?");
  const path = (q < 0 ? base : base.slice(0, q)).replace(/^([a-z][a-z0-9+.-]*:)?(\/\/)[^/]*@/i, `$1$2${HIDDEN}@`);
  return path + (q < 0 ? "" : `?${params(base.slice(q + 1))}`) + (h < 0 ? "" : `#${maskHash(url.slice(h + 1))}`);
}

/** 글에 섞인 주소를 maskUrl로 가린다(보이는 글·속성 값·콘솔 글). */
export function maskText(text: string): string {
  return text
    // data: 주소는 공백·따옴표를 담을 수 있어 줄 끝까지 지운다.
    .replace(/\b(data|javascript):[^\s,"'<>]*,[^\n]*/gi, "$1:(생략)")
    .replace(/[^\s"'<>`]+/g, (t) => (/:\/\/|^javascript:|[?#][^=]*=|^\.{0,2}\/.*[?#]/i.test(t) ? maskUrl(t) : t));
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

function serialize(n: RawNode | string): string {
  if (typeof n === "string") return escape(maskText(n.replace(/\s+/g, " ")));
  const attrs = n.attrs.map(([k, v]) => ` ${k}="${escape(k === "href" || k === "src" ? maskUrl(v) : maskText(v))}"`).join("");
  return VOID.has(n.tag) ? `<${n.tag}${attrs}>` : `<${n.tag}${attrs}>${n.children.map(serialize).join("")}</${n.tag}>`;
}

export function buildElement(url: string, raw: RawPick): PickedElement {
  // 가린 뒤에 자른다. 먼저 자르면 잘린 주소의 앞부분이 가려지지 않은 채 남을 수 있다.
  const full = serialize(raw.tree);
  const html = full.length > HTML_MAX ? `${full.slice(0, HTML_MAX)}…(잘림)` : raw.cut ? `${full}…(일부 생략)` : full;
  return { url: maskUrl(url), selector: maskText(raw.selector), html, styles: raw.styles.map(([k, v]) => [k, maskText(v)]) };
}
