import { expect, test } from "bun:test";
import { usageRows, usageView } from "./usage";

const now = Date.parse("2026-11-26T10:00:00Z");

test("짧은 라벨, 창마다 리셋까지 남은 시간, 가장 높은 사용률로 단계를 정한다", () => {
  const v = usageView({ fiveHour: 42.4, weekly: 81, resets: { fiveHour: now + (3 * 60 + 12) * 60_000, weekly: now + 2 * 86_400_000 } }, now)!;
  expect(v.label).toBe("5h 42% · 주간 81%");
  expect(v.title).toBe("5시간 창 42% · 3시간 12분 뒤 리셋\n주간 81% · 2일 뒤 리셋");
  expect(v.level).toBe("warn");
});

test("모델 한정 창은 툴팁에만, 값이 하나도 없으면 null", () => {
  const v = usageView({ fiveHour: 10, scoped: { label: "Opus", percent: 96 } }, now)!;
  expect(v.label).toBe("5h 10%");
  expect(v.title).toBe("5시간 창 10%\n주간(Opus) 96%");
  expect(v.level).toBe("bad");
  expect(usageView({}, now)).toBeNull();
});

test("usageRows: 사용량 창의 막대 행(이름·사용률·리셋까지·리셋 시각)", () => {
  const reset = now + 90 * 60_000;
  expect(usageRows({ fiveHour: 42.4, scoped: { label: "Opus", percent: 96 }, resets: { fiveHour: reset } }, now)).toEqual([
    { name: "5시간 창", percent: 42, level: "", reset: "1시간 30분 뒤 리셋", resetAt: reset },
    { name: "주간(Opus)", percent: 96, level: "bad" },
  ]);
});
