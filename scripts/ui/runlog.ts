// 실행 기록 창: 단계와 시간 막대, 묶기, 고른 단계의 결과, 검색·필터·↑↓, 팩 결과 숨김.
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect, idle, pane, say } from "./common";

const box = `document.querySelector('.runlog')`;
const rows = `[...document.querySelectorAll('.runlog-row')]`;
const row = (word: string) => `${rows}.find((r) => r.textContent.includes(${JSON.stringify(word)}))`;
const detail = `document.querySelector('.runlog-detail')?.textContent ?? ''`;

const FAKE_CLIPBOARD = `Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => void (window.__copied = t) } });`;
const list = `document.querySelector('.runlog-list')`;
const atBottom = `${list}.scrollHeight - ${list}.scrollTop - ${list}.clientHeight <= 2`;
const toolButton = (label: string) => `[...${box}.querySelectorAll('.runlog-tools button')].find((b) => b.textContent === '${label}')`;

export async function runlogCheck(run: Run): Promise<void> {
  const page = await openApp(run, { initScript: FAKE_CLIPBOARD, serverEnv: { GAON_SMOKE_CODEX: "1" } });
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "[[runlog]] 해 줘");
  await page.waitFor(idle(0), "답 끝");
  await page.click(`document.querySelector('[aria-label="실행 기록"]')`, "실행 기록 열기");
  await page.waitFor(row("긴명령낱말"), "단계 목록");
  const head = await page.eval<string>(`${box}.textContent`);
  expect(head.includes("명령 2개") && head.includes("실패 1개") && head.includes("걸린 시간 45.0초"), "요약");
  expect(head.includes("승인 대기가 섞였을 수 있음") === false && head.includes("마쳤습니다"), "방금 연 채팅은 대기를 앎, 잘린 줄은 건너뜀");
  expect(!head.includes("긴결과낱말"), "목록에는 결과를 싣지 않음");
  expect(await page.eval<boolean>(`!${row("r2.ts")} && !!${row("3번 펼치기")}`), "Read 3번은 한 줄");
  await page.click(row("3번 펼치기"), "묶음 펼치기");
  await page.waitFor(row("r2.ts"), "펼친 묶음");
  await page.click(row("긴명령낱말"), "Bash 단계");
  await page.waitFor(`(${detail}).includes('긴결과낱말')`, "고른 단계의 결과");
  expect(true, "고른 단계의 입력과 결과");
  await page.click(row("get_balance"), "팩 도구 단계");
  await page.waitFor(`(${detail}).includes('팩·DB 도구의 결과는 숨깁니다')`, "팩 결과 숨김");
  expect(!(await page.eval<boolean>(`document.body.textContent.includes('잔고비밀낱말')`)), "팩 결과가 화면에 없음");
  await page.click(row("get_balance"), "팩 도구 단계");
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 });
  await page.waitFor(`document.querySelector('.runlog-row.on')?.textContent.includes('false')`, "↑로 앞 단계");
  expect(true, "↑↓ 이동");
  // 가장 긴 도구 칸(Bash 40초)을 누른다.
  await page.click(`[...document.querySelectorAll('.runlog-bar button.tool')].sort((a, b) => b.offsetWidth - a.offsetWidth)[0]`, "도구 막대");
  await page.waitFor(`document.querySelector('.runlog-row.on')?.textContent.includes('긴명령낱말')`, "막대에서 단계로");
  expect(await page.eval<boolean>(`[...document.querySelectorAll('.runlog-bar button')].every((b) => b.getBoundingClientRect().width >= 4)`), "막대의 최소 폭");
  await page.click(`[...${box}.querySelectorAll('.runlog-tools button')].find((b) => b.textContent === '실패')`, "실패 필터");
  await page.waitFor(`${rows}.length === 1 && ${row("false")}`, "실패만");
  await page.click(`[...${box}.querySelectorAll('.runlog-tools button')].find((b) => b.textContent === '전체')`, "전체");
  await page.click(`${box}.querySelector('input[aria-label="실행 기록 검색"]')`, "검색칸");
  await page.type("긴명령");
  await page.waitFor(`${rows}.length === 1 && ${row("긴명령낱말")}`, "검색 결과");
  expect(true, "검색과 필터");

  await page.click(toolButton("선택 해제"), "선택 해제");
  await page.click(toolButton("보이는 것 복사"), "보이는 것 복사");
  await page.waitFor(`window.__copied?.includes('긴명령낱말') && !window.__copied.includes('false') && window.__copied.includes('(40.0초)')`, "거른 것만 복사");
  await page.click(`${box}.querySelector('input[aria-label="실행 기록 검색"]')`, "검색칸");
  await page.eval(`${box}.querySelector('input[aria-label="실행 기록 검색"]').select()`);
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await page.click(row("false"), "실패 단계 고르기");
  await page.click(toolButton("고른 단계 복사"), "고른 단계 복사");
  await page.waitFor(`window.__copied?.includes('false') && !window.__copied.includes('긴명령낱말')`, "고른 단계만 복사");
  expect(true, "복사: 거른 것, 고른 단계");
  const shot = (await page.send("Page.captureScreenshot", {})) as { data: string };
  if (process.env.GAON_UI_SHOT) await Bun.write(process.env.GAON_UI_SHOT, Buffer.from(shot.data, "base64"));

  // 도는 중: 늘어나고, 맨 아래를 볼 때만 따라간다. 창을 닫고 새 턴을 보낸다.
  await page.click(`${box}.querySelector('[data-slot="dialog-close"]')`, "창 닫기");
  await page.waitFor(`!${box}`, "창이 닫힘");
  await page.click(composer(0), "입력창");
  await page.type("[[runlog-live]] 해 줘");
  await page.enter();
  await page.waitFor(`document.querySelector('[aria-label="중단"]')`, "응답 중");
  await page.click(`document.querySelector('[aria-label="실행 기록"]')`, "실행 기록 열기");
  await page.waitFor(`${row("step 59")} && ${list}.scrollHeight > ${list}.clientHeight`, "넘치는 목록");
  await page.waitFor(atBottom, "맨 아래에서 시작");
  const count = () => page.eval<number>(`${rows}.length`);
  let before = await count();
  await page.waitFor(`${rows}.length > ${before} && ${atBottom}`, "늘어나면 따라감", 8000);
  expect(true, "도는 중에 이어 늘어나고 맨 아래를 따라감");
  await page.eval(`void (${list}.scrollTop = 0)`);
  await new Promise((r) => setTimeout(r, 200));
  before = await count();
  await page.waitFor(`${rows}.length > ${before}`, "위에서도 늘어남", 8000);
  expect((await page.eval<number>(`${list}.scrollTop`)) === 0, "위로 올려 두면 끌어내리지 않음");
  await page.eval(`void (${list}.scrollTop = ${list}.scrollHeight)`);
  await new Promise((r) => setTimeout(r, 200));
  before = await count();
  await page.waitFor(`${rows}.length > ${before} && ${atBottom}`, "다시 따라감", 8000);
  expect(true, "맨 아래로 돌아오면 다시 따라감");

  // 승인 카드를 띄운 도구는 대기를 따로 보인다.
  await page.click(`${box}.querySelector('[data-slot="dialog-close"]')`, "창 닫기");
  await page.waitFor(`!${box}`, "창이 닫힘");
  await page.click(`document.querySelector('[aria-label="중단"]')`, "중단");
  await page.waitFor(idle(0), "멈춤", 15_000);
  await page.click(composer(0), "입력창");
  await page.type("[[runlog-wait]] 해 줘");
  await page.enter();
  const allow = `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '이번 한 번 허용')`;
  await page.waitFor(allow, "승인 카드");
  await new Promise((r) => setTimeout(r, 1200));
  await page.click(allow, "허용");
  await page.waitFor(idle(0), "답 끝");
  await page.click(`document.querySelector('[aria-label="실행 기록"]')`, "실행 기록 열기");
  await page.waitFor(`${row("승인낱말")} && !!${box}.querySelector('.runlog-bar button.wait')`, "대기 막대");
  await page.click(row("승인낱말"), "승인한 단계");
  await page.waitFor(`(${detail}).includes('승인·답 대기') && !(${detail}).includes('섞였을 수 있음')`, "대기 시간");
  expect(true, "승인 대기를 도구 시간과 따로 표시");

  // 다시 연 채팅의 지난 기록은 대기를 알 수 없다.
  await page.reload();
  await page.waitFor(`${composer(0)} && document.querySelector('[aria-label="실행 기록"]:not([disabled])')`, "다시 연 채팅", 20_000);
  await page.click(`document.querySelector('[aria-label="실행 기록"]')`, "실행 기록 열기");
  await page.waitFor(`${row("승인낱말")} && ${box}.textContent.includes('승인 대기가 섞였을 수 있음')`, "알 수 없음 표시");
  expect(true, "지난 기록은 승인 대기가 섞였을 수 있다고 적음");
  await page.click(`${box}.querySelector('[data-slot="dialog-close"]')`, "창 닫기");
  await page.waitFor(`!${box}`, "창이 닫힘");

  // 다른 에이전트의 채팅에는 버튼이 없다.
  await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "탭 추가");
  await page.click(`[...document.querySelectorAll('[role="option"]')].find((i) => i.textContent.includes('Codex'))`, "Codex 항목");
  await page.waitFor(`${composer(0)} && !${pane(0)}.querySelector('.msg.user')`, "Codex 입력창");
  await say(page, 0, "안녕");
  await page.waitFor(`${idle(0)} && ${pane(0)}.querySelector('.msg.assistant')`, "Codex 답");
  expect(await page.eval<boolean>(`!${pane(0)}.querySelector('[aria-label="실행 기록"]')`), "Codex 채팅에는 실행 기록이 없음");
}
