import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { centerSquare, fileProblem, MAX_FILE } from "./image";
import { activeTheme, MAX_THEMES, parseMyThemes, type MyTheme } from "./store";
import { STRENGTHS, themeCss } from "./tokens";

const good: MyTheme = { id: "t1", name: "바다", image: "data:image/png;base64,iVBORw0KGgo=", seed: { h: 200, c: 0.1 }, strength: "normal" };

test("저장한 값을 읽는다", () => {
  const s = parseMyThemes(JSON.stringify({ active: "t1", themes: [good] }));
  expect(activeTheme(s)).toEqual(good);
});

test("깨진 저장값은 가온 기본으로 연다", () => {
  for (const raw of [null, "", "{", "null", "[]", '{"themes":1}']) expect(parseMyThemes(raw)).toEqual({ active: null, themes: [] });
  const bad = [
    { image: "data:image/svg+xml;base64,AAAA" },
    { image: 'data:image/png;base64,AA"onerror=' },
    { seed: { h: 999, c: 0.1 } },
    { seed: { h: "1;}body{", c: 0.1 } },
    { strength: "max" },
    { hue2: 360 },
    { hue2: "1;}body{" },
    { name: "" },
  ];
  for (const patch of bad) expect(parseMyThemes(JSON.stringify({ active: "t1", themes: [{ ...good, ...patch }] }))).toEqual({ active: null, themes: [] });
});

test(`${MAX_THEMES}개를 넘는 테마는 읽지 않는다`, () => {
  const themes = Array.from({ length: 13 }, (_, i) => ({ ...good, id: `t${i}` }));
  expect(parseMyThemes(JSON.stringify({ active: null, themes })).themes).toHaveLength(MAX_THEMES);
});

test("첫 화면 스크립트는 만든 CSS만 입힌다", () => {
  const html = readFileSync(join(import.meta.dir, "..", "..", "index.html"), "utf8");
  const script = /<script id="my-theme-boot">([\s\S]*?)<\/script>/.exec(html)![1]!;
  const run = (css: string | null) => {
    const added: { textContent?: string }[] = [];
    const doc = { createElement: () => ({}), head: { appendChild: (e: object) => added.push(e) } };
    new Function("localStorage", "document", script)({ getItem: () => css }, doc);
    return added[0]?.textContent;
  };
  for (const strength of STRENGTHS) for (const seed of [{ h: 0, c: 0 }, { h: 90, c: 0.19 }, { h: 359, c: 0.04 }]) {
    const css = themeCss(seed, strength);
    expect(run(css)).toBe(css);
    const two = themeCss(seed, strength, 200);
    expect(run(two)).toBe(two);
  }
  const css = themeCss({ h: 1, c: 0.1 }, "normal");
  for (const bad of [null, "", "body{display:none}", `${css}body{display:none}`, css.replace("--hue:1;", "--hue:url(x);")]) expect(run(bad)).toBeUndefined();
});

test("SVG와 5MB를 넘는 파일은 받지 않는다", () => {
  expect(fileProblem({ type: "image/svg+xml", size: 10 })).toContain("PNG");
  expect(fileProblem({ type: "image/png", size: MAX_FILE + 1 })).toContain("5MB");
  for (const type of ["image/png", "image/jpeg", "image/webp"]) expect(fileProblem({ type, size: MAX_FILE })).toBeNull();
});

test("가운데를 정사각형으로 자른다", () => {
  expect(centerSquare(400, 200)).toEqual({ x: 100, y: 0, side: 200 });
  expect(centerSquare(200, 500)).toEqual({ x: 0, y: 150, side: 200 });
});
