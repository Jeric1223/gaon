import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** 기억하는 전송 번호 수. 폰이 끊긴 사이의 메시지를 확인하는 데만 쓰므로 최근 것이면 된다. */
const KEEP = 500;

/**
 * 폰이 보낸 메시지 가운데 채팅에 넣은 것의 번호. 폰이 답을 못 받아 같은 메시지를 다시 보내도 두 번 넣지 않는다.
 * 앱을 다시 켠 뒤에 온 재전송도 알아보게 파일에 남긴다. 메시지 내용은 적지 않는다.
 */
export class SentLog {
  private ids: string[] = [];

  constructor(private file?: string) {
    if (!file) return;
    try {
      const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(saved)) this.ids = saved.filter((x): x is string => typeof x === "string").slice(-KEEP);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.error("폰 전송 기록을 읽지 못했습니다:", e);
    }
  }

  has(id: string): boolean {
    return this.ids.includes(id);
  }

  /** 에이전트에게 넘기기 바로 전에 부른다. 넘긴 뒤에 앱이 죽어도 기록이 남도록 다 쓰고 돌아온다. */
  add(id: string): void {
    if (this.has(id)) return;
    this.ids = [...this.ids, id].slice(-KEEP);
    if (!this.file) return;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.ids), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } catch (e) {
      console.error("폰 전송 기록을 저장하지 못했습니다:", e);
    }
  }
}
