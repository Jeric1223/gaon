// 브라우저로 연 개발 화면의 브라우저 칸(iframe)에서 폭을 바꾼다. 다시 읽지 않고, 그 폭으로 보이고, 넘치면 스크롤된다.
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const PAGE = `<!doctype html><body><script>
const id = Math.random();
const tell = () => parent.postMessage({ id, width: innerWidth, media: [matchMedia("(max-width: 500px)").matches, matchMedia("(min-width: 768px)").matches, matchMedia("(min-width: 1280px)").matches].join() }, "*");
setInterval(tell, 50);
</script>`;

export async function webpaneCheck(run: Run): Promise<void> {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(PAGE, { headers: { "content-type": "text/html" } }) });
  run.defer(() => server.stop(true));
  const url = `http://127.0.0.1:${server.port}/`;
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.eval(`(() => {
    const saved = JSON.parse(localStorage.getItem('gaon.panes'));
    const layout = Object.values(saved.state.layouts)[0];
    const pane = layout.panes[layout.focused];
    pane.tabs.push({ kind: 'web', url: ${JSON.stringify(url)} });
    pane.active = pane.tabs.length - 1;
    localStorage.setItem('gaon.panes', JSON.stringify(saved));
    location.reload();
  })()`);
  const tab = `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.includes('127.0.0.1:${server.port}'))`;
  await page.waitFor(`!!${tab} && !!document.querySelector('textarea:not([disabled])')`, "브라우저 탭", 20_000);
  await Bun.sleep(300);
  await page.eval(`(${tab}).click()`);
  await page.eval(`void window.addEventListener('message', (e) => e.data?.width && (window.__seen = e.data))`);
  await page.waitFor(`!!window.__seen && !!document.querySelector('.web-pane iframe')`, "개발 화면", 20_000);
  const first = await page.eval<number>(`window.__seen.id`);
  for (const [name, expected] of [["휴대폰 폭 390px", "390:true,false,false"], ["태블릿 폭 768px", "768:false,true,false"], ["데스크톱 폭 1280px", "1280:false,true,true"]] as const) {
    await page.eval(`document.querySelector('.web-pane-widths [aria-label="${name}"]').click()`);
    await page.waitFor(`window.__seen.width + ':' + window.__seen.media === '${expected}'`, name);
    expect(true, `${name}: 개발 화면의 innerWidth·미디어 쿼리 ${expected}`);
  }
  const scroll = await page.eval<{ all: number; seen: number; overflow: string }>(`(() => { const s = document.querySelector('.web-pane-stage'); return { all: s.scrollWidth, seen: s.clientWidth, overflow: getComputedStyle(s).overflowX }; })()`);
  expect(scroll.seen < 1280 && scroll.all >= 1280 && scroll.overflow === "auto", `칸(${scroll.seen}px)보다 넓으면 가로로 스크롤해 볼 수 있음`);
  await page.eval(`document.querySelector('.web-pane-widths [aria-label="칸에 맞춤"]').click()`);
  await page.waitFor(`window.__seen.width === ${scroll.seen}`, "칸에 맞춤");
  expect((await page.eval<number>(`window.__seen.id`)) === first, "폭을 바꿔도 개발 화면을 다시 읽지 않음");
}
