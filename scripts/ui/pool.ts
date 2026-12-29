// 점검 여러 개를 몇 개씩 동시에 돌린다.

/** alone에 든 이름은 서로 겹치지 않게 한 번에 하나만 돌린다. 나머지는 그 옆에서 같이 돈다. */
export async function runPool(names: string[], workers: number, alone: Set<string>, run: (name: string) => Promise<void>): Promise<void> {
  const queue = [...names];
  let aloneBusy = false;
  const work = async () => {
    for (;;) {
      const i = queue.findIndex((n) => !(aloneBusy && alone.has(n)));
      // 남은 것이 모두 alone이면 지금 alone을 돌리는 자리가 이어서 맡는다.
      if (i < 0) return;
      const name = queue.splice(i, 1)[0]!;
      const single = alone.has(name);
      if (single) aloneBusy = true;
      try {
        await run(name);
      } finally {
        if (single) aloneBusy = false;
      }
    }
  };
  await Promise.all(Array.from({ length: workers }, work));
}

/**
 * 동시에 돌린 뒤 실패한 것만 하나씩 혼자 다시 돌린다. 부하 때문에 진 것과 정말 깨진 것을 가른다.
 * failed는 두 번 다 실패한 것, flaky는 다시 돌려 통과한 것. stopped가 참이면 다시 돌리지 않는다.
 */
export async function runWithRetry(names: string[], workers: number, alone: Set<string>, run: (name: string, retry: boolean) => Promise<boolean>, stopped = () => false): Promise<{ failed: string[]; flaky: string[] }> {
  const first: string[] = [];
  await runPool(names, workers, alone, async (name) => {
    if (!stopped() && !(await run(name, false))) first.push(name);
  });
  const failed: string[] = [];
  const flaky: string[] = [];
  for (const name of first) {
    if (stopped()) failed.push(name);
    else ((await run(name, true)) ? flaky : failed).push(name);
  }
  return { failed, flaky };
}
