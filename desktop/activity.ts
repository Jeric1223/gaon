/** 앱이 하고 있는 일. 창은 채팅과 편집을, 서버는 목표를 센다. */
export interface Activity {
  drafts: number;
  responding: number;
  goals: number;
}

const n = (v: unknown) => Number(v) || 0;

/** 잠자기 방지와 닫기 확인이 보는 상태. 목표는 창이 보낸 수를 쓰지 않는다: 창은 연 폴더의 것만 알고, 서버의 수에 이미 들어 있다. */
export function createActivity(blocker: { start(): number; stop(id: number): void }) {
  let now: Activity = { drafts: 0, responding: 0, goals: 0 };
  let held: number | null = null;
  const set = (next: Partial<Activity>) => {
    now = { ...now, ...next };
    const awake = now.responding > 0 || now.goals > 0;
    if (awake && held === null) held = blocker.start();
    else if (!awake && held !== null) {
      blocker.stop(held);
      held = null;
    }
  };
  return {
    fromWindow: (s: { responding?: unknown; drafts?: unknown } | undefined) => set({ responding: n(s?.responding), drafts: n(s?.drafts) }),
    fromServer: (goals: number) => set({ goals }),
    state: (): Activity => now,
  };
}
