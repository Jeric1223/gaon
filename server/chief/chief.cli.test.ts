import { expect, test } from "bun:test";
import { runIsolated } from "../harness/fakeApi";
import type { ChiefDraft, ChiefItem } from "../../shared/protocol";

test("실제 claude: 비서에게는 읽기 도구 셋과 초안·답 전달·제어 카드 도구만 가고, 설정·훅·MCP·전체 허용이 따라 들어오지 않으며, 다시 켜도 대화가 이어진다", async () => {
  const out = await runIsolated<{ tools: string[]; system: string; results: string; ran: string[]; control: string[]; items: ChiefItem[]; resumed: string; drafts: ChiefDraft[]; goals: string[]; repoFiles: string }>(`${import.meta.dir}/chief.fixture.ts`);
  expect(out.tools).toEqual(["mcp__chief__list_projects", "mcp__chief__pause_goal", "mcp__chief__project_status", "mcp__chief__propose_goal", "mcp__chief__read_goal", "mcp__chief__reply_to_goal", "mcp__chief__resume_goal", "mcp__chief__stop_goal"]);
  expect(out.ran).toEqual([]);
  expect(out.control).toEqual(["project-hook", "project-prompt-hook"]);
  expect(out.system).toContain("총괄 비서");
  expect(out.system + out.results).not.toContain("MEMORY-MARK");
  // 도구가 실제 프로젝트를 읽었고, 주지 않은 도구와 목록에 없는 경로는 거절됐다.
  expect(out.results).toContain("결제 화면 고치기");
  expect(out.results).toContain("카드 결제도 넣을까요?");
  expect(out.results).toContain("No such tool available");
  expect(out.results).toContain("목록에 없는 프로젝트입니다");
  // 실제 CLI를 거친 propose_goal은 초안만 만든다: 목표는 심어 둔 하나뿐이고, 인자로 넣은 auto도 쓰지 않는다.
  expect(out.drafts).toEqual([expect.objectContaining({ text: "결제 마저 하기", status: "open", autonomy: "ask-user" })]);
  expect(out.goals).toEqual(["g1"]);
  expect(out.repoFiles).toBe("");
  // 비서가 시작하지 않은 목표에는 답을 보낼 수 없다.
  expect(out.results).toContain("비서가 시작한 목표가 아닙니다");
  expect(out.items.filter((i) => i.type === "reply")).toEqual([]);
  expect(out.resumed).toContain("지금 뭐 돌고 있어?");
  expect(out.resumed).toContain("아까 뭐랬지?");
  expect(out.items.filter((i) => i.type === "user")).toHaveLength(2);
  expect(out.items.filter((i) => i.type === "notice")).toEqual([]);
}, 120_000);
