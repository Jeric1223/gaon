// 페이지에서 무엇을 읽어 나오는지. 화면 없이 흉내 낸 DOM으로 본다(실제 webview는 check:ui webapps).
import { expect, test } from "bun:test";
import { collectText, type TextEnv, type TextNode } from "./handoffPage";

type Fake = TextNode & { css?: Partial<ReturnType<TextEnv["style"]>>; value?: string };
const text = (nodeValue: string): Fake => ({ nodeType: 3, nodeValue }) as Fake;
function el(localName: string, attrs: Record<string, string> = {}, childNodes: Fake[] = [], css: Fake["css"] = {}, more: Partial<Fake> = {}): Fake {
  const node: Fake = { nodeType: 1, nodeValue: null, localName, parentElement: null, childNodes, css, getAttribute: (n) => attrs[n] ?? null, getRootNode: () => ({}), ...more };
  for (const c of childNodes) c.parentElement = node;
  return node;
}
const BLOCK = ["div", "p", "li", "body", "html"];
const env: TextEnv = { style: (e) => ({ display: BLOCK.includes(e.localName) ? "block" : "inline", visibility: "visible", opacity: "1", whiteSpace: "normal", ...(e as Fake).css }) };

test("보이는 글과 링크만 읽고, 입력 값·쓰던 답장·스크립트·안 보이는 것은 뺀다", () => {
  const password = el("input", { type: "password", value: "CANARY-attr" });
  password.value = "CANARY-typed";
  const root = el("div", {}, [
    el("p", {}, [text("  첫   줄 "), el("a", {}, [text("문서")], {}, { href: "https://a.example/doc" })]),
    el("p", {}, [text("둘째"), el("br"), text("셋째")]),
    password,
    el("textarea", {}, [text("CANARY-textarea")]),
    el("select", {}, [text("CANARY-select")]),
    el("div", { contenteditable: "" }, [text("CANARY-reply")]),
    el("div", { contenteditable: "true" }, [text("CANARY-reply2")]),
    el("div", { role: "textbox" }, [text("CANARY-textbox")]),
    el("script", {}, [text("CANARY-script")]),
    el("style", {}, [text("CANARY-style")]),
    el("div", {}, [text("CANARY-none")], { display: "none" }),
    el("div", {}, [text("CANARY-opacity")], { opacity: "0" }),
    el("div", {}, [text("CANARY-invisible")], { visibility: "hidden" }),
    el("a", {}, [text("x")], {}, { href: "javascript:CANARY()" }),
  ]);
  const got = collectText(el("body", {}, [root]).childNodes[0]!, env);
  expect(JSON.stringify(got)).not.toContain("CANARY");
  expect(got.text).toBe("첫 줄 문서\n둘째\n셋째\nx");
  expect(got.links).toEqual(["https://a.example/doc"]);
  expect(got.canWiden).toBe(true);
});

test("입력 칸 안이나 안 보이는 것을 고르면 아무것도 읽지 않는다", () => {
  const inside = el("span", {}, [text("CANARY")]);
  el("body", {}, [el("div", { contenteditable: "true" }, [inside])]);
  expect(collectText(inside, env).text).toBe("");
  const input = el("input", { value: "CANARY" });
  el("body", {}, [input]);
  expect(collectText(input, env)).toMatchObject({ text: "", links: [] });
});

test("열린 shadow root의 글을 읽고, 글 노드를 고르면 그 요소를 읽는다", () => {
  const host = el("x-card", {}, [], {}, { shadowRoot: { childNodes: [el("p", {}, [text("그림자 글")])] } });
  el("body", {}, [host]);
  expect(collectText(host, env).text).toBe("그림자 글");
  const p = el("p", {}, [text("글 노드")]);
  el("body", {}, [p]);
  expect(collectText(p.childNodes[0]!, env).text).toBe("글 노드");
});

test("body에서는 더 넓힐 수 없다", () => {
  const body = el("body", {}, [el("p", {}, [text("끝")])]);
  el("html", {}, [body]);
  expect(collectText(body, env).canWiden).toBe(false);
});
