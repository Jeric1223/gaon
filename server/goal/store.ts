import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { APP_PAUSE } from "../../shared/goalNotice";
import type { Goal, GoalStatus, Squad } from "../../shared/protocol";

/** id가 있는 항목 목록을 JSON 파일에 둔다. file이 없으면 메모리에만 둔다(테스트용). revive는 읽을 때 한 번 고친다. */
class JsonStore<T extends { id: string }> {
  private cache?: Promise<T[]>;
  private writing: Promise<void> = Promise.resolve();
  constructor(
    private file: string | undefined,
    private revive: (x: T) => T,
  ) {}

  private load(): Promise<T[]> {
    return (this.cache ??= this.read());
  }

  private async read(): Promise<T[]> {
    if (!this.file) return [];
    const text = await readFile(this.file, "utf8").catch(() => "[]");
    try {
      return (JSON.parse(text) as T[]).map(this.revive);
    } catch (e) {
      console.error(`${path.basename(this.file)}을 읽지 못해 .bad로 옮깁니다:`, e);
      await rename(this.file, `${this.file}.bad`);
      return [];
    }
  }

  async all(): Promise<T[]> {
    return [...(await this.load())];
  }

  /** 목록이 바뀌었다(파일에 쓰기 전). */
  protected changed(_items: T[]): void {}

  async put(item: T): Promise<void> {
    const items = await this.load();
    const i = items.findIndex((x) => x.id === item.id);
    if (i < 0) items.push(item);
    else items[i] = item;
    this.changed(items);
    const file = this.file;
    if (!file) return;
    this.writing = this.writing
      .catch(() => {})
      .then(async () => {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(`${file}.tmp`, JSON.stringify(items, null, 2) + "\n");
        await rename(`${file}.tmp`, file);
      });
    await this.writing;
  }
}

/** 끝나지 않았고 멈추지도 않은 목표. 맥이 잠들거나 앱이 꺼지면 끊긴다. */
const MOVING = new Set<GoalStatus>(["scheduled", "running", "deciding", "waiting-user"]);

/** 목표 목록. 앱이 꺼지며 끊긴 루프는 저절로 다시 돌지 않는다. */
export class GoalStore extends JsonStore<Goal> {
  private moving = 0;
  private listener?: (moving: number) => void;

  constructor(file?: string) {
    // 자동 재개 타이머는 앱과 함께 사라지므로 예정 시각도 지운다.
    super(file, ({ resumeAt: _, ...g }) => (g.status === "scheduled" || g.status === "running" || g.status === "deciding" || g.status === "waiting-user" ? { ...g, status: "paused", pauseReason: APP_PAUSE.restart } : g));
  }

  /** 도는 목표 수(창·비서·분업의 것 모두)를 지금 한 번, 그 뒤로는 바뀔 때마다 알린다. */
  watchMoving(listener: (moving: number) => void): void {
    this.listener = listener;
    listener(this.moving);
  }

  protected override changed(goals: Goal[]): void {
    const moving = goals.filter((g) => MOVING.has(g.status)).length;
    if (moving === this.moving) return;
    this.moving = moving;
    this.listener?.(moving);
  }
}

/** 분업 목록. 돌던 분업은 일시정지로, 나누던 분업은 실패로 읽는다(플래너 호출은 다시 하지 않는다). */
export class SquadStore extends JsonStore<Squad> {
  constructor(file?: string) {
    super(file, ({ resumeAt: _, ...s }) => {
      if (s.status === "planning") return { ...s, status: "failed", pauseReason: "앱 재시작으로 나누기가 끊김" };
      if (s.status !== "running" && s.status !== "judging") return s;
      return { ...s, status: "paused", pauseReason: "앱 재시작", tasks: s.tasks.map((t) => (t.status === "running" ? { ...t, status: "paused" } : t)) };
    });
  }
}
