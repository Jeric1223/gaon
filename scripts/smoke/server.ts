// 점검용 서버: 실제 서버·Connection에 가짜 하네스를 꽂는다. 팩·키체인·폰·봇·사용량 조회는 붙이지 않는다.
// node(tsx)로 띄운다(Connection이 node-pty를 읽는다). HOME은 부르는 쪽이 임시 폴더로 준다.
import { homedir } from "node:os";
import path from "node:path";
import { Connection } from "../../server/connection";
import { startServer } from "../../server/index";
import { TrustStore } from "../../server/packs/trust";
import { BRAND } from "../../shared/brand";
import { history } from "../perf/data";
import { createFake, REPLY } from "./fake";

async function main() {
  // GAON_SMOKE_SEED=N이면 메시지 N개짜리 지난 세션 "perf"를 준비한다.
  const seed = Number(process.env.GAON_SMOKE_SEED) || 0;
  const fake = createFake(REPLY, seed ? { perf: history(seed) } : {});
  const secrets = new Map<string, string>();
  const trust = new TrustStore(path.join(homedir(), BRAND.settingsDir, "trusted-packs.json"));
  const server = await startServer({
    port: 0,
    localToken: process.env.GAON_SMOKE_TOKEN!,
    makeConnection: (send) =>
      new Connection(send, {
        ...fake,
        packs: [],
        secrets: { get: async (k) => secrets.get(k), set: async (k, v) => void secrets.set(k, v) },
        startGateway: async () => {
          throw new Error("점검에서는 게이트웨이를 쓰지 않습니다");
        },
        trust,
      }),
  });
  console.log(`ready ${server.port}`);
}

void main();
