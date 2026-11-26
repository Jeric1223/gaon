import { randomBytes } from "node:crypto";
import { Connection } from "../server/connection";
import { startGateway, type SecretStore } from "../server/gateway/gateway";
import { listHarnesses, openSession } from "../server/harness/manager";
import { startServer } from "../server/index";
import { listPacks } from "../server/packs/loader";
import { fetchClaudeUsage } from "../server/usage/claude";
import { claudeHistory } from "../server/history/claude";

/** 서버를 Electron 메인 프로세스 안에서 띄운다. 127.0.0.1의 임의 포트 + 매 실행마다 새 난수 토큰. */
export async function startEmbeddedServer(opts: { packsDirs: string[]; userPacksDir: string; secrets: SecretStore }) {
  const packs = await listPacks([...opts.packsDirs, opts.userPacksDir]);
  const token = randomBytes(32).toString("hex");
  const s = await startServer({
    port: 0,
    localToken: token,
    makeConnection: (send) =>
      new Connection(send, {
        packs,
        userPacksDir: opts.userPacksDir,
        secrets: opts.secrets,
        harness: { list: listHarnesses, open: openSession },
        startGateway,
        usage: fetchClaudeUsage,
        history: claudeHistory,
      }),
  });
  return { port: s.port, token, close: s.close };
}
