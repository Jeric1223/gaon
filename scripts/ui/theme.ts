// 설정 → 화면의 "내 테마": 이미지를 올려 후보를 고르고, 취소·적용·새로고침·기본으로 되돌리기를 확인한다.
// Dock은 브라우저에 없어 가짜 다리로 무엇을 보냈는지만 본다(실제 메인 쪽은 desktop/dockIcon.test.ts).
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

// 맥의 밝기 설정과 상관없이 라이트에서 확인한다.
const FAKE_BRIDGE = `localStorage.setItem('gaon.theme', 'light'); window.__dock = []; window.gaon = { setStatus() {}, pickFolder: async () => null, setDockIcon: (png) => window.__dock.push(png) };`;
const button = (text: string, within = "document") => `[...${within}.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(text)})`;
const draft = `document.querySelector('[data-slot="theme-draft"]')`;
const alert = `document.querySelector('[role="alert"]')?.textContent`;
/** 토큰을 실제 sRGB 색으로. calc()가 든 토큰도 터미널처럼 캔버스가 읽을 수 있어야 한다. */
const color = (token: string) => `(() => {
  const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#010203';
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(token)}).trim();
  g.fillRect(0, 0, 1, 1);
  return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(',');
})()`;
const literal = (value: string) => `(() => { const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); g.fillStyle = ${JSON.stringify(value)}; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(','); })()`;
const colors = async (page: Page) => ({ gaon: await page.eval<string>(color("--gaon")), frame: await page.eval<string>(color("--frame")), ok: await page.eval<string>(color("--ok")) });

/** 캔버스로 만든 이미지를 파일 칸에 넣는다. stripes의 색을 가로 띠로 그린다(앞의 색일수록 넓다). */
export async function upload(page: Page, stripes: string[], how: "pick" | "drop" = "pick"): Promise<void> {
  await page.eval(`(async () => {
    const c = document.createElement('canvas'); c.width = 400; c.height = 300;
    const g = c.getContext('2d');
    const stripes = ${JSON.stringify(stripes)};
    const total = stripes.length * (stripes.length + 1) / 2;
    let y = 0;
    stripes.forEach((s, i) => { const h = 300 * (stripes.length - i) / total; g.fillStyle = s; g.fillRect(0, y, 400, h); y += h; });
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const data = new DataTransfer();
    data.items.add(new File([blob], '시험 테마.png', { type: 'image/png' }));
    ${how === "drop"
      ? `document.querySelector('[data-slot="theme-drop"]').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));`
      : `const input = document.querySelector('[data-slot="theme-drop"] input'); input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true }));`}
  })()`);
}

const reject = (page: Page, name: string, type: string) => page.eval(`(() => {
  const data = new DataTransfer();
  data.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }));
  const input = document.querySelector('[data-slot="theme-drop"] input');
  input.files = data.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
})()`);

export async function openAppearance(page: Page): Promise<void> {
  await page.click(`document.querySelector('.settings-link')`, "설정");
  await page.click(`[...document.querySelectorAll('[data-slot="settings-nav-item"]')].find((b) => b.textContent === '화면')`, "화면 설정");
  await page.waitFor(`document.querySelector('[data-slot="theme-drop"]')`, "내 테마");
}

export const closeSettings = (page: Page) => page.click(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('앱으로 돌아가기'))`, "돌아가기");

export async function themeCheck(run: Run): Promise<void> {
  const page = await openApp(run, { initScript: FAKE_BRIDGE });
  await page.waitFor(composer(0), "입력창", 20_000);
  const original = await colors(page);
  expect(
    original.gaon === (await page.eval<string>(literal("oklch(0.5 0.15 262)"))) && original.frame === (await page.eval<string>(literal("oklch(0.952 0.011 262)"))),
    "내 테마를 안 쓰면 원래 색 그대로",
  );

  await openAppearance(page);
  await reject(page, "a.svg", "image/svg+xml");
  await page.waitFor(`${alert}?.includes('PNG')`, "SVG 거절 이유");
  await reject(page, "a.png", "image/png");
  await page.waitFor(`${alert}?.includes('읽지 못했습니다')`, "깨진 파일 이유");
  expect(true, "SVG와 깨진 파일은 이유를 보여 줌");

  await upload(page, ["#d92626", "#1a9e48"]);
  await page.waitFor(draft, "올리기");
  expect((await page.eval<number>(`${draft}.querySelectorAll('[aria-label="대표색"] button').length`)) === 2, "대표색 후보 두 개");
  expect((await page.eval<number>(`${draft}.querySelectorAll('[data-slot="theme-preview"]').length`)) === 2, "라이트·다크 미리보기");
  // 전역 button 스타일이 고르지 않은 칸까지 칠하면 글자가 안 보인다.
  expect((await page.eval<string>(`getComputedStyle(${draft}.querySelector('[data-slot="theme-strength"][aria-checked="false"]')).backgroundColor`)) === "rgba(0, 0, 0, 0)", "고르지 않은 물드는 정도는 칠하지 않음");
  const preview = `${draft}.querySelector('[data-slot="theme-preview"]').style.background`;
  const first = await page.eval<string>(preview);
  await page.click(`${draft}.querySelectorAll('[aria-label="대표색"] button')[1]`, "둘째 후보");
  await page.waitFor(`${preview} !== ${JSON.stringify(first)}`, "미리보기가 바뀜");
  expect(JSON.stringify(await colors(page)) === JSON.stringify(original), "적용 전에는 그대로");
  await page.click(button("취소", draft), "취소");
  await page.waitFor(`!${draft}`, "취소");
  expect(JSON.stringify(await colors(page)) === JSON.stringify(original), "취소하면 그대로");

  await upload(page, ["#d92626"], "drop");
  await page.waitFor(draft, "끌어다 놓기");
  await page.waitFor(`document.querySelector('[data-slot="theme-status-warning"]')`, "상태색과 비슷하다는 알림");
  expect(true, "빨강은 오류색과 비슷하다고 알림");
  await page.click(button("적용", draft), "적용");
  await page.waitFor(`!${draft} && document.querySelectorAll('[data-slot="theme-saved"]').length === 1`, "저장 목록");
  const applied = await colors(page);
  expect(applied.gaon !== original.gaon && applied.frame !== original.frame, "적용하면 강조색과 바탕이 바뀜");
  expect(applied.ok === original.ok, "상태색은 그대로");
  await page.waitFor(`window.__dock.at(-1)?.startsWith('data:image/png;base64,')`, "Dock에 PNG 전달");
  expect(true, "Dock으로 PNG를 보냄");
  await closeSettings(page);
  await page.waitFor(`document.querySelector('.mark img')`, "왼쪽 위 아이콘");
  expect(true, "왼쪽 위 아이콘이 고른 이미지");

  await page.reload();
  await page.waitFor(composer(0), "새로고침 뒤 입력창", 20_000);
  expect(JSON.stringify(await colors(page)) === JSON.stringify(applied) && (await page.eval<boolean>(`!!document.querySelector('.mark img')`)), "새로고침 뒤에도 유지");

  await openAppearance(page);
  await page.click(button("기본으로 되돌리기"), "기본으로");
  await page.waitFor(`window.__dock.at(-1) === null`, "Dock 원래대로");
  expect(JSON.stringify(await colors(page)) === JSON.stringify(original), "기본으로 되돌리면 원래 색");
  await page.click(button("사용", `document.querySelector('[data-slot="theme-saved"]')`), "저장한 테마 사용");
  await page.waitFor(`${color("--gaon")} === ${JSON.stringify(applied.gaon)}`, "저장한 테마로 바꾸기");
  await page.click(button("이름 바꾸기"), "이름 바꾸기");
  await page.eval(`document.querySelector('[data-slot="theme-saved"] input').select()`);
  await page.type("새 이름");
  await page.enter();
  await page.waitFor(`document.querySelector('[data-slot="theme-saved"] span')?.textContent === '새 이름'`, "이름 바꾸기");
  await page.click(button("삭제"), "삭제");
  await page.click(button("정말 삭제"), "정말 삭제");
  await page.waitFor(`!document.querySelector('[data-slot="theme-saved"]')`, "지우기");
  expect(JSON.stringify(await colors(page)) === JSON.stringify(original), "켜 둔 테마를 지우면 기본");

  await page.eval(`localStorage.setItem('gaon.mytheme', '{"active":"x","themes":[{'); localStorage.setItem('gaon.mytheme.css', 'body{display:none}')`);
  await page.reload();
  await page.waitFor(composer(0), "깨진 값 뒤 입력창", 20_000);
  expect(JSON.stringify(await colors(page)) === JSON.stringify(original) && (await page.eval<boolean>(`getComputedStyle(document.body).display !== 'none'`)), "깨진 저장값은 기본으로 엶");
  expect(page.errors.length === 0, "페이지 예외 없음");
}
