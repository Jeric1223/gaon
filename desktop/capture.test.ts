// 화면을 찍는 순서와, 숨기지 못했거나 비밀이 보이면 이미지를 내보내지 않는지. 실제 가려지는 것은 check:ui inspect가 본다.
import { expect, test } from "bun:test";
import { captureElement, HIDE_CSS, MASKED_IN_CAPTURE, MEASURE, shadowHides, showsSecret } from "./capture";

const field = { nodeName: "INPUT", attributes: ["type", "PassWord"] };

function fake(more: { exposed?: boolean[]; text?: string[]; width?: number; fail?: string; destroyed?: boolean; shadow?: boolean[] } = {}) {
  const calls: string[] = [];
  let measured = 0;
  let read = 0;
  const guest = {
    insertCSS: async (css: string, o: { cssOrigin: "user" }) => (more.fail === "insertCSS" && (await Promise.reject(new Error("x"))), calls.push(`insert ${css === HIDE_CSS} ${o.cssOrigin}`), "k"),
    removeInsertedCSS: async (key: string) => void calls.push(`remove ${key}`),
    isDestroyed: () => !!more.destroyed,
  };
  const send = async (method: string) => {
    calls.push(method);
    if (more.fail === method) throw new Error("x");
    if (method === "Page.captureScreenshot") return { data: Buffer.from("png").toString("base64") };
    if (method === "DOM.getDocument") return { root: { nodeName: "#document", children: more.shadow?.[read++] ? [{ nodeName: "DIV", shadowRoots: [{ nodeName: "#document-fragment", shadowRootType: "closed", children: [field] }] }] : [] } };
    const i = measured++;
    return { result: { value: { x: 0, y: 0, width: more.width ?? 10, height: 10, text: more.text?.[i] ?? "글", exposed: more.exposed?.[i] ?? false } } };
  };
  return { calls, run: (fit: (b: Buffer) => Buffer | null = (b) => b) => captureElement(guest, send, "o", fit) };
}

test("숨긴 뒤에 찍고, 끝나면 숨김을 되돌린다", async () => {
  const f = fake();
  expect(await f.run()).toEqual({ png: Buffer.from("png") });
  expect(f.calls).toEqual(["insert true user", "Runtime.callFunctionOn", "DOM.getDocument", "Page.captureScreenshot", "Runtime.callFunctionOn", "DOM.getDocument", "remove k"]);
});

test.each<[string, Parameters<typeof fake>[0]]>([
  ["처음부터 비밀번호 칸이 보이면", { exposed: [true] }],
  ["찍은 뒤에 비밀번호 칸이 보이면", { exposed: [false, true] }],
  ["처음부터 shadow 안에 비밀번호 칸이 있으면", { shadow: [true] }],
  ["찍는 사이 shadow 안에 비밀번호 칸이 생기면", { shadow: [false, true] }],
  ["DOM을 읽지 못하면", { fail: "DOM.getDocument" }],
  ["보이는 글에 주소의 값이 있으면", { text: ["http://h/?k=CANARY"] }],
  ["찍는 사이 그런 글이 나타나면", { text: ["글", "Bearer CANARYCANARY"] }],
  ["보이는 넓이가 없으면", { width: 0 }],
  ["찍지 못하면", { fail: "Page.captureScreenshot" }],
])("%s 이미지를 내보내지 않고 숨김은 되돌린다", async (_, more) => {
  const f = fake(more);
  const got = await f.run();
  expect(got).toEqual({ note: expect.any(String) });
  expect(f.calls.at(-1)).toBe("remove k");
});

test("줄여도 큰 이미지는 빼고, 닫힌 화면에는 되돌리기를 하지 않는다", async () => {
  expect(await fake().run(() => null)).toEqual({ note: "이미지가 너무 커서 뺐습니다" });
  const gone = fake({ destroyed: true });
  await gone.run();
  expect(gone.calls).not.toContain("remove k");
});

test("비밀로 보이는 글의 기준", () => {
  for (const t of ["http://user:p@h/", "/a?b=1", "http://h/#tok", "Bearer abcdefghij", "eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.sig"]) expect(showsSecret(t)).toBe(true);
  for (const t of ["비밀번호", "http://localhost:3000/users", "a = b"]) expect(showsSecret(t)).toBe(false);
});

test("shadow 안에서 숨길 것을 가려낸다", () => {
  const inside = (node: { nodeName: string; attributes?: string[] }, shadowRootType = "open") => shadowHides({ nodeName: "DIV", shadowRoots: [{ nodeName: "#document-fragment", shadowRootType, children: [{ nodeName: "P", children: [node] }] }] });
  for (const node of [field, { nodeName: "IFRAME" }, { nodeName: "INPUT", attributes: ["autocomplete", "new-password"] }, { nodeName: "INPUT", attributes: ["name", "userPwd"] }, { nodeName: "INPUT", attributes: ["id", "passcode"] }]) expect(inside(node)).toBe(true);
  // 단서 없는 글 칸도 비밀번호 칸이었을 수 있어 센다.
  for (const node of [{ nodeName: "INPUT", attributes: ["type", "text", "name", "q"] }, { nodeName: "INPUT" }, { nodeName: "TEXTAREA" }]) expect(inside(node)).toBe(true);
  for (const type of ["button", "Submit", "reset", "checkbox", "radio", "range", "color"]) expect(inside({ nodeName: "INPUT", attributes: ["type", type] })).toBe(false);
  // 브라우저가 만든 shadow root와 shadow 밖(스타일시트가 숨긴다)은 세지 않는다.
  expect(inside(field, "user-agent")).toBe(false);
  expect(shadowHides({ nodeName: "BODY", children: [field] })).toBe(false);
});

test("숨김 스타일을 넣지 못하면 찍지 않는다", async () => {
  const f = fake({ fail: "insertCSS" });
  expect(await f.run()).toEqual({ note: "이미지를 찍지 못했습니다" });
  expect(f.calls).toEqual([]);
});

test("글자를 적는 칸은 종류와 이름에 상관없이 점으로 찍는다", () => {
  expect(HIDE_CSS).toContain(`${MASKED_IN_CAPTURE} { -webkit-text-security: disc !important; transition: none !important;`);
});

test("가려진 것을 확인하지 못한 칸이 하나라도 있으면 드러난 것으로 본다", async () => {
  type Box = { visibility?: string; webkitTextSecurity?: string };
  const measure = async (passwords: Box[], fields: Box[]) => {
    const document = { querySelectorAll: (selector: string) => (selector === MASKED_IN_CAPTURE ? fields : passwords) };
    const run = new Function("document", "getComputedStyle", "requestAnimationFrame", "scrollX", "scrollY", "innerWidth", "innerHeight", `return ${MEASURE}`)(document, (i: Box) => i, (f: () => void) => f(), 0, 0, 100, 100);
    const el = { nodeType: 1, scrollIntoView() {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 10, bottom: 10 }), innerText: "" };
    return (await run.call(el)).exposed;
  };
  const hidden = { visibility: "hidden" };
  const masked = { webkitTextSecurity: "disc" };
  expect(await measure([hidden], [masked, masked])).toBe(false);
  expect(await measure([], [])).toBe(false);
  expect(await measure([{ visibility: "visible" }], [masked])).toBe(true);
  expect(await measure([hidden], [masked, { webkitTextSecurity: "none" }])).toBe(true);
  expect(await measure([], [{}])).toBe(true);
});
