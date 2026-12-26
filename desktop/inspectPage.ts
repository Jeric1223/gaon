// 고른 요소를 페이지의 격리 환경에서 읽는다. 함수 글자를 그대로 페이지에 보내므로 바깥의 것을 하나도 참조하지 않는다.
// 비밀번호 칸의 값·쿠키·저장소는 읽지 않는다: 아래 허용 목록의 속성과 보이는 글만 페이지 밖으로 나온다.
import type { RawNode, RawPick } from "../shared/inspect";

export interface PageNode {
  nodeType: number;
  nodeValue: string | null;
  localName: string;
  id: string;
  parentElement: PageNode | null;
  ownerDocument: unknown;
  childNodes: ArrayLike<PageNode>;
  children: ArrayLike<PageNode>;
  attributes: ArrayLike<{ name: string; value: string }>;
  getAttribute(name: string): string | null;
  getRootNode(): { host?: PageNode; querySelectorAll(selector: string): ArrayLike<unknown> };
}
export interface PageEnv {
  document: unknown;
  style(el: PageNode): { getPropertyValue(name: string): string };
  escape(value: string): string;
}

/** 다른 문서(iframe 안)의 요소면 null. */
export function collectElement(node: PageNode, env: PageEnv): RawPick | null {
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el || el.ownerDocument !== env.document) return null;
  const allowed = ["id", "class", "role", "type", "name", "data-testid", "alt", "title", "placeholder", "href", "src"];
  // 내용이 코드·설정이거나 입력한 값인 것은 뺀다.
  const omit = ["script", "style", "template", "noscript"];
  const empty = ["textarea", "iframe", "svg", "object", "canvas"];
  let left = 300;
  let cut = false;
  const read = (e: PageNode): RawNode => {
    const tag = e.localName;
    const attrs: [string, string][] = [];
    for (const a of Array.from(e.attributes)) if (allowed.includes(a.name) || a.name.startsWith("aria-")) attrs.push([a.name, a.value]);
    const children: (RawNode | string)[] = [];
    if (!empty.includes(tag)) {
      for (const c of Array.from(e.childNodes)) {
        if (c.nodeType !== 1 && c.nodeType !== 3) continue;
        if (c.nodeType === 1 && omit.includes(c.localName)) continue;
        if (c.nodeType === 3 && !c.nodeValue?.trim()) continue;
        if (left <= 0) {
          cut = true;
          break;
        }
        left--;
        const text = c.nodeValue ?? "";
        // 긴 글은 자르지 않고 통째로 뺀다(주소가 중간에서 잘리면 가려지지 않는다).
        children.push(c.nodeType === 3 ? (text.length > 5000 ? "…" : text) : read(c));
      }
    }
    return { tag, attrs, children };
  };
  const path = (e: PageNode): string => {
    const root = e.getRootNode();
    const only = (s: string) => root.querySelectorAll(s).length === 1;
    const prefix = root.host ? `${path(root.host)} >>> ` : "";
    const parts: string[] = [];
    for (let x: PageNode | null = e; x; x = x.parentElement) {
      if (x.id && only(`#${env.escape(x.id)}`)) {
        parts.unshift(`#${env.escape(x.id)}`);
        break;
      }
      const testid = x.getAttribute("data-testid");
      if (testid && only(`[data-testid="${env.escape(testid)}"]`)) {
        parts.unshift(`[data-testid="${env.escape(testid)}"]`);
        break;
      }
      const name = x.localName;
      const same = x.parentElement ? Array.from(x.parentElement.children).filter((s) => s.localName === name) : [];
      parts.unshift(same.length > 1 ? `${name}:nth-of-type(${same.indexOf(x) + 1})` : name);
    }
    return prefix + parts.join(" > ");
  };
  const css = env.style(el);
  const names = ["display", "position", "width", "height", "margin", "padding", "color", "background-color", "font-family", "font-size", "font-weight", "line-height", "border", "border-radius", "flex-direction", "justify-content", "align-items", "gap", "overflow", "z-index", "opacity"];
  const styles = names.map((n): [string, string] => [n, css.getPropertyValue(n)]).filter(([, v]) => v);
  return { selector: path(el), tree: omit.includes(el.localName) ? { tag: el.localName, attrs: [], children: [] } : read(el), styles, cut };
}

/** Runtime.callFunctionOn에 넘길 글. this가 고른 노드다. */
export const COLLECT_SOURCE = `function () {
  return (${collectElement.toString()})(this, { document, style: (el) => getComputedStyle(el), escape: (v) => CSS.escape(v) });
}`;
