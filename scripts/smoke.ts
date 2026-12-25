// `bun run smoke`: 앱을 실제로 띄워 채팅 전송 → 표 → 탭 추가 → 새로고침 복원을 확인한다. 모델은 부르지 않는다.
import { openApp } from "./smoke/app";
import { withRun } from "./smoke/run";

const PROMPT = "점검 메시지입니다";
const TIMEOUT_MS = Number(process.env.GAON_SMOKE_TIMEOUT_MS) || 55_000;

const tabs = `document.querySelectorAll('[role="tab"]')`;
const composer = `document.querySelector('.chat textarea:not([disabled])')`;
const table = `[...document.querySelectorAll('.md-table td')].some((td) => td.textContent === '점검용행')`;
const sent = `[...document.querySelectorAll('.msg.user')].some((m) => m.firstChild?.textContent === ${JSON.stringify(PROMPT)})`;

const started = Date.now();
const step = (name: string) => console.log(`✓ ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);

try {
  await withRun({ timeoutMs: TIMEOUT_MS }, async (run) => {
    const page = await openApp(run);
    await page.waitFor(composer, "첫 채팅의 입력창", 20_000);
    step("서버와 화면이 뜸");

    await page.click(composer, "입력창");
    await page.type(PROMPT);
    await page.enter();
    await page.waitFor(sent, "보낸 글 표시");
    step("채팅 전송");

    await page.waitFor(table, "답의 표 표시");
    step("표가 있는 답");

    await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "탭 추가 버튼");
    await page.click(`[...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === '새 채팅')`, "새 채팅 메뉴");
    await page.waitFor(`${tabs}.length === 2 && ${composer} && !document.querySelector('.msg')`, "빈 새 탭");
    step("탭 추가");

    await page.reload();
    await page.waitFor(`${tabs}.length === 2 && ${composer}`, "새로고침 뒤 탭 두 개", 20_000);
    await page.waitFor(`${tabs}[1].getAttribute('aria-selected') === 'true'`, "새로고침 뒤 보던 탭");
    await page.click(`${tabs}[0]`, "첫 탭");
    await page.waitFor(`${sent} && ${table}`, "새로고침 뒤 첫 탭의 대화");
    step("새로고침 뒤 복원");

    if (page.errors.length) throw new Error(`페이지 예외:\n${page.errors.join("\n")}`);
  });
  console.log(`smoke 통과 (${((Date.now() - started) / 1000).toFixed(1)}s)`);
} catch (e) {
  console.error(`smoke 실패: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
}
// 시간 초과로 버린 작업이 타이머를 붙들고 있어도 바로 끝낸다(정리는 위에서 끝났다).
process.exit();
