import type { Page } from "../smoke/chrome";

/** n번째 칸(왼쪽부터)의 본문. */
export const pane = (n: number) => `document.querySelectorAll('.pane-body')[${n}]`;
export const composer = (n: number) => `${pane(n)}?.querySelector('textarea:not([disabled])')`;
export const idle = (n: number) => `${composer(n)} && !${pane(n)}.querySelector('[aria-label="중단"]')`;

export async function say(page: Page, n: number, text: string): Promise<void> {
  await page.click(composer(n), `${n + 1}번 칸의 입력창`);
  await page.type(text);
  await page.enter();
  await page.waitFor(`[...${pane(n)}.querySelectorAll('.msg.user')].some((m) => m.firstChild?.textContent === ${JSON.stringify(text)})`, `${n + 1}번 칸에서 "${text}" 전송`);
}

export function expect(ok: boolean, what: string): void {
  if (!ok) throw new Error(`확인 실패: ${what}`);
  console.log(`✓ ${what}`);
}
