// 사용량 분석: 자세히로 열기, 기간, 비용 모름, 프로젝트·모델·목표 표, 그래프, 닫으면 멈춤. 임시 HOME에 만든 기록만 읽는다.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const dialog = `document.querySelector('.usage-stats')`;
const text = `(${dialog}?.textContent ?? '')`;
const table = (label: string) => `(document.querySelector('.usage-table[aria-label="${label}"]')?.textContent ?? '')`;
const byText = (label: string) => `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === '${label}')`;
const SENT = `(() => { window.__sent = []; const send = WebSocket.prototype.send; WebSocket.prototype.send = function (d) { window.__sent.push(JSON.parse(d).type); return send.call(this, d); }; })()`;

const record = (daysAgo: number, total: number, start: number, cwd: string, model: string) => {
  const timestamp = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  return [
    { type: "user", timestamp, cwd, message: { content: "기록" } },
    { type: "cost-state", totalCostUSD: total, startTime: start, modelUsage: { [model]: { costUSD: total, inputTokens: 1200, outputTokens: 3400 } } },
  ];
};

export async function usageCheck(run: Run): Promise<void> {
  const page = await openApp(run, { serverEnv: { GAON_SMOKE_BOARD: "1" }, initScript: SENT });
  await page.waitFor(composer(0), "입력창", 20_000);
  // 분석은 창을 열 때 읽으므로 지금 만들어 두면 된다.
  const dir = path.join(run.dir, "home", ".claude", "projects", "-work");
  await mkdir(dir, { recursive: true });
  const put = (name: string, lines: object[]) => writeFile(path.join(dir, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  await put("a", record(1, 3, 1, "/work/shop", "opus-x"));
  await put("fork", [...record(1, 3, 1, "/work/shop", "opus-x"), ...record(0, 4, 1, "/work/shop", "opus-x")]);
  await put("b", record(2, 1, 2, "/work/blog", "haiku-x"));
  await put("old", record(40, 10, 3, "/work/shop", "opus-x"));
  await put("unknown", [{ type: "assistant", timestamp: new Date().toISOString(), cwd: "/work/blog", message: { id: "m1", model: "haiku-x", usage: { input_tokens: 5, output_tokens: 5 } } }]);

  expect(await page.eval<boolean>(`!window.__sent.includes('usage.stats')`), "창을 열기 전에는 읽지 않음");
  // 요금제 사용률도 이 채팅의 비용도 없지만 지난 기록은 볼 수 있어야 한다.
  expect(await page.eval<boolean>(`document.querySelector('[data-slot="usage-chip"]')?.textContent === '사용량'`), "사용률과 비용이 없어도 칩이 있음");
  await page.click(`document.querySelector('[data-slot="usage-chip"]')`, "사용량 칩");
  await page.click(byText("자세히"), "자세히");
  await page.waitFor(`${text}.includes('$5.00')`, "30일 합계");
  expect(await page.eval<boolean>(`${text}.includes('비용 모름 1개') && ${text}.includes('실제 청구액이 아니라 Claude Code')`), "갈래는 한 번만, 비용 모름 수와 계산값 안내");
  expect(await page.eval<boolean>(`${table("프로젝트")}.includes('shop$4.00') && ${table("프로젝트")}.includes('blog$1.00') && ${table("모델")}.includes('opus-x$4.00')`), "프로젝트·모델별");
  expect(await page.eval<boolean>(`${table("비용이 큰 목표")}.includes('board-alpha')`), "비용이 큰 목표");
  expect(await page.eval<boolean>(`(() => { const c = ${dialog}.querySelector('.usage-chart canvas'); return !!c && c.getBoundingClientRect().width > 200; })()`), "날짜별 그래프");
  const over = await page.eval<{ x: number; y: number }>(`(() => { const r = ${dialog}.querySelector('.u-over').getBoundingClientRect(); return { x: r.right - 3, y: r.top + r.height / 2 }; })()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: over.x, y: over.y });
  await page.waitFor(`${dialog}.querySelector('.usage-chart [role="status"]').textContent.includes('$1.00 · 토큰')`, "막대 위의 값");
  expect(true, "가리키면 그날의 값");

  await page.click(byText("90일"), "90일");
  await page.waitFor(`${text}.includes('$15.00')`, "90일 합계");
  await page.click(byText("7일"), "7일");
  await page.waitFor(`${text}.includes('$5.00') && ${dialog}.querySelector('.usage-chart')`, "7일 합계");
  expect(true, "기간 고르기");

  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await page.waitFor(`!${dialog} && window.__sent.at(-1) === 'usage.stats.stop'`, "닫으면 멈춤");
  expect(true, "창을 닫으면 읽기를 멈춤");
}
