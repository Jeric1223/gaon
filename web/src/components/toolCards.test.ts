// 도구 칩은 설명을, 동의 화면(권한 카드)은 실제 명령을 보인다.
import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PermissionCard } from "./PermissionCard";
import { ToolChip } from "./ToolChip";

const input = { command: "rm -rf build", description: "빌드 폴더 지우기" };

test("Bash 칩과 하위 도구 줄은 설명을 보이고, 펼친 입력에는 명령이 있다", () => {
  const html = renderToStaticMarkup(createElement(ToolChip, { m: { role: "tool", text: "Bash", input, sub: { count: 1, last: { name: "Bash", input } } } }));
  expect(html).toContain('<span class="tool-summary">빌드 폴더 지우기</span>');
  expect(html).toMatch(/class="tool-sub">[^]*?Bash[^<]*(<!-- -->[^<]*)*빌드 폴더 지우기/);
  expect(html).toMatch(/<pre class="tool-input">[^<]*rm -rf build/);
});

test("설명이 있는 Bash도 권한 카드의 요약은 실제 명령이다", () => {
  const html = renderToStaticMarkup(createElement(PermissionCard, { p: { id: "p1", tool: "Bash", input }, onAnswer: () => {} }));
  expect(html).toContain('<code class="perm-summary">rm -rf build</code>');
});
