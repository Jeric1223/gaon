import { expect, test } from "bun:test";
import { buildSrcDoc } from "./srcdoc";

test("srcDoc은 CSP 메타로 시작해 외부 네트워크를 막는다", () => {
  const doc = buildSrcDoc("<p>hi</p>", "<style>x</style>");
  expect(doc.startsWith(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'">`)).toBe(true);
});

test("srcDoc은 클라이언트 스크립트를 위젯 HTML보다 먼저 넣는다", () => {
  const doc = buildSrcDoc("<p>hi</p>", "");
  expect(doc.indexOf("window.gaon")).toBeGreaterThan(0);
  expect(doc.indexOf("window.gaon")).toBeLessThan(doc.indexOf("<p>hi</p>"));
  expect(doc.endsWith("<p>hi</p>")).toBe(true);
});

test("위젯 HTML이 CSP 메타를 닫는 척해도 앞선 메타가 먼저 적용된다", () => {
  const doc = buildSrcDoc(`<meta http-equiv="Content-Security-Policy" content="default-src *">`, "");
  expect(doc.indexOf("default-src 'none'")).toBeLessThan(doc.indexOf("default-src *"));
});
