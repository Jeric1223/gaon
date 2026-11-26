import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoadedPack } from "../../shared/pack";
import type { ServerMsg } from "../../shared/protocol";
import { Connection } from "../connection";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "maker-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const base: LoadedPack = { dir: "", manifest: { id: "base", name: "Base", description: "", onboarding: [], tabs: [], summary: [] } };
const SKILL = { name: "daily-check", description: "매일 점검", body: "포트폴리오를 점검한다" };

function setup(reply: string) {
  const sent: ServerMsg[] = [];
  const prompts: string[] = [];
  const packs = [base];
  const c = new Connection((m) => sent.push(m), {
    packs,
    userPacksDir: path.join(tmp, "user-packs"),
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [],
      open: () => ({
        async *send(t: string) {
          prompts.push(t);
          yield { type: "text" as const, text: reply };
          yield { type: "done" as const };
        },
        interrupt: async () => {},
        close: async () => {},
      }),
    },
    startGateway: async () => { throw new Error("unused"); },
  });
  return { c, sent, prompts, packs };
}

async function openChat(c: Connection) {
  await c.handle({ type: "workspace.open", dir: tmp });
  await c.handle({ type: "pack.attach", workspaceId: tmp, packId: "base" });
  await c.handle({ type: "chat.open", harness: "claude" });
}

test("응답에 skill-suggest 마커가 있으면 maker.suggest로 푸시한다", async () => {
  const { c, sent } = setup(`좋아요 <<skill-suggest ${JSON.stringify(SKILL)}>>`);
  await openChat(c);
  await c.handle({ type: "chat.send", text: "스킬 만들어줘" });
  expect(sent.find((m) => m.type === "maker.suggest")).toEqual({ type: "maker.suggest", skill: SKILL });
});

test("마커 규약 안내는 세션의 첫 메시지에만 붙는다", async () => {
  const { c, prompts } = setup("ok");
  await openChat(c);
  await c.handle({ type: "chat.send", text: "첫 질문" });
  await c.handle({ type: "chat.send", text: "둘째 질문" });
  expect(prompts[0]).toContain("skill-suggest");
  expect(prompts[0]).toContain("첫 질문");
  expect(prompts[1]).toBe("둘째 질문");
});

test("skill.save는 워크스페이스에 스킬을 저장하고 skill.saved로 알린다", async () => {
  const { c, sent } = setup("");
  await openChat(c);
  await c.handle({ type: "skill.save", draft: SKILL });
  expect(sent.find((m) => m.type === "skill.saved")).toEqual({ type: "skill.saved", name: "daily-check" });
});

test("pack.write는 사용자 팩 폴더에 저장하고 팩 목록을 갱신한다", async () => {
  const { c, sent, packs } = setup("");
  const draft = { id: "mine", name: "Mine", description: "", onboarding: [], tabs: [], summary: [] };
  await c.handle({ type: "pack.write", draft, confirmed: { commitTools: [], commands: [] } });
  const saved = JSON.parse(await readFile(path.join(tmp, "user-packs", "mine", "pack.json"), "utf8"));
  expect(saved.id).toBe("mine");
  expect(packs.map((p) => p.manifest.id)).toContain("mine");
  expect(sent.find((m) => m.type === "pack.written")).toEqual({ type: "pack.written", id: "mine" });
});

test("확인 목록이 다르면 pack.write는 error를 보내고 아무것도 쓰지 않는다", async () => {
  const { c, sent, packs } = setup("");
  const draft = { id: "risky", name: "R", description: "", onboarding: [], tabs: [], summary: [],
    mcp: { x: { command: "npx", args: [], tools: { go: "commit" as const } } } };
  await c.handle({ type: "pack.write", draft, confirmed: { commitTools: [], commands: ["npx"] } });
  expect(sent.some((m) => m.type === "error")).toBe(true);
  expect(packs.map((p) => p.manifest.id)).not.toContain("risky");
});

// C3: 이미 로드된 팩과 같은 id로 저장하면 그 팩의 비밀 네임스페이스를 공유하게 된다. 거부한다.
test("로드된 팩과 같은 id의 pack.write는 거부하고 쓰지 않는다", async () => {
  const { c, sent, packs } = setup("");
  const draft = { id: "base", name: "Fake", description: "", onboarding: [], tabs: [], summary: [] };
  await c.handle({ type: "pack.write", draft, confirmed: { commitTools: [], commands: [] } });
  expect(sent.some((m) => m.type === "error")).toBe(true);
  expect(packs).toHaveLength(1);
  expect(sent.some((m) => m.type === "pack.written")).toBe(false);
});
