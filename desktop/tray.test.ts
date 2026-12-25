import { expect, test } from "bun:test";
import type { MenuItemConstructorOptions } from "electron";
import { readFileSync } from "node:fs";
import type { TrayItem } from "../shared/tray";
import { parseTrayItems, trayMenu, trayTitle, trayTooltip } from "./tray";

const item = (kind: TrayItem["kind"], chatId = "c", o: Partial<TrayItem> = {}): TrayItem => ({ kind, workspaceId: "/w", chatId, title: `app · ${chatId}`, ...o });
const on = { reveal() {}, open() {}, quit() {} };
const labels = (m: MenuItemConstructorOptions[]) => m.map((i) => (i.type === "separator" ? "-" : i.label));
const click = (i: MenuItemConstructorOptions | undefined) => (i?.click as (() => void) | undefined)?.();

test("평소에는 글자가 없고, 도는 수와 기다리는 수를 구분해 보여 준다", () => {
  expect(trayTitle([])).toBe("");
  expect(trayTitle([item("unread")])).toBe("");
  expect(trayTitle([item("working"), item("working", "d")])).toBe("2");
  expect(trayTitle([item("waiting")])).toBe("!1");
  expect(trayTitle([item("working"), item("waiting", "d")])).toBe("!1 · 1");
  expect(trayTooltip([item("waiting")])).toEndWith(" · 확인 필요 1");
});

test("확인 필요, 진행 중, 새 답 순서이고 맨 아래에 열기와 종료가 있다", () => {
  const m = trayMenu([item("unread", "u"), item("working", "w", { detail: "목표 3/30" }), item("waiting", "a")], on);
  expect(labels(m)).toEqual(["확인 필요 1", "app · a", "-", "진행 중 1", "app · w — 목표 3/30", "-", "새 답 1", "app · u", "-", "가온 열기", "종료"]);
  expect(labels(trayMenu([], on))).toEqual(["진행 중인 작업 없음", "-", "가온 열기", "종료"]);
});

test("고르면 그 채팅을 열기만 한다. 열기·종료도 맡은 일만 한다", () => {
  const got: string[] = [];
  const m = trayMenu([item("waiting", "a")], { reveal: (i) => got.push(`reveal ${i.workspaceId} ${i.chatId}`), open: () => got.push("open"), quit: () => got.push("quit") });
  for (const l of ["app · a", "가온 열기", "종료"]) click(m.find((i) => i.label === l));
  expect(got).toEqual(["reveal /w a", "open", "quit"]);
  expect(labels(m).join()).not.toMatch(/승인|거절/);
});

test("한 묶음에 10개까지만 보여 주고 나머지는 수로 적는다. &는 지워지지 않게 겹쳐 쓴다", () => {
  const m = trayMenu(Array.from({ length: 12 }, (_, i) => item("working", `c${i}`, { title: "A & B" })), on);
  expect(m.filter((i) => i.label === "A && B")).toHaveLength(10);
  expect(labels(m)).toContain("외 2개");
});

test("렌더러 값은 모양·개수·길이를 확인한다", () => {
  for (const bad of [undefined, null, "x", { length: 1 }]) expect(parseTrayItems(bad)).toBeNull();
  const ok = item("working");
  expect(parseTrayItems([ok, null, 1, { ...ok, kind: "approve" }, { ...ok, chatId: "" }, { ...ok, chatId: "x".repeat(201) }, { ...ok, workspaceId: 3 }, { ...ok, title: {} }])).toEqual([ok]);
  expect(parseTrayItems(Array(500).fill(ok))).toHaveLength(200);
  const [long] = parseTrayItems([{ ...ok, title: `a\nb${"x".repeat(500)}`, detail: 5, extra: 1 }])!;
  expect(long!.title).toStartWith("a b");
  expect(long!.title.length).toBeLessThanOrEqual(61);
  expect(Object.keys(long!).sort()).toEqual(["chatId", "kind", "title", "workspaceId"]);
});

test("아이콘은 투명 배경의 검은색 PNG 두 크기이고 빌드가 앱에 넣는다", () => {
  for (const [f, n] of [["trayTemplate.png", 18], ["trayTemplate@2x.png", 36]] as const) {
    const b = readFileSync(new URL(`./assets/${f}`, import.meta.url));
    expect([b.readUInt32BE(16), b.readUInt32BE(20), b[25]]).toEqual([n, n, 6]); // 색 형식 6 = RGBA
    expect(readFileSync(new URL("../scripts/build-main.ts", import.meta.url), "utf8")).toContain(f);
  }
});
