import { describe, expect, test } from "bun:test";
import { keychainService, parseClaudeUsage } from "./claude";

describe("parseClaudeUsage", () => {
  test("예전 형식(five_hour/seven_day)의 사용률과 리셋 시각", () => {
    const u = parseClaudeUsage({
      five_hour: { utilization: 42, resets_at: "2026-11-26T10:00:00Z" },
      seven_day: { utilization: 18, resets_at: null },
    });
    expect(u).toEqual({ fiveHour: 42, weekly: 18, resets: { fiveHour: Date.parse("2026-11-26T10:00:00Z") } });
  });

  test("새 형식(limits[])이 있으면 그 값을 쓰고 모델 한정 주간 창도 읽는다", () => {
    const u = parseClaudeUsage({
      five_hour: { utilization: 1, resets_at: null },
      limits: [
        { kind: "session", percent: 50, resets_at: "2026-11-26T10:00:00Z" },
        { kind: "weekly_all", percent: 20, resets_at: null },
        { kind: "weekly_scoped", percent: 70, resets_at: null, scope: { model: { display_name: "Opus" } } },
        { kind: "session", percent: null },
      ],
    });
    expect(u.fiveHour).toBe(50);
    expect(u.weekly).toBe(20);
    expect(u.scoped).toEqual({ label: "Opus", percent: 70 });
    expect(u.resets?.fiveHour).toBe(Date.parse("2026-11-26T10:00:00Z"));
  });

  test("값이 없으면 빈 객체", () => {
    expect(parseClaudeUsage({})).toEqual({});
  });
});

test("keychainService: 기본 설정 폴더는 고정 이름, 다른 폴더는 경로 해시를 붙인다", () => {
  expect(keychainService(undefined)).toBe("Claude Code-credentials");
  expect(keychainService("/tmp/x")).toMatch(/^Claude Code-credentials-[0-9a-f]{8}$/);
});
