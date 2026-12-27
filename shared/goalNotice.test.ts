import { expect, test } from "bun:test";
import { APP_PAUSE, USER_PAUSE, goalAlert, goalNeedsUser } from "./goalNotice";
import type { Goal } from "./protocol";

const goal = (status: Goal["status"], o: Partial<Goal> = {}) => ({ id: "g", status, ...o }) as Goal;

test("답 대기·멈춤·실패·완료로 바뀔 때만 제목이 있다", () => {
  const run = goal("running");
  expect(goalAlert(run, goal("waiting-user", { question: "?" }))).toBe("목표 확인 필요");
  expect(goalAlert(run, goal("paused", { pauseReason: "비용 상한" }))).toBe("목표 일시정지");
  expect(goalAlert(run, goal("failed"))).toBe("목표 실패");
  expect(goalAlert(run, goal("done"))).toBe("목표 완료");
  for (const s of ["scheduled", "deciding", "running", "stopped"] as const) expect(goalAlert(goal("paused"), goal(s))).toBeUndefined();
});

test("같은 상태가 다시 오면 알리지 않고, 답한 뒤 다시 물으면 알린다", () => {
  const ask = goal("waiting-user", { question: "?" });
  expect(goalAlert(ask, ask)).toBeUndefined();
  expect(goalAlert(goal("deciding"), ask)).toBe("목표 확인 필요");
});

test("권한 대기(질문 없음)는 알리지도, 사람이 필요한 목표로 세지도 않는다", () => {
  expect(goalAlert(goal("running"), goal("waiting-user"))).toBeUndefined();
  expect(goalNeedsUser(goal("waiting-user"))).toBe(false);
});

test("빼는 것은 사용자가 직접 멈춘 네 가지뿐이다. 앱 재시작·연결 끊김도 사람이 볼 것으로 센다", () => {
  expect(Object.values(USER_PAUSE).sort()).toEqual(["분업 일시정지", "사용자 개입", "사용자 중단", "일시정지"]);
  for (const pauseReason of Object.values(USER_PAUSE)) {
    expect(goalAlert(goal("running"), goal("paused", { pauseReason }))).toBeUndefined();
    expect(goalNeedsUser(goal("paused", { pauseReason }))).toBe(false);
  }
  for (const pauseReason of [...Object.values(APP_PAUSE), "사용량 한도", undefined]) {
    expect(goalAlert(goal("running"), goal("paused", { pauseReason }))).toBe("목표 일시정지");
    expect(goalNeedsUser(goal("paused", { pauseReason }))).toBe(true);
  }
});
