// 작업 모드 선택칸: 모델 앞에서 지금 모드를 보이고, 고를 수 없는 모드는 이유를 보인다.
import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChatSettings } from "../../../shared/protocol";
import type { WorkMode } from "../workModes";
import { SessionControls } from "./SessionControls";

const options = { models: [{ id: "opus", label: "Opus", efforts: ["low", "high"] }], permissionModes: ["default" as const] };
const modes: WorkMode[] = [{ name: "설계", model: "opus", effort: "high" }, { name: "구현", model: "sonnet", effort: "medium" }];
const render = (settings: ChatSettings, list: WorkMode[] = modes) => renderToStaticMarkup(createElement(SessionControls, { options, settings, modes: list, onChange: () => {} }));

test("모델 선택 앞에 지금 모드를 보인다", () => {
  const html = render({ model: "opus", effort: "high" });
  expect(html.indexOf('aria-label="작업 모드"')).toBeLessThan(html.indexOf('aria-label="모델"'));
  expect(html).toContain('<option value="설계" selected="">설계</option>');
  expect(html).not.toContain("직접 설정");
});

test("같은 모드가 없으면 직접 설정이고, 고를 수 없는 모드는 이유와 함께 비활성", () => {
  const html = render({ model: "opus", effort: "low" });
  expect(html).toMatch(/<option value="" disabled="" selected="">직접 설정<\/option>/);
  expect(html).toContain('<option value="구현" disabled="">구현 (모델 목록에 sonnet 없음)</option>');
});

test("모드가 없으면 숨긴다", () => {
  expect(render({}, [])).not.toContain("작업 모드");
});
