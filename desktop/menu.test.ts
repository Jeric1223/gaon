import { expect, test } from "bun:test";
import type { MenuItemConstructorOptions } from "electron";
import { readFileSync } from "node:fs";
import { menuTemplate } from "./menu";

const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((i) => [i, ...flat(Array.isArray(i.submenu) ? i.submenu : [])]);
const items = () => flat(menuTemplate(() => {}, () => {}));
const roles = () => items().map((i) => String(i.role ?? "").toLowerCase());

test("⌘R·⇧⌘R로 새로고침되는 항목이 없다", () => {
  // viewMenu는 reload·forceReload를 품고 있다.
  for (const r of ["viewmenu", "reload", "forcereload"]) expect(roles()).not.toContain(r);
  for (const i of items()) expect(String(i.accelerator ?? "")).not.toMatch(/\+R$/i);
});

test("⌘W는 창을 닫지 않는다. 창 닫기는 ⇧⌘W다", () => {
  // fileMenu는 macOS에서 ⌘W 창 닫기를 품고 있다.
  expect(roles()).not.toContain("filemenu");
  expect(items().filter((i) => i.role === "close").map((i) => i.accelerator)).toEqual(["Shift+Command+W"]);
});

test("복사·붙여넣기와 직접 누르는 새로고침은 남는다", () => {
  expect(roles()).toContain("editmenu");
  let reloaded = 0;
  const item = flat(menuTemplate(() => reloaded++, () => {})).find((i) => i.label === "새로고침…");
  (item?.click as (() => void) | undefined)?.();
  expect(reloaded).toBe(1);
});

test("확대·축소는 앱 전체를 키우는 role 없이 직접 넘긴다", () => {
  for (const r of ["zoomin", "zoomout", "resetzoom"]) expect(roles()).not.toContain(r);
  const got: string[] = [];
  const list = flat(menuTemplate(() => {}, (dir) => got.push(dir)));
  for (const label of ["확대", "축소", "실제 크기"]) (list.find((i) => i.label === label)?.click as (() => void) | undefined)?.();
  expect(got).toEqual(["in", "out", "reset"]);
});

test("앱이 이 메뉴를 등록한다", () => {
  expect(readFileSync(new URL("./main.ts", import.meta.url), "utf8")).toContain("Menu.setApplicationMenu(");
});
