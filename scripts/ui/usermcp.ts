// 설정 > MCP: 등록한 개인 MCP를 골라 켠다. 임시 HOME의 가짜 설정만 쓴다.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const toggle = `document.querySelector('[role="switch"][aria-label="wiki"]')`;

export async function usermcpCheck(run: Run): Promise<void> {
  const home = path.join(run.dir, "home");
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await writeFile(path.join(home, ".claude.json"), JSON.stringify({ mcpServers: { wiki: { type: "http", url: "https://example.test/CANARY" } } }));
  await page.click(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '설정')`, "설정");
  await page.click(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'MCP')`, "MCP 항목");
  await page.waitFor(`${toggle}?.getAttribute('aria-checked') === 'false'`, "꺼진 서버");
  expect(!(await page.eval<boolean>(`document.body.innerText.includes('CANARY')`)), "등록한 서버가 이름만 꺼진 채로 보임");
  await page.click(toggle, "wiki 켜기");
  await page.waitFor(`${toggle}?.getAttribute('aria-checked') === 'true'`, "켜짐");
  expect((await readFile(path.join(home, ".gaon", "user-mcp.json"), "utf8")) === '{"names":["wiki"]}', "켜면 이름만 저장함");
  expect(page.errors.length === 0, "페이지 예외 없음");
}
