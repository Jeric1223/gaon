// 저장한 DB 접속. 접속정보는 ~/.gaon/db-connections.json에, 비밀번호는 SecretStore에만 둔다.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DbConfig, DbConnection } from "../../shared/protocol";
import type { SecretStore } from "../gateway/upstream";

/** 지울 수도 있는 비밀 저장소. */
export interface ErasableSecretStore extends SecretStore {
  delete(name: string): Promise<void>;
}

const MAX_CONNECTIONS = 200;
export const MAX_PASSWORD = 1000;
const BROKEN = "DB 접속 파일이 깨져 있어 읽지 못했습니다. 새로 저장하면 깨진 파일은 .bad로 옮기고 새로 만듭니다";

const line = (v: unknown, what: string, max: number, need = true): string => {
  if (typeof v !== "string") throw new Error(`${what}이(가) 올바르지 않습니다`);
  const s = v.trim();
  if (need && !s) throw new Error(`${what}을(를) 적어 주세요`);
  if (s.length > max || /[\0\r\n]/.test(s)) throw new Error(`${what}이(가) 올바르지 않습니다`);
  return s;
};

/** 값을 확인해 저장할 모양으로. 이상하면 던진다. 모르는 항목(비밀번호 등)은 버린다. */
export function parseConfig(input: unknown): DbConfig {
  const c = (input ?? {}) as Record<string, unknown>;
  if (c.kind !== "mysql" && c.kind !== "postgres") throw new Error("DB 종류가 올바르지 않습니다");
  if (!Number.isInteger(c.port) || (c.port as number) < 1 || (c.port as number) > 65535) throw new Error("포트는 1~65535입니다");
  if (c.ssl !== "off" && c.ssl !== "require" && c.ssl !== "verify") throw new Error("SSL 설정이 올바르지 않습니다");
  if (typeof c.readOnly !== "boolean") throw new Error("읽기 전용 설정이 올바르지 않습니다");
  const caFile = c.caFile === undefined ? "" : line(c.caFile, "CA 파일 경로", 1000, false);
  if (caFile && !path.isAbsolute(caFile)) throw new Error("CA 파일은 /로 시작하는 전체 경로로 적어 주세요");
  const host = line(c.host, "호스트", 255);
  // 드라이버가 /로 시작하는 호스트를 소켓 파일로 읽는다.
  if (/[\s/@]/.test(host)) throw new Error("호스트에는 이름이나 IP만 적어 주세요");
  return {
    name: line(c.name, "이름", 100),
    kind: c.kind,
    host,
    port: c.port as number,
    user: line(c.user, "사용자", 200),
    // PostgreSQL은 접속할 때 데이터베이스를 정해야 한다.
    database: line(c.database, "데이터베이스", 200, c.kind === "postgres"),
    ssl: c.ssl,
    ...(caFile && c.ssl === "verify" ? { caFile } : {}),
    readOnly: c.readOnly,
  };
}

export function parsePassword(v: unknown): string {
  if (typeof v !== "string" || v.length > MAX_PASSWORD) throw new Error("비밀번호가 올바르지 않습니다");
  return v;
}

const secretKey = (id: string) => `db:${id}`;

export class DbConnectionStore {
  private memory: unknown = {};
  private writing: Promise<unknown> = Promise.resolve();
  /** file이 없으면 메모리에만 둔다(테스트용). */
  constructor(private secrets: ErasableSecretStore, private file?: string) {}

  /** 못 읽거나 깨졌으면 null. 이상한 항목 하나 때문에 나머지를 잃지 않게 그것만 뺀다. */
  private async load(): Promise<{ all: Record<string, unknown>; good: Map<string, DbConfig> } | null> {
    let all = this.memory;
    if (this.file) {
      try {
        all = JSON.parse(await readFile(this.file, "utf8"));
      } catch (e) {
        if ((e as { code?: string }).code !== "ENOENT") return null;
        all = {};
      }
    }
    if (!all || typeof all !== "object" || Array.isArray(all)) return null;
    const good = new Map<string, DbConfig>();
    for (const [id, c] of Object.entries(all)) {
      try {
        good.set(id, parseConfig(c));
      } catch {}
    }
    return { all: all as Record<string, unknown>, good };
  }

  /** 화면에 보일 목록. 비밀번호는 저장했는지만 알린다. */
  async list(): Promise<{ list: DbConnection[]; error?: string }> {
    const now = await this.load();
    if (!now) return { list: [], error: BROKEN };
    const list = await Promise.all([...now.good].map(async ([id, c]) => ({ id, ...c, hasPassword: !!(await this.secrets.get(secretKey(id))) })));
    const lost = Object.keys(now.all).length - now.good.size;
    return { list: list.sort((a, b) => a.name.localeCompare(b.name)), ...(lost ? { error: `읽을 수 없는 접속 ${lost}개를 뺐습니다` } : {}) };
  }

  async get(id: string): Promise<{ config: DbConfig; password: string }> {
    const config = (await this.load())?.good.get(id);
    if (!config) throw new Error("저장된 접속이 없습니다");
    return { config, password: await this.password(id) };
  }

  async password(id: string): Promise<string> {
    return (await this.secrets.get(secretKey(id))) ?? "";
  }

  private write(change: (all: Record<string, unknown>) => void): Promise<void> {
    const run = async () => {
      let all = (await this.load())?.all;
      if (!all) {
        await rename(this.file!, `${this.file}.bad`);
        all = {};
      }
      change(all);
      this.memory = all;
      if (!this.file) return;
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
      await rename(`${this.file}.tmp`, this.file);
    };
    // 창 여러 개가 동시에 저장해도 서로의 접속을 지우지 않게 차례로 쓴다.
    const next = this.writing.catch(() => {}).then(run);
    this.writing = next;
    return next;
  }

  /** id가 없으면 새로 만든다. 비밀번호를 비우면 있던 것을 그대로 둔다. */
  async save(input: unknown, password: unknown, id?: string): Promise<string> {
    const config = parseConfig(input);
    const pw = parsePassword(password);
    const key = id ?? randomUUID();
    if (id !== undefined && !(await this.load())?.good.has(id)) throw new Error("저장된 접속이 없습니다");
    // 비밀번호를 먼저 둔다. 여기서 실패하면 접속도 만들지 않는다.
    // 원래 오류는 버린다: 개발 모드의 security 명령은 오류 문구에 비밀번호가 든 명령줄을 싣는다.
    if (pw) await this.secrets.set(secretKey(key), pw).catch(() => {
      throw new Error("비밀번호를 비밀 저장소(키체인)에 저장하지 못했습니다");
    });
    await this.write((all) => {
      if (!(key in all) && Object.keys(all).length >= MAX_CONNECTIONS) throw new Error(`접속은 ${MAX_CONNECTIONS}개까지 저장할 수 있습니다`);
      all[key] = config;
    }).catch(async (e) => {
      if (id === undefined && pw) await this.secrets.delete(secretKey(key)).catch(() => {});
      throw e;
    });
    return key;
  }

  /** 비밀번호부터 지운다. 지우지 못하면 접속도 남겨 다시 시도할 수 있게 한다. */
  async remove(id: string): Promise<void> {
    if (!(await this.load())?.good.has(id)) throw new Error("저장된 접속이 없습니다");
    await this.secrets.delete(secretKey(id));
    await this.write((all) => void delete all[id]);
  }
}
