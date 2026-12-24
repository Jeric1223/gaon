import { expect, test } from "bun:test";
import { checkSummary } from "./prChecks";

const c = (state: "pass" | "fail" | "pending" | "skip") => ({ name: state, state });

test("체크 요약: 건너뛴 것은 세지 않고, 실패가 있으면 bad, 진행 중이면 pending", () => {
  expect(checkSummary([c("pass"), c("pass"), c("skip")])).toEqual({ label: "체크 2/2 통과", level: "ok", pending: false });
  expect(checkSummary([c("pass"), c("fail"), c("pending")])).toEqual({ label: "체크 1/3 통과 · 실패 1 · 진행 중 1", level: "bad", pending: true });
  expect(checkSummary([c("pass"), c("pending")])).toEqual({ label: "체크 1/2 통과 · 진행 중 1", level: "pending", pending: true });
  expect(checkSummary([c("skip")])).toBeNull();
  expect(checkSummary([])).toBeNull();
});
