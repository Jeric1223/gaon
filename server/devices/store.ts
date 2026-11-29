import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export type DeviceScope = "status" | "phone" | "phone-term" | "order";
interface Record_ {
  id: string;
  name: string;
  scope: DeviceScope;
  hash: string;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** 기기 키 저장소. 원문 키는 create 반환값에만 존재하고 파일에는 SHA-256 해시만 남는다. */
export class DeviceStore {
  private records: Record_[] = [];
  private pending: Promise<void> = Promise.resolve();
  private file: string;

  constructor(private dir: string) {
    this.file = path.join(dir, "devices.json");
    try {
      this.records = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (e) {
      // 파일이 없으면 빈 목록. 깨진 파일은 빈 목록으로 두면 전부 폐기된 것과 같아 안전한 쪽이다.
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.error("devices.json을 읽지 못했습니다:", e);
    }
  }

  async create(name: string, scope: DeviceScope): Promise<{ id: string; key: string }> {
    const key = randomBytes(32).toString("base64url");
    const id = randomUUID();
    this.records.push({ id, name, scope, hash: sha256(key) });
    await this.save();
    return { id, key };
  }

  verify(key: string): { id: string; scope: string } | null {
    const hash = sha256(key);
    const r = this.records.find((x) => x.hash === hash);
    return r ? { id: r.id, scope: r.scope } : null;
  }

  revoke(id: string): void {
    this.records = this.records.filter((r) => r.id !== id);
    this.save().catch((e) => console.error("기기 폐기를 파일에 저장하지 못했습니다:", e));
  }

  list(): { id: string; name: string; scope: string }[] {
    return this.records.map(({ id, name, scope }) => ({ id, name, scope }));
  }

  /** 진행 중인 저장이 끝날 때까지 기다린다. */
  flush(): Promise<void> {
    return this.pending;
  }

  private save(): Promise<void> {
    const snapshot = JSON.stringify(this.records);
    const run = async () => {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, snapshot, { mode: 0o600 });
      await rename(tmp, this.file);
    };
    this.pending = this.pending.then(run, run);
    return this.pending;
  }
}
