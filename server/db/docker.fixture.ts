// 통합 테스트용 임시 DB. GAON_DB_TEST=1일 때만 Docker로 띄운다. 이름·포트를 따로 쓰고 끝나면 지운다.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { DbConfig } from "../../shared/protocol";
import type { DbSession } from "./driver";
import { openDb } from "./catalog";

export const DOCKER = process.env.GAON_DB_TEST === "1";
/** 오류·메시지에 새는지 보려고 알아보기 쉬운 값을 쓴다. */
export const PASSWORD = "CANARY-db-password";

export const SERVERS = [
  { name: "MySQL 8.0", image: "mysql:8.0", kind: "mysql", port: 3306, user: "root", env: { MYSQL_ROOT_PASSWORD: PASSWORD, MYSQL_DATABASE: "app" } },
  { name: "MariaDB 11.4", image: "mariadb:11.4", kind: "mysql", port: 3306, user: "root", env: { MARIADB_ROOT_PASSWORD: PASSWORD, MARIADB_DATABASE: "app" } },
  { name: "PostgreSQL 17", image: "postgres:17", kind: "postgres", port: 5432, user: "postgres", env: { POSTGRES_PASSWORD: PASSWORD, POSTGRES_DB: "app" } },
] as const;

const docker = (...args: string[]) => new Promise<string>((resolve, reject) => execFile("docker", args, (e, out, err) => (e ? reject(new Error(err || e.message)) : resolve(out.trim()))));

/**
 * Docker가 정해 준 포트. 컨테이너를 여럿 띄우면 아직 0일 때가 있다.
 * 드라이버는 0을 기본 포트로 바꾸므로, 그대로 쓰면 이 컴퓨터에서 쓰는 진짜 DB에 붙는다. 그럴 수 있는 값은 절대 돌려주지 않는다.
 */
async function hostPort(name: string, inside: number): Promise<number> {
  for (let left = 40; left > 0; left--) {
    const port = Number((await docker("port", name, `${inside}/tcp`).catch(() => "")).split(":").at(-1));
    if (Number.isInteger(port) && port > 1024 && !SERVERS.some((s) => s.port === port)) return port;
    await Bun.sleep(250);
  }
  throw new Error("Docker가 포트를 정해 주지 않았습니다");
}

export interface TestDb {
  config: DbConfig;
  open(change?: Partial<DbConfig>): Promise<DbSession>;
  stop(): Promise<void>;
}

export async function startDb(server: (typeof SERVERS)[number]): Promise<TestDb> {
  const name = `gaon-db-test-${randomBytes(4).toString("hex")}`;
  await docker("run", "-d", "--rm", "--label", "gaon-db-test=1", "--name", name, ...Object.entries(server.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]), "-p", `127.0.0.1::${server.port}`, server.image);
  const stop = async () => void (await docker("rm", "-f", "-v", name).catch(() => {}));
  try {
    const port = await hostPort(name, server.port);
    const config: DbConfig = { name: server.name, kind: server.kind, host: "127.0.0.1", port, user: server.user, database: "app", ssl: "off", readOnly: false };
    const open = (change: Partial<DbConfig> = {}) => openDb({ ...config, ...change }, PASSWORD);
    // 처음 뜰 때 초기화용 서버가 잠깐 떴다 꺼진다. 잇달아 붙을 수 있어야 다 뜬 것이다.
    let why = "";
    for (let ok = 0, left = 180; ok < 3; left--) {
      if (left === 0) throw new Error(`${server.name}이(가) 뜨지 않습니다: ${why}`);
      await Bun.sleep(500);
      ok = await open().then((s) => (s.close(), ok + 1), (e: Error) => ((why = e.message), 0));
    }
    return { config, open, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}
