// 초안의 값 확인과, 어느 프로젝트인지 분명한지의 판단.
import { expect, test } from "bun:test";
import type { Project } from "../../shared/protocol";
import { clearProject, draftContent } from "./drafts";

const base = { projectId: "a", text: " 고쳐 ", maxSteps: 5, autonomy: "ask-user" };

test("빈 값은 빼고 앞뒤 빈칸을 지운다. 적지 않은 상한·방식은 기본값이다", () => {
  expect(draftContent({ ...base, verify: "  " })).toEqual({ projectId: "a", text: "고쳐", maxSteps: 5, autonomy: "ask-user" });
  expect(draftContent({ projectId: "a", text: "x" })).toEqual({ projectId: "a", text: "x", maxSteps: 30, autonomy: "ask-user" });
  expect(draftContent({ ...base, verify: " bun test ", maxUsd: 2, extra: "버림" })).toEqual({ projectId: "a", text: "고쳐", verify: "bun test", maxUsd: 2, maxSteps: 5, autonomy: "ask-user" });
});

test("범위를 벗어난 값과 보이지 않는 글자는 거부한다", () => {
  const bad: [Record<string, unknown>, string][] = [
    [{ projectId: "" }, "프로젝트"],
    [{ text: " " }, "적어"],
    [{ text: "가".repeat(4001) }, "4000자"],
    [{ verify: "a".repeat(501) }, "500자"],
    [{ verify: "echo ok\u202e; rm x" }, "보이지 않는"],
    [{ verify: "echo ok\rrm x" }, "보이지 않는"],
    [{ text: "a\u200bb" }, "보이지 않는"],
    [{ text: "a\u2028b" }, "보이지 않는"],
    [{ maxUsd: 0 }, "비용 상한"],
    [{ maxUsd: NaN }, "비용 상한"],
    [{ maxUsd: "5" }, "비용 상한"],
    [{ maxSteps: 0 }, "지시 상한"],
    [{ maxSteps: 101 }, "지시 상한"],
    [{ maxSteps: 1.5 }, "지시 상한"],
    [{ autonomy: "bypass" }, "권한 방식"],
  ];
  for (const [over, message] of bad) expect(() => draftContent({ ...base, ...over })).toThrow(message);
});

const p = (id: string, name: string) => ({ id, name }) as Project;
const two = [p("a", "shop"), p("b", "blog")];

test("프로젝트는 사용자가 하나만 이름을 말했고 모델의 것과 같을 때, 또는 하나뿐일 때만 분명하다", () => {
  expect(clearProject("Shop에 결제를 넣어 줘", two, "a")).toBe("a");
  expect(clearProject("결제를 넣어 줘", two, "a")).toBeUndefined();
  expect(clearProject("shop과 blog 중에 결제를 넣어 줘", two, "a")).toBeUndefined();
  expect(clearProject("blog에 넣어 줘", two, "a")).toBeUndefined();
  expect(clearProject("workshop 정리", two, "a")).toBeUndefined();
  expect(clearProject("shop-admin 정리", two, "a")).toBeUndefined();
  expect(clearProject("결제를 넣어 줘", [two[0]!], "a")).toBe("a");
  expect(clearProject("결제를 넣어 줘", [two[0]!], "b")).toBeUndefined();
  // 이름이 같은 폴더가 둘이면 말만으로는 고를 수 없다.
  expect(clearProject("shop 고쳐", [p("a", "shop"), p("c", "shop")], "a")).toBeUndefined();
});
