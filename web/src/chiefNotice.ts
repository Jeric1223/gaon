import type { ChiefItem, ChiefReportKind, ChiefState, Goal } from "../../shared/protocol";

const TITLE: Record<ChiefReportKind, string> = { waiting: "비서: 답을 기다리는 목표", done: "비서: 목표 완료", failed: "비서: 목표 실패", paused: "비서: 목표가 멈춤" };

type Items = Pick<ChiefState, "items">;

/** 가장 나중 소식의 번호. 없으면 0. */
export const lastReport = (s: Items | null): number => Math.max(0, ...(s?.items ?? []).map((i) => i.report ?? 0));

/**
 * 앞 상태에 없던 소식. 앞 상태가 없으면(앱을 막 켰다) 지난 소식이라 알리지 않는다.
 * 연결이 끊겨도 앞 상태는 남으므로 그사이 온 소식은 다시 붙었을 때 한 번 알린다.
 */
export function newReports(before: Items | null, after: Items): ChiefItem[] {
  if (!before) return [];
  const last = lastReport(before);
  return after.items.filter((i) => i.type === "report" && i.report! > last);
}

/** 소식의 OS 알림. 번호가 tag라 창이 여럿이어도 하나만 남는다. 답하는 법을 적은 둘째 줄은 뺀다. */
export const chiefNotification = (i: ChiefItem) => ({ title: i.kind ? TITLE[i.kind] : "비서 소식", body: i.text.split("\n")[0]!, tag: `chief\n${i.report}` });

/** 비서가 돌리는 채팅. 목표 소식이 채팅보다 먼저 올 수 있어 id로도 본다(server/chief/host.ts가 붙인다). */
export const byChief = (chatId: string, hosted: boolean | undefined): boolean => !!hosted || chatId.startsWith("chief-");

/** 비서가 돌리는 채팅에서 목표가 도는 중이다. 이때의 턴·권한은 비서 소식이 알리므로 채팅 알림을 겹쳐 띄우지 않는다. */
export const chiefReports = (hosted: boolean | undefined, goal: Goal | undefined): boolean => !!hosted && (goal?.status === "running" || goal?.status === "deciding" || goal?.status === "waiting-user");
