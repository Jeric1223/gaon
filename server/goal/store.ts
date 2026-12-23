import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Goal } from "../../shared/protocol";

/** 목표 목록을 파일에 둔다. file이 없으면 메모리에만 둔다(테스트용). */
export class GoalStore {
  private cache?: Promise<Goal[]>;
  private writing: Promise<void> = Promise.resolve();
  constructor(private file?: string) {}

  private load(): Promise<Goal[]> {
    return (this.cache ??= this.read());
  }

  private async read(): Promise<Goal[]> {
    if (!this.file) return [];
    const text = await readFile(this.file, "utf8").catch(() => "[]");
    try {
      const goals = JSON.parse(text) as Goal[];
      // 앱이 꺼지며 끊긴 루프는 저절로 다시 돌지 않는다.
      return goals.map((g) => (g.status === "scheduled" || g.status === "running" || g.status === "deciding" || g.status === "waiting-user" ? { ...g, status: "paused" as const, pauseReason: "앱 재시작" } : g));
    } catch (e) {
      console.error("goals.json을 읽지 못해 goals.json.bad로 옮깁니다:", e);
      await rename(this.file, `${this.file}.bad`);
      return [];
    }
  }

  async all(): Promise<Goal[]> {
    return [...(await this.load())];
  }

  async put(goal: Goal): Promise<void> {
    const goals = await this.load();
    const i = goals.findIndex((g) => g.id === goal.id);
    if (i < 0) goals.push(goal);
    else goals[i] = goal;
    const file = this.file;
    if (!file) return;
    this.writing = this.writing
      .catch(() => {})
      .then(async () => {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(`${file}.tmp`, JSON.stringify(goals, null, 2) + "\n");
        await rename(`${file}.tmp`, file);
      });
    await this.writing;
  }
}
