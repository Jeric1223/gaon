// 페이지에서 무엇을 읽어 나오는지. 화면 없이 흉내 낸 DOM으로 본다(실제 webview는 check:ui inspect).
import { expect, test } from "bun:test";
import { collectElement, type PageNode } from "./inspectPage";

const doc = {};
type Fake = PageNode & { value?: string };
const text = (nodeValue: string): Fake => ({ nodeType: 3, nodeValue }) as Fake;
const comment = (nodeValue: string): Fake => ({ nodeType: 8, nodeValue }) as Fake;
const all: Fake[] = [];
function el(localName: string, attrs: Record<string, string> = {}, ...childNodes: Fake[]): Fake {
  const node: Fake = {
    nodeType: 1,
    nodeValue: null,
    localName,
    id: attrs.id ?? "",
    parentElement: null,
    ownerDocument: doc,
    childNodes,
    children: childNodes.filter((c) => c.nodeType === 1),
    attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    getAttribute: (n) => attrs[n] ?? null,
    getRootNode: () => ({ querySelectorAll: (s) => all.filter((e) => s === `#${e.id}` || s === `[data-testid="${e.getAttribute("data-testid")}"]`) }),
  };
  for (const c of childNodes) c.parentElement = node;
  all.push(node);
  return node;
}
const env = { document: doc, style: () => ({ getPropertyValue: (n: string) => (n === "color" ? "red" : "") }), escape: (v: string) => v };

test("허용한 속성과 보이는 글만 나오고 값·data-*·스크립트·스타일·입력 내용은 빠진다", () => {
  const password = el("input", { type: "password", value: "CANARY-attr", "data-token": "CANARY-data", onclick: "CANARY-on", style: "CANARY-style", class: "pw", "aria-label": "비밀번호" });
  password.value = "CANARY-typed";
  const root = el(
    "form",
    { id: "f", "data-state": "CANARY-state", action: "CANARY-action" },
    text("로그인"),
    comment("CANARY-comment"),
    password,
    el("script", {}, text("window.token='CANARY-script'")),
    el("style", {}, text("CANARY-css")),
    el("template", {}, text("CANARY-template")),
    el("noscript", {}, text("CANARY-noscript")),
    el("textarea", { name: "memo" }, text("CANARY-textarea")),
    el("iframe", { src: "/inner" }, text("CANARY-iframe")),
  );
  const got = collectElement(root, env)!;
  expect(JSON.stringify(got)).not.toContain("CANARY");
  expect(got.tree).toEqual({
    tag: "form",
    attrs: [["id", "f"]],
    children: [
      "로그인",
      { tag: "input", attrs: [["type", "password"], ["class", "pw"], ["aria-label", "비밀번호"]], children: [] },
      { tag: "textarea", attrs: [["name", "memo"]], children: [] },
      { tag: "iframe", attrs: [["src", "/inner"]], children: [] },
    ],
  });
  expect(got.styles).toEqual([["color", "red"]]);
  expect(got.selector).toBe("#f");
});

test("선택자는 고유한 id에서 시작하고 같은 태그는 순번을 붙인다. 스크립트를 골라도 내용은 없다", () => {
  all.length = 0;
  const second = el("li", {}, text("둘"));
  el("div", { id: "menu" }, el("ul", {}, el("li", {}, text("하나")), second));
  expect(collectElement(second, env)!.selector).toBe("#menu > ul > li:nth-of-type(2)");
  expect(collectElement(el("script", {}, text("CANARY")), env)!.tree).toEqual({ tag: "script", attrs: [], children: [] });
  expect(collectElement({ ...el("p"), ownerDocument: {} }, env)).toBeNull();
});
