// 고른 요소의 보이는 글과 링크를 페이지의 격리 환경에서 읽는다. 함수 글자를 그대로 페이지에 보내므로 바깥의 것을 하나도 참조하지 않는다.
// 입력 칸의 값(비밀번호, 쓰던 답장)·스크립트·안 보이는 것은 읽지 않는다. 사이트별 선택자에 기대지 않는다.
import type { RawHandoff } from "../shared/handoff";

export interface TextNode {
  nodeType: number;
  nodeValue: string | null;
  localName: string;
  href?: unknown;
  parentElement: TextNode | null;
  childNodes: ArrayLike<TextNode>;
  shadowRoot?: { childNodes: ArrayLike<TextNode> } | null;
  assignedNodes?(): TextNode[];
  getAttribute(name: string): string | null;
  getRootNode(): { host?: TextNode };
}
export interface TextEnv {
  style(el: TextNode): { display: string; visibility: string; opacity: string; whiteSpace: string };
}

export function collectText(node: TextNode, env: TextEnv): RawHandoff {
  const skipped = ["input", "textarea", "select", "script", "style", "template", "noscript", "iframe", "svg", "canvas", "object"];
  const hidden = (e: TextNode) =>
    skipped.includes(e.localName) || e.getAttribute("role") === "textbox" || (e.getAttribute("contenteditable") !== null && e.getAttribute("contenteditable") !== "false");
  const up = (e: TextNode): TextNode | null => e.parentElement ?? e.getRootNode().host ?? null;
  const el = node.nodeType === 1 ? node : node.parentElement;
  const nothing = { text: "", links: [] as string[], cut: false, canWiden: false };
  if (!el) return nothing;
  const canWiden = el.localName !== "body" && el.localName !== "html" && !!up(el);
  // 입력 칸이나 안 보이는 것 안을 골랐으면 아무것도 읽지 않는다.
  for (let e: TextNode | null = el; e; e = up(e)) {
    const css = env.style(e);
    if (hidden(e) || css.display === "none" || css.opacity === "0") return { ...nothing, canWiden };
  }
  const links: string[] = [];
  const link = (e: TextNode) => {
    const href = e.localName === "a" && typeof e.href === "string" ? e.href : "";
    if (/^https?:\/\//i.test(href) && !links.includes(href) && links.length < 50) links.push(href);
  };
  let text = "";
  let left = 50_000;
  let cut = false;
  const newline = () => {
    if (text && !text.endsWith("\n")) text += "\n";
  };
  const walk = (n: TextNode, visible: boolean, pre: boolean) => {
    if (left-- <= 0 || text.length > 100_000) {
      cut = true;
      return;
    }
    if (n.nodeType === 3) {
      if (!visible) return;
      const value = n.nodeValue ?? "";
      const next = pre ? value : value.replace(/\s+/g, " ");
      text += !pre && (!text || /\s$/.test(text)) ? next.replace(/^ /, "") : next;
      return;
    }
    if (n.nodeType !== 1) return;
    if (n.localName === "br") return void (text += "\n");
    if (hidden(n)) return;
    const css = env.style(n);
    if (css.display === "none" || css.opacity === "0") return;
    const shown = css.visibility === "visible";
    if (shown) link(n);
    const block = !css.display.startsWith("inline") && css.display !== "contents" && css.display !== "table-cell";
    if (block) newline();
    else if (css.display === "table-cell" && text && !/\s$/.test(text)) text += " ";
    const assigned = n.localName === "slot" ? (n.assignedNodes?.() ?? []) : [];
    const children = n.shadowRoot ? n.shadowRoot.childNodes : assigned.length ? assigned : n.childNodes;
    for (const child of Array.from(children)) walk(child, shown, css.whiteSpace.startsWith("pre"));
    if (block) newline();
  };
  // 링크 안의 글을 골랐으면 그 링크도 담는다.
  for (let e = up(el); e; e = up(e)) link(e);
  walk(el, env.style(el).visibility === "visible", env.style(el).whiteSpace.startsWith("pre"));
  return { text: text.replace(/[ \t]+\n/g, "\n").trim(), links, cut, canWiden };
}

/** Runtime.callFunctionOn에 넘길 글. this가 고른 노드다. */
export const TEXT_SOURCE = `function () {
  return (${collectText.toString()})(this, { style: (el) => el.ownerDocument.defaultView.getComputedStyle(el) });
}`;
/** 한 겹 바깥 요소(shadow root의 맨 위면 그 host). */
export const PARENT_SOURCE = `function () {
  return this.parentElement || this.getRootNode().host || null;
}`;
