// 설정 → 폰: QR을 띄우고(이 화면을 찍어 macOS Vision으로 실제로 읽는다), 그 링크로 붙은 폰이 보이고, 해제하면 소켓이 바로 끊긴다. 임시 HOME과 빈 포트만 쓴다.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import WebSocket from "ws";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const nav = `[...document.querySelectorAll('[data-slot="settings-nav-item"]')].find((b) => b.textContent === '폰')`;
const button = (label: string) => `[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)})`;
const qr = `document.querySelector('[aria-label="폰 연결 QR"]')`;
const terminal = `document.querySelector('[aria-label="터미널 허용"]')`;
const text = (s: string) => `document.body.innerText.includes(${JSON.stringify(s)})`;

const READ_QR = `import Vision
import Foundation
let r = VNDetectBarcodesRequest(); r.symbologies = [.qr]
try VNImageRequestHandler(url: URL(fileURLWithPath: CommandLine.arguments[1])).perform([r])
print((r.results ?? []).compactMap(\\.payloadStringValue).joined(separator: "\\n"))
`;

/** 지금 보이는 화면을 찍어 QR에 담긴 글을 읽는다. */
async function scan(run: Run, page: Page): Promise<string> {
  const png = path.join(run.dir, "qr.png");
  const src = path.join(run.dir, "readqr.swift");
  await writeFile(png, Buffer.from((await page.send<{ data: string }>("Page.captureScreenshot", { format: "png" })).data, "base64"));
  await writeFile(src, READ_QR);
  return execFileSync("swift", [src, png], { encoding: "utf8" }).trim();
}

async function redeem(link: string, name: string): Promise<{ status: number; key: string; port: string }> {
  const q = new URL(link).searchParams;
  const res = await fetch(`http://127.0.0.1:${q.get("port")}/pair`, { method: "POST", body: JSON.stringify({ ticket: q.get("ticket"), name }) });
  return { status: res.status, key: res.ok ? ((await res.json()) as { key: string }).key : "", port: q.get("port")! };
}

export async function phoneCheck(run: Run): Promise<void> {
  // 클립보드 대신 화면이 쓰려던 글을 받아 둔다(사용자의 클립보드를 건드리지 않는다). 시계는 만료를 볼 때만 앞당긴다.
  const page = await openApp(run, {
    initScript: `Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => void (window.__copied = t) } });
      { const real = Date.now; window.__skip = 0; Date.now = () => real() + window.__skip; }`,
  });
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.click(`document.querySelector('.settings-link')`, "설정");
  await page.click(nav, "폰");
  await page.waitFor(text("아직 연결된 폰이 없습니다"), "빈 목록");
  expect(await page.eval<boolean>(`!${qr}`), "누르기 전에는 QR이 없음");

  await page.click(button("연결하기"), "연결하기");
  await page.waitFor(`${qr} && /1[45]:\\d\\d 뒤 만료/.test(document.body.innerText)`, "QR과 남은 시간");
  await page.click(button("링크 복사"), "링크 복사");
  await page.waitFor(button("복사됨"), "복사됨");
  const first = await page.eval<string>("window.__copied");
  expect(first.startsWith("gaon://pair?") && (await scan(run, page)) === first, "화면의 QR을 읽으면 복사한 링크와 같음");

  // 터미널 허용을 바꾸면 QR도 새로 만들어진다.
  const drawn = await page.eval<string>(`${qr}.innerHTML`);
  await page.click(terminal, "터미널 허용");
  await page.waitFor(`${qr} && ${qr}.innerHTML !== ${JSON.stringify(drawn)}`, "새 QR");
  await page.click(button("링크 복사"), "링크 복사");
  await page.waitFor(button("복사됨"), "복사됨");
  const link = await page.eval<string>("window.__copied");
  const { key, port } = await redeem(link, "점검용 아이폰");
  await page.waitFor(`${text("점검용 아이폰 연결됨")} && !${qr}`, "연결 성공 표시");
  expect((await redeem(link, "두 번째")).status === 401, "연결되면 QR이 사라지고 성공을 표시하며, 같은 링크는 다시 못 씀");

  const phone = new WebSocket(`ws://127.0.0.1:${port}/phone`, { headers: { authorization: `Bearer ${key}` } });
  run.defer(() => phone.terminate());
  await new Promise((r, j) => (phone.once("open", r), phone.once("error", j)));
  await page.waitFor(text("접속 중 · 터미널 허용"), "접속 상태");

  // 변경 보기는 따로 켠다. 켜고 끈 것이 이미 접속한 폰에 바로 간다.
  const snaps: { changes?: boolean; control?: boolean }[] = [];
  phone.on("message", (d) => {
    const m = JSON.parse(String(d)) as { type: string; changes?: boolean; control?: boolean };
    if (m.type === "phone.snapshot") snaps.push(m);
  });
  const arrived = async (n: number) => {
    for (const end = Date.now() + 3000; snaps.length < n && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
    return snaps.length === n ? snaps[n - 1] : undefined;
  };
  const changes = `document.querySelector('[aria-label="점검용 아이폰 변경 보기 허용"]')`;
  expect(await page.eval<boolean>(`${changes}.checked === false`), "변경 보기는 처음에 꺼져 있음");
  await page.click(changes, "변경 보기 허용");
  await page.waitFor(`${changes}.checked && ${text("변경 보기 허용")} && ${text("터미널 허용 · 변경 보기 허용")}`, "변경 보기 켜짐");
  expect((await arrived(1))?.changes === true, "켜면 접속한 폰에 바로 알림");
  await page.click(changes, "변경 보기 끄기");
  await page.waitFor(`!${changes}.checked`, "변경 보기 꺼짐");
  const last = await arrived(2);
  expect(!!last && !last.changes, "끄면 접속한 폰에 바로 알림");

  // 원격 제어(권한 모드, 목표 시작)도 따로 켠다.
  const control = `document.querySelector('[aria-label="점검용 아이폰 원격 제어 허용"]')`;
  expect(await page.eval<boolean>(`${control}.checked === false`), "원격 제어는 처음에 꺼져 있음");
  await page.click(control, "원격 제어 허용");
  await page.waitFor(`${control}.checked && ${text("터미널 허용 · 원격 제어 허용")}`, "원격 제어 켜짐");
  const on = await arrived(3);
  expect(on?.control === true && !on.changes, "켜면 접속한 폰에 바로 알림");
  await page.click(control, "원격 제어 끄기");
  await page.waitFor(`!${control}.checked`, "원격 제어 꺼짐");
  const off = await arrived(4);
  expect(!!off && !off.control, "끄면 접속한 폰에 바로 알림");

  const closed = new Promise<number>((r) => phone.once("close", () => r(Date.now())));
  await page.click(`document.querySelector('[aria-label="점검용 아이폰 연결 해제"]')`, "연결 해제");
  expect(phone.readyState === WebSocket.OPEN, "확인하기 전에는 끊지 않음");
  await page.click(button("해제"), "해제");
  await closed;
  await page.waitFor(text("아직 연결된 폰이 없습니다"), "목록에서 사라짐");
  // 소켓을 먼저 끊고 파일은 그 뒤에 쓴다. 파일까지 지워지는지 2초 안에서 기다려 본다.
  const saved = async () => JSON.parse(await readFile(path.join(run.dir, "home", ".gaon", "devices.json"), "utf8")).length as number;
  for (const end = Date.now() + 2000; (await saved()) !== 0 && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
  expect((await saved()) === 0, "해제하면 소켓이 끊기고 기기 키가 파일에서도 지워짐");

  await page.click(button("다른 폰 연결"), "다른 폰 연결");
  await page.waitFor(qr, "새 QR");
  await page.eval("void (window.__skip = 16 * 60_000)");
  await page.waitFor(`${text("QR이 만료됐습니다")} && !${qr}`, "만료 표시");
  await page.eval("void (window.__skip = 0)");
  await page.click(button("새로 만들기"), "새로 만들기");
  await page.waitFor(qr, "다시 만든 QR");
  expect(true, "만료되면 QR을 치우고, 새로 만들면 다시 보임");

  await page.click(`[...document.querySelectorAll('[data-slot="settings-nav-item"]')].find((b) => b.textContent === '화면')`, "다른 설정");
  await page.click(nav, "폰");
  await page.waitFor(button("연결하기"), "처음 상태");
  expect(await page.eval<boolean>(`!${qr}`), "폰 설정을 떠나면 QR을 남기지 않음");
}
