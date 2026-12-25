// Git 패널의 push와 main 확인. 원격은 임시 폴더의 bare 저장소뿐이다(실제 원격에 쓰지 않는다).
import { execFileSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, idle, say } from "./common";

const panel = `document.querySelector('.git-panel')`;
const pushButton = `[...(${panel}?.querySelectorAll('.git-push button') ?? [])].find((b) => b.textContent === 'Push')`;
const dialog = `document.querySelector('[role="dialog"]')`;
const dialogButton = (label: string) => `[...(${dialog}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(label)})`;
const shown = (role: "status" | "alert", text: string) =>
  `[...(${panel}?.querySelectorAll('.git-push [role="${role}"]') ?? [])].some((e) => e.textContent.includes(${JSON.stringify(text)}) && e.checkVisibility() && e.getBoundingClientRect().height > 0)`;
const sent = `JSON.stringify(globalThis.__sent.filter((m) => m.type === 'git.push'))`;

async function press(page: Page, label: string): Promise<void> {
  await page.waitFor(`${dialog}?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`, "창이 다 열림");
  await page.click(dialogButton(label), label);
}

export async function shipCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "[[ship]] 저장소 준비");
  await page.waitFor(idle(0), "답");
  await page.eval(`void (() => { const send = WebSocket.prototype.send; globalThis.__sent = []; WebSocket.prototype.send = function (d) { globalThis.__sent.push(JSON.parse(d)); return send.call(this, d); }; })()`);

  const home = path.join(run.dir, "home");
  const head = (await readdir(home, { recursive: true })).find((f) => /(^|\/)\.git\/HEAD$/.test(f));
  if (!head) throw new Error("점검 저장소를 찾지 못했습니다");
  const work = path.join(home, path.dirname(path.dirname(head)));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } }).trim();
  const remote = (ref: string) => git(path.join(run.dir, "origin.git"), "for-each-ref", "--format=%(objectname)", `refs/heads/${ref}`);
  const first = remote("main");

  await page.click(`document.querySelector('[aria-label="Git 변경"]')`, "Git 패널");
  await page.waitFor(pushButton, "Push 버튼");
  await page.click(pushButton, "Push");
  await page.waitFor(`${dialog}?.textContent.includes('main에 push할까요?')`, "main 확인 창");
  await press(page, "취소");
  await page.waitFor(`!${dialog}`, "창 닫힘");
  expect((await page.eval<string>(sent)) === "[]" && remote("main") === first, "main은 확인 창을 먼저 띄우고, 취소하면 아무것도 보내지 않음");

  // 확인 창을 띄운 사이 가지가 바뀌면 서버가 거부하고 이유가 보인다.
  await page.click(pushButton, "Push");
  await page.waitFor(`${dialog}?.textContent.includes('main에 push할까요?')`, "main 확인 창");
  git(work, "switch", "-q", "-c", "feat");
  await page.waitFor(`${panel}.querySelector('.git-branch')?.textContent === 'feat'`, "바뀐 가지 표시", 15_000);
  await press(page, "main에 push");
  await page.waitFor(shown("alert", "그사이 가지가 feat(으)로 바뀌었습니다"), "거부 이유");
  expect(remote("main") === first && remote("feat") === "", "확인 뒤 가지가 바뀌면 거부하고 이유를 보여 주며 원격은 그대로");

  await page.click(pushButton, "Push");
  await page.waitFor(shown("status", "origin/feat에 push했습니다. upstream을 만들었습니다."), "push 결과");
  expect(remote("feat") === git(work, "rev-parse", "HEAD") && !(await page.eval<boolean>(`!!${dialog}`)), "작업 가지는 확인 없이 push되고 upstream이 생김");

  git(work, "switch", "-q", "main");
  await page.waitFor(`${panel}.querySelector('.git-branch')?.textContent === 'main' && ${pushButton}`, "main으로", 15_000);
  await page.click(pushButton, "Push");
  await press(page, "main에 push");
  await page.waitFor(shown("status", "origin/main에 push했습니다"), "main push 결과");
  expect(remote("main") === git(work, "rev-parse", "HEAD") && remote("main") !== first, "main은 확인하면 올라감");

  git(work, "switch", "-q", "--detach");
  await page.waitFor(`${panel}.querySelector('.git-push')?.textContent.includes('분리된 HEAD')`, "분리된 HEAD 안내", 15_000);
  expect(!(await page.eval<boolean>(`!!${pushButton}`)), "분리된 HEAD에서는 Push 버튼 없이 이유를 보여 줌");
}
