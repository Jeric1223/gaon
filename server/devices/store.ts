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
  /** 맥에서 "변경 보기 허용"을 켠 폰. 없으면 꺼짐(이 칸이 생기기 전의 파일도 그대로 읽는다). */
  changes?: boolean;
  /** 맥에서 "원격 제어 허용"(권한 모드 바꾸기, 목표 시작)을 켠 폰. 없으면 꺼짐. */
  control?: boolean;
}

/** 페어링 뒤에 맥에서 폰마다 켜고 끄는 것. */
export type DeviceFlag = "changes" | "control";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const flags = (r: Record_): { changes?: true; control?: true } => ({ ...(r.changes === true && { changes: true as const }), ...(r.control === true && { control: true as const }) });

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

  verify(key: string): { id: string; scope: string; changes?: true; control?: true } | null {
    const hash = sha256(key);
    const r = this.records.find((x) => x.hash === hash);
    return r ? { id: r.id, scope: r.scope, ...flags(r) } : null;
  }

  /** 기기별 허용을 켜거나 끈다. 파일에 쓰는 것은 뒤따르며, 끝났는지는 flush로 본다. */
  setAllow(id: string, flag: DeviceFlag, allow: boolean): void {
    this.records = this.records.map((r) => {
      if (r.id !== id) return r;
      const next = { ...r };
      if (allow) next[flag] = true;
      else delete next[flag];
      return next;
    });
    this.save().catch((e) => console.error("기기 설정을 파일에 저장하지 못했습니다:", e));
  }

  revoke(id: string): void {
    this.records = this.records.filter((r) => r.id !== id);
    this.save().catch((e) => console.error("기기 폐기를 파일에 저장하지 못했습니다:", e));
  }

  list(): { id: string; name: string; scope: string; changes?: true; control?: true }[] {
    return this.records.map((r) => ({ id: r.id, name: r.name, scope: r.scope, ...flags(r) }));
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
