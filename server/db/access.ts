// "이 프로젝트의 AI에게 조회 허용". 프로젝트 폴더와 접속의 짝으로 ~/.gaon/db-access.json에 둔다. 기본은 꺼짐이고, 못 읽으면 모두 꺼짐이다.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DbConfig } from "../../shared/protocol";
import type { DbConnectionStore } from "./store";

/** 접속의 상대가 달라지면 값이 달라진다. 다르면 허용은 없는 것이다. */
export const fingerprint = (c: DbConfig): string => createHash("sha256").update(JSON.stringify([c.kind, c.host, c.port, c.user, c.database])).digest("hex");

/** 프로젝트 폴더 → 접속 id → 허용할 때의 지문. */
type Table = Record<string, Record<string, string>>;

export interface Allowed {
  id: string;
  config: DbConfig;
}

export class DbAccess {
  private memory: Table = {};
  private writing: Promise<unknown> = Promise.resolve();
  /** file이 없으면 메모리에만 둔다(테스트용). */
  constructor(private file?: string) {}

  private async load(): Promise<Table> {
    if (!this.file) return this.memory;
    try {
      const all: unknown = JSON.parse(await readFile(this.file, "utf8"));
      return all && typeof all === "object" && !Array.isArray(all) ? (all as Table) : {};
    } catch {
      return {};
    }
  }

  private write(change: (all: Table) => void): Promise<void> {
    const run = async () => {
      const all = await this.load();
      change(all);
      this.memory = all;
      if (!this.file) return;
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
      await rename(`${this.file}.tmp`, this.file);
    };
    const next = this.writing.catch(() => {}).then(run);
    this.writing = next;
    return next;
  }

  /** 지금 이 프로젝트에 허용된 접속. 저장한 접속이 바뀌었거나 없으면 뺀다. */
  async allowed(project: string, store: DbConnectionStore): Promise<Allowed[]> {
    const mine = Object.entries((await this.load())[project] ?? {});
    const found = await Promise.all(
      mine.map(async ([id, print]) => {
        const config = await store.get(id).then((x) => x.config, () => undefined);
        return config && fingerprint(config) === print ? { id, config } : undefined;
      }),
    );
    return found.filter((x): x is Allowed => !!x).sort((a, b) => a.config.name.localeCompare(b.config.name));
  }

  async set(project: string, id: string, allow: boolean, store: DbConnectionStore): Promise<void> {
    const print = allow ? fingerprint((await store.get(id)).config) : undefined;
    await this.write((all) => {
      const mine = { ...all[project] };
      if (print) mine[id] = print;
      else delete mine[id];
      all[project] = mine;
    });
  }

  /** 접속을 바꾸거나 지웠다. 지금 설정과 다른 허용은 지운다(설정을 되돌려도 다시 켜지지 않게). */
  async prune(id: string, store: DbConnectionStore): Promise<void> {
    const now = await store.get(id).then((x) => fingerprint(x.config), () => undefined);
    if (!Object.values(await this.load()).some((mine) => mine[id] !== undefined && mine[id] !== now)) return;
    await this.write((all) => {
      for (const mine of Object.values(all)) if (mine[id] !== now) delete mine[id];
    });
  }
}
