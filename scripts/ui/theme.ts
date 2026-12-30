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

/** xterm은 받은 색 문자열을 viewport style에 그대로 적는다. 캔버스로 칠해 실제 색으로 견준다. */
const termBg = `(() => {
  const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  g.fillStyle = document.querySelector('.term-view .xterm-viewport').style.backgroundColor;
  g.fillRect(0, 0, 1, 1);
  return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(',');
})()`;

/** 터미널이 떠 있는 채로 테마 속성이 바뀌면 xterm 바탕색이 따라온다. 설정 화면은 터미널을 내리므로 apply()가 하는 두 일을 그대로 한다. */
async function openTerminalFollows(page: Page, css: string): Promise<void> {
  await page.eval(`void (document.documentElement.dataset.theme = 'dark')`);
  await page.eval(`void window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backquote', key: '\`', ctrlKey: true, bubbles: true }))`);
  await page.waitFor(`document.querySelector('.term-view .xterm-viewport')?.style.backgroundColor`, "터미널", 20_000);
  await page.eval(`void (window.__term = document.querySelector('.term-view .xterm-viewport'))`);
  const before = await page.eval<string>(termBg);
  expect(before === (await page.eval<string>(color("--background"))), "터미널 바탕이 지금 --background와 같음");
  await page.eval(`void (document.getElementById('gaon-my-theme').textContent = ${JSON.stringify(css)})`);
  await new Promise((r) => setTimeout(r, 200));
  expect((await page.eval<string>(termBg)) === before, "속성이 바뀌기 전에는 터미널이 그대로");
  await page.eval(`void (document.documentElement.dataset.myTheme = 'check')`);
  const want = await page.eval<string>(color("--background"));
  expect(want !== before, "테마의 다크 바탕은 기본과 다름");
  await page.waitFor(`${termBg} === ${JSON.stringify(want)}`, "터미널 바탕이 바로 따라옴");
  expect(await page.eval<boolean>(`window.__term === document.querySelector('.term-view .xterm-viewport')`), "터미널을 다시 만들지 않고 바탕색이 바로 바뀜");
  await page.eval(`void (document.documentElement.dataset.theme = 'light')`);
}

/** 왼쪽 위, 비서(머리·빈 화면·답), 시작 화면의 아이콘이 모두 저장한 이미지다. */
export async function iconsEverywhere(page: Page, shot: (name: string) => Promise<void> = async () => {}): Promise<void> {
  const image = await page.eval<string>(`JSON.parse(localStorage.getItem('gaon.mytheme')).themes.at(-1).image`);
  const all = (selector: string) => `[...document.querySelectorAll(${JSON.stringify(selector)})].length > 0 && [...document.querySelectorAll(${JSON.stringify(selector)})].every((e) => e.tagName === 'IMG' && e.src === ${JSON.stringify(image)})`;
  const icon = (inside: string) => all(`${inside} > img, ${inside} > svg[viewBox="100 100 824 824"]`);
  await page.waitFor(icon(".mark"), "왼쪽 위 아이콘");
  await page.click(`document.querySelector('.chief-link')`, "비서");
  await page.waitFor(`${icon(".chief-head")} && ${icon(".chief-empty")}`, "비서 머리와 빈 화면 아이콘");
  await shot("chief-empty");
  await page.click(`document.querySelector('[aria-label="비서에게 보낼 글"]')`, "비서 입력창");
  await page.type("지금 뭐 돌고 있어?");
  await page.waitFor(`[...document.querySelectorAll('.chief-input button:not([disabled])')].find((b) => b.textContent === '보내기')`, "보낼 수 있음");
  await page.enter();
  await page.waitFor(icon(".chief-answer"), "비서 답의 아이콘");
  await shot("chief-answer");
  expect(true, "비서의 머리·빈 화면·답 아이콘이 고른 이미지");
  await page.click(`document.querySelector('aside.side [data-slot="chat-row"]')`, "채팅");
  await page.click(`document.querySelector('[data-slot="ws-close"]')`, "워크스페이스 닫기");
  await page.waitFor(`document.querySelector('.start img.start-mark')?.src === ${JSON.stringify(image)}`, "시작 화면 아이콘");
  await page.waitFor(icon(".mark"), "시작 화면의 왼쪽 위 아이콘");
  await shot("start");
  expect(true, "시작 화면 아이콘이 고른 이미지");
}

/** 채팅 배경 아이콘: 처음에는 없고, 켜면 고른 이미지가 고른 자리에 글 뒤로 깔린다. */
async function chatIconCheck(page: Page, shot: (name: string) => Promise<void> = async () => {}): Promise<void> {
  const toggle = `document.querySelector('[aria-label="배경에 아이콘 보이기"]')`;
  const box = (selector: string) => page.eval<{ left: number; top: number; right: number; bottom: number }>(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
  expect(await page.eval<boolean>(`!document.querySelector('.chat-icon')`), "배경 아이콘은 처음에 꺼져 있음");
  const before = await box(".messages");
  await openAppearance(page);
  await page.click(toggle, "배경 아이콘 켜기");
  await closeSettings(page);
  await page.waitFor(`document.querySelector('.chat-icon.bottom-right img')?.src === JSON.parse(localStorage.getItem('gaon.mytheme')).themes.at(-1).image`, "오른쪽 아래 아이콘");
  let icon = await box(".chat-icon img");
  const chat = await box(".chat");
  expect(icon.right <= chat.right && icon.left > (chat.left + chat.right) / 2 && icon.bottom <= (await box(".composer")).top, "오른쪽 아래, 입력창 위에 고른 이미지");
  expect(JSON.stringify(await box(".messages")) === JSON.stringify(before), "대화 배치를 밀지 않음");
  expect(await page.eval<boolean>(`(() => { const r = document.querySelector('.chat-icon img').getBoundingClientRect(); return !document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2).closest('.chat-icon'); })()`), "누르기를 가로채지 않음");
  await shot("chat-icon-bottom-right");
  await openAppearance(page);
  await page.click(`[...document.querySelectorAll('[data-slot="chat-icon-place"]')].find((b) => b.textContent === '왼쪽 위')`, "왼쪽 위");
  await shot("chat-icon-settings");
  await page.reload();
  await page.waitFor(`document.querySelector('.chat-icon.top-left img')`, "새로고침 뒤 왼쪽 위 아이콘", 20_000);
  icon = await box(".chat-icon img");
  expect(icon.left >= chat.left && icon.right < (chat.left + chat.right) / 2 && icon.top >= chat.top && icon.bottom < (chat.top + chat.bottom) / 2, "새로고침 뒤에도 왼쪽 위");
  await shot("chat-icon-top-left");
  await openAppearance(page);
  const preview = `document.querySelector('[data-slot="chat-icon-preview"] img')?.getBoundingClientRect().width`;
  await page.waitFor(preview, "미리보기");
  const small = await page.eval<number>(preview);
  // React는 값 설정자를 거쳐야 input 이벤트를 알아챈다.
  await page.eval(`(() => { const r = document.querySelector('[data-slot="chat-icon-size"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '420'); r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.waitFor(`${preview} > ${small}`, "미리보기가 커짐");
  await page.eval(`(() => { const r = document.querySelector('[data-slot="chat-icon-opacity"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '30'); r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.waitFor(`getComputedStyle(document.querySelector('[data-slot="chat-icon-preview"] img').parentElement).opacity === '0.3'`, "미리보기가 진해짐");
  await page.eval(`void document.querySelector('[data-slot="chat-icon-preview"]').scrollIntoView({ block: 'center' })`);
  await shot("chat-icon-preview");
  await closeSettings(page);
  await page.waitFor(`document.querySelector('.chat-icon img')?.getBoundingClientRect().width === 420`, "420px");
  expect(true, "크기 바를 움직이면 미리보기와 채팅의 아이콘이 커짐");
  expect((await page.eval<string>(`getComputedStyle(document.querySelector('.chat-icon')).opacity`)) === "0.3", "진하기 바가 채팅에도 적용됨");
  await openAppearance(page);
  await page.click(toggle, "배경 아이콘 끄기");
  await closeSettings(page);
  await page.waitFor(`document.querySelector('.chat') && !document.querySelector('.chat-icon')`, "끄면 사라짐");
  expect(true, "끄면 사라짐");
}

export async function themeCheck(run: Run): Promise<void> {
  const page = await openApp(run, { initScript: FAKE_BRIDGE });
  await page.waitFor(composer(0), "입력창", 20_000);
  const original = await colors(page);
  expect(
    original.gaon === (await page.eval<string>(literal("oklch(0.5 0.15 262)"))) && original.frame === (await page.eval<string>(literal("oklch(0.952 0.011 262)"))),
    "내 테마를 안 쓰면 원래 색 그대로",
  );

  await openAppearance(page);
  const toggle = `document.querySelector('[aria-label="배경 그라데이션"]')`;
  const frameImage = `getComputedStyle(document.querySelector('.shell')).backgroundImage`;
  await page.click(toggle, "배경 그라데이션 켜기");
  await closeSettings(page);
  await page.waitFor(`${frameImage}.startsWith('linear-gradient')`, "틀에 그라데이션");
  await page.reload();
  await page.waitFor(composer(0), "그라데이션 켠 뒤 입력창", 20_000);
  expect(await page.eval<boolean>(`${frameImage}.startsWith('linear-gradient')`), "새로고침 뒤에도 그라데이션");
  const before = await page.eval<string>(frameImage);
  await openAppearance(page);
  await page.eval(`(() => { const r = document.querySelector('[data-slot="gradient-amount"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '100'); r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await closeSettings(page);
  expect((await page.eval<string>(frameImage)) !== before, "진하기 바를 움직이면 틀 색이 바뀜");
  await openAppearance(page);
  await page.click(toggle, "배경 그라데이션 끄기");
  await closeSettings(page);
  await page.waitFor(`${frameImage} === 'none'`, "끄면 단색");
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

  await openAppearance(page);
  await upload(page, ["#8b3fd1"]);
  await page.click(button("적용", draft), "적용");
  await page.waitFor(`document.querySelector('[data-slot="theme-saved"]')`, "저장");
  const css = await page.eval<string>(`localStorage.getItem('gaon.mytheme.css')`);
  await page.click(button("기본으로 되돌리기"), "기본으로");
  await closeSettings(page);
  await openTerminalFollows(page, css);
  await openAppearance(page);
  await page.click(button("사용", `document.querySelector('[data-slot="theme-saved"]')`), "저장한 테마 사용");
  await closeSettings(page);
  await chatIconCheck(page);
  await iconsEverywhere(page);
  expect(page.errors.length === 0, "페이지 예외 없음");
}
