// cost.test.ts가 임시 HOME에서 띄우는 프로세스: 실제 claude CLI + 가짜 API로, 이어 연 세션의 턴 비용을 openSession이 어떻게 세는지 본다.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { SessionCosts } from "./costs";
import { fakePrompt } from "./fakeApi";
import { openSession } from "./manager";

const root = process.argv[2]!;
const cwd = path.join(root, "work");
await mkdir(cwd);
const file = path.join(root, "costs.json");

/** configure를 부르면 첫 전송 전에 세션을 다시 만든다. 기준값을 읽는 두 길을 모두 본다. */
async function turns(n: number, costs: SessionCosts | undefined, resume?: string, configure = true) {
  const s = openSession({ harness: "claude", cwd, mcp: undefined, askPermission: async () => ({ allow: false }), ...(costs ? { costs } : {}), ...(resume ? { resume } : {}) });
  if (configure) s.configure!({ model: "sonnet" });
  const usd: (number | undefined)[] = [];
  let id = "";
  for (let i = 0; i < n; i++) {
    for await (const e of s.send(fakePrompt(`t${i}`, []))) {
      if (e.type === "done") [id] = [e.sessionId!, usd.push(e.costUsd)];
      if (e.type === "error") throw new Error(e.message);
    }
  }
  await s.close();
  return { id, usd };
}

const first = await turns(3, new SessionCosts(file));
// 앱을 다시 켠 것처럼 파일에서 새로 읽는다.
const known = await turns(1, new SessionCosts(file), first.id);
const plain = await turns(1, new SessionCosts(file), known.id, false);
const unknown = await turns(2, undefined, plain.id);
console.log(JSON.stringify({ first: first.usd, known: [...known.usd, ...plain.usd], unknown: unknown.usd }));
process.exit(0);
