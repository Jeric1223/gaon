import { beforeEach, expect, test } from "bun:test";
import { useQuickCommands } from "./quickCommands";

beforeEach(() => useQuickCommands.setState({ byWorkspace: {} }));

test("워크스페이스마다 이름·명령을 저장하고 지운다. 앞뒤 공백은 떼고 빈 값은 받지 않는다", () => {
  const q = useQuickCommands.getState();
  expect(q.add("/w", "  테스트 ", " bun test ")).toBe(true);
  expect(q.add("/w", "", "ls")).toBe(false);
  expect(q.add("/w", "빈 명령", "   ")).toBe(false);
  q.add("/other", "빌드", "npm run build");
  const list = useQuickCommands.getState().byWorkspace["/w"]!;
  expect(list.map(({ name, command }) => [name, command])).toEqual([["테스트", "bun test"]]);
  useQuickCommands.getState().remove("/w", list[0]!.id);
  expect(useQuickCommands.getState().byWorkspace["/w"]).toEqual([]);
  expect(useQuickCommands.getState().byWorkspace["/other"]).toHaveLength(1);
});
