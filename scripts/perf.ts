// `bun run perf [--profile]`: 긴 채팅에서 입력 지연과 스트리밍 갱신 시간을 잰다(배포용 빌드, 가짜 하네스, Chrome).
// 입력 지연 = keydown의 시각(event.timeStamp) → 그 뒤 첫 화면이 그려진 직후.
// 갱신 시간 = 웹소켓으로 글 조각을 받은 시각 → 그 뒤 첫 화면이 그려진 직후.
// "그려진 직후"는 requestAnimationFrame 다음의 첫 태스크로 잡는다. 그래서 둘 다 다음 프레임까지의 대기(60Hz면 최대 약 17ms)를 포함한다.
import os from "node:os";
import { openApp } from "./smoke/app";
import type { Page } from "./smoke/chrome";
import { type Run, withRun } from "./smoke/run";

const COUNT = 2000;
const KEYS = 40;
const profile = process.argv.includes("--profile");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const composer = `document.querySelector('.chat textarea:not([disabled])')`;
const streaming = `!!document.querySelector('.chat [aria-label="중단"]')`;

const PROBE = `
  window.__perf = { keys: [], updates: [] };
  const painted = (from, into) => requestAnimationFrame(() => {
    const c = new MessageChannel();
    c.port1.onmessage = () => into.push(performance.now() - from);
    c.port2.postMessage(0);
  });
  addEventListener("keydown", (e) => { if (e.target.tagName === "TEXTAREA" && e.key === "a") painted(e.timeStamp, __perf.keys); }, true);
  const Native = WebSocket;
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      // 앱의 onmessage보다 먼저 등록되므로 화면을 고치기 전 시각이 잡힌다.
      this.addEventListener("message", (e) => { if (e.data.includes('"chat.event"') && e.data.includes('"type":"text"')) painted(performance.now(), __perf.updates); });
    }
  };
`;

function stats(name: string, values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const at = (q: number) => v[Math.max(0, Math.ceil(q * v.length) - 1)]!;
  console.log(`  ${name}: n=${v.length} 중앙값=${at(0.5).toFixed(1)}ms p95=${at(0.95).toFixed(1)}ms 최댓값=${v.at(-1)!.toFixed(1)}ms`);
  return v.at(-1)!;
}

async function pressKeys(page: Page): Promise<number[]> {
  await page.eval("void (__perf.keys.length = 0)");
  for (let i = 0; i < KEYS; i++) {
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, text: "a" });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
    await page.waitFor(`__perf.keys.length === ${i + 1}`, "입력 측정", 30_000);
    // 프레임 안의 같은 시점에만 누르지 않게 간격을 조금씩 바꾼다.
    await sleep(40 + ((i * 7) % 17));
  }
  return page.eval<number[]>("__perf.keys");
}

/** 누르는 동안 CPU가 어디에 쓰였는지: 스크립트·레이아웃·스타일 시간과 자기 시간이 긴 함수. */
async function profiled(page: Page, work: () => Promise<number[]>): Promise<number[]> {
  const metrics = async () => Object.fromEntries((await page.send("Performance.getMetrics")).metrics.map((m: { name: string; value: number }) => [m.name, m.value]));
  await page.send("Performance.enable");
  await page.send("Profiler.enable");
  await page.send("Profiler.setSamplingInterval", { interval: 200 });
  const before = await metrics();
  await page.send("Profiler.start");
  const result = await work();
  const { profile: p } = await page.send("Profiler.stop");
  const after = await metrics();
  for (const k of ["ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "TaskDuration"]) console.log(`  ${k}: 키 하나당 ${(((after[k] - before[k]) * 1000) / KEYS).toFixed(1)}ms`);
  const self = new Map<number, number>();
  p.samples.forEach((id: number, i: number) => self.set(id, (self.get(id) ?? 0) + p.timeDeltas[i]));
  const byName = new Map<string, number>();
  for (const n of p.nodes) {
    const f = n.callFrame;
    if (f.functionName === "(idle)") continue;
    const key = `${f.functionName || "(익명)"}${f.url ? ` ${f.url.split("/").pop()}:${f.lineNumber + 1}` : ""}`;
    byName.set(key, (byName.get(key) ?? 0) + (self.get(n.id) ?? 0));
  }
  const total = [...byName.values()].reduce((a, b) => a + b, 0);
  for (const [name, us] of [...byName].sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(`    ${((us / total) * 100).toFixed(1).padStart(5)}%  ${name}`);
  return result;
}

async function scenario(run: Run, count: number) {
  console.log(`\n== 메시지 ${count}개`);
  const page = await openApp(run, { serverEnv: { GAON_SMOKE_SEED: String(count) }, initScript: PROBE, ...(profile ? { viteConfig: "scripts/perf/vite.readable.ts" } : {}) });
  await page.waitFor(composer, "입력창", 20_000);
  if (count) {
    // 저장된 탭이 지난 세션 "perf"를 가리키게 하고 다시 열어, 앱이 실제로 쓰는 복원 경로로 채운다.
    await page.waitFor(`localStorage.getItem("gaon.layout")?.includes('"main"')`, "저장된 탭");
    await page.eval(`(() => { const l = JSON.parse(localStorage.getItem("gaon.layout")); for (const c of Object.values(l.chats)) c.list[0].sessionId = "perf"; localStorage.setItem("gaon.layout", JSON.stringify(l)); })()`);
    const t = Date.now();
    await page.reload();
    await page.waitFor(`document.querySelectorAll('.messages .msg').length === ${count} && ${composer}`, `메시지 ${count}개`, 60_000);
    console.log(`  새로고침부터 모두 그리기까지 약 ${Date.now() - t}ms`);
  }
  const dom = await page.eval<Record<string, number>>(`({ msg: document.querySelectorAll('.messages .msg').length, user: document.querySelectorAll('.msg.user').length, table: document.querySelectorAll('.msg .md-table').length, code: document.querySelectorAll('.msg .md-codeblock').length, nodes: document.querySelectorAll('*').length, height: document.querySelector('.messages').scrollHeight })`);
  console.log(`  화면에 있는 것: 메시지 ${dom.msg}개(사용자 ${dom.user}), 표 ${dom.table}, 코드 블록 ${dom.code}, DOM 요소 ${dom.nodes}, 목록 높이 ${dom.height}px`);

  await page.click(composer, "입력창");
  await sleep(1000);
  const idle = await (profile ? profiled(page, () => pressKeys(page)) : pressKeys(page));
  const maxIdle = stats("입력 지연(쉬는 중)", idle);

  await page.type("[[perf]]");
  await page.enter();
  await page.waitFor(`__perf.updates.length >= 3`, "스트리밍 시작", 30_000);
  await page.eval("void (__perf.updates.length = 0)");
  const busy = await pressKeys(page);
  if (!(await page.eval<boolean>(streaming))) throw new Error("입력을 재는 동안 스트리밍이 끝났습니다");
  const maxBusy = stats("입력 지연(스트리밍 중)", busy);
  await page.waitFor(`!(${streaming})`, "스트리밍 끝", 120_000);
  stats("스트리밍 갱신 한 번", await page.eval<number[]>("__perf.updates"));
  return Math.max(maxIdle, maxBusy);
}

const version = Bun.spawnSync([process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "--version"]).stdout.toString().trim();
console.log(`환경: ${os.cpus()[0]!.model} ${os.cpus().length}코어, macOS ${os.release()}(darwin), ${version} 헤드리스 1280x800`);
console.log(`빌드: 배포용(vite build${profile ? ", 프로파일용으로 최소화만 끔" : ""}), 시작 때 부하 ${os.loadavg().map((n) => n.toFixed(1)).join(" ")}`);
try {
  for (const count of profile ? [COUNT] : [0, COUNT]) await withRun({ timeoutMs: 280_000 }, (run) => scenario(run, count));
} catch (e) {
  console.error(`측정 실패: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
}
process.exit();
