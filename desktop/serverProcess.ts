import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { BRAND } from "../shared/brand";
import { DeviceStore } from "../server/devices/store";
import { Hub } from "../server/phone/hub";
import { createPhoneService } from "../server/phone/service";
import { apnsSendFromEnv, createPush } from "../server/phone/push";
import { Connection } from "../server/connection";
import { startGateway, type SecretStore } from "../server/gateway/gateway";
import { listHarnesses, openSession } from "../server/harness/manager";
import { startServer } from "../server/index";
import { applyLoginPath } from "../server/loginPath";
import { listPacks } from "../server/packs/loader";
import { suggestCommitMessage } from "../server/git/message";
import { readItermProfile } from "../server/terminal/itermProfile";
import { fetchClaudeUsage } from "../server/usage/claude";
import { claudeHistory } from "../server/history/claude";

/** 서버를 Electron 메인 프로세스 안에서 띄운다. 127.0.0.1의 임의 포트 + 매 실행마다 새 난수 토큰. */
export async function startEmbeddedServer(opts: { packsDirs: string[]; userPacksDir: string; secrets: SecretStore }) {
  applyLoginPath();
  const packs = await listPacks([...opts.packsDirs, opts.userPacksDir]);
  const token = randomBytes(32).toString("hex");
  const hub = new Hub();
  const settingsDir = path.join(homedir(), BRAND.settingsDir);
  const phone = createPhoneService({
    hub,
    devices: new DeviceStore(settingsDir),
    port: BRAND.phonePort,
    push: createPush({ dir: settingsDir, hub, send: apnsSendFromEnv() }),
  });
  // 이미 페어링된 폰이 있으면 바로 연다. 포트가 막혀 있어도 앱은 떠야 하므로 실패는 기록만 한다.
  phone.start().catch((e) => console.error("폰 연결을 시작하지 못했습니다:", e));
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
        termProfile: readItermProfile,
        commitMessage: suggestCommitMessage,
        history: claudeHistory,
        hub,
        phone,
        worktreeRoot: path.join(settingsDir, "worktrees"),
      }),
  });
  return { port: s.port, token, close: () => Promise.all([s.close(), phone.close()]).then(() => {}) };
}
