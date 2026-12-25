import type { IssueCard } from "../../shared/protocol";

const DOING = /progress|doing|진행/i;
const MAX_DONE = 20;

/** 칸반 열: 할 일(열림), 진행 중(열림 + 담당자 또는 진행 라벨), 닫힘(받은 순서로 최근 20개). */
export function issueColumns(issues: IssueCard[]): { todo: IssueCard[]; doing: IssueCard[]; done: IssueCard[] } {
  const open = issues.filter((i) => i.state === "open");
  const doing = (i: IssueCard) => i.assignees.length > 0 || i.labels.some((l) => DOING.test(l));
  return {
    todo: open.filter((i) => !doing(i)),
    doing: open.filter(doing),
    done: issues.filter((i) => i.state === "closed").slice(0, MAX_DONE),
  };
}
