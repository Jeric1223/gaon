import { expect, test } from "bun:test";
import { applyZoom, interceptZoomKeys, zoomPointed, zoomShortcut, type ZoomDir } from "./zoom";

const key = (code: string, over: Partial<Parameters<typeof zoomShortcut>[0]> = {}) => ({ type: "keyDown", code, meta: true, control: false, alt: false, ...over });
const contents = (log: string[], name: string) => ({ level: 0, getZoomLevel() { return this.level; }, setZoomLevel(n: number) { this.level = n; log.push(`${name}:${n}`); }, send: (_c: string, dir: ZoomDir) => void log.push(`${name}:send:${dir}`) });

test("⌘=·⌘-·⌘0만 확대·축소다", () => {
  expect([zoomShortcut(key("Equal")), zoomShortcut(key("Minus")), zoomShortcut(key("Digit0"))]).toEqual(["in", "out", "reset"]);
  for (const k of [key("Equal", { meta: false }), key("Equal", { alt: true }), key("Equal", { control: true }), key("Equal", { type: "keyUp" }), key("KeyT")]) expect(zoomShortcut(k)).toBeNull();
});

test("가로챈 키는 화면·메뉴에 다시 가지 않고 한 번만 넘긴다", () => {
  const got: ZoomDir[] = [];
  let prevented = 0;
  interceptZoomKeys({ on: (_e, listener) => (listener({ preventDefault: () => prevented++ }, key("Equal")), listener({ preventDefault: () => prevented++ }, key("KeyT"))) }, (dir) => got.push(dir));
  expect([got, prevented]).toEqual([["in"], 1]);
});

test("앱 화면이면 화면에 맡기고, 다른 webContents면 그것만 확대한다", () => {
  const log: string[] = [];
  const host = contents(log, "host");
  const guest = contents(log, "guest");
  applyZoom("in", host, host);
  applyZoom("in", host, null);
  applyZoom("in", host, guest);
  applyZoom("reset", host, guest);
  expect(log).toEqual(["host:send:in", "host:send:in", "guest:0.5", "guest:0"]);
});

test("마우스를 올린 화면이 먼저고, 낡은 초점은 버리고 앱 화면에 맡긴다", async () => {
  const log: string[] = [];
  const guest = contents(log, "guest");
  const other = contents(log, "other");
  const run = (screen: { hover: number | null; stale: number[] }, focused: typeof guest | null) =>
    zoomPointed("in", { ...contents(log, "host"), executeJavaScript: async () => screen }, (id) => [guest, other][id], () => focused);
  await run({ hover: 1, stale: [0] }, guest);
  await run({ hover: null, stale: [] }, guest);
  await run({ hover: null, stale: [0] }, guest);
  expect(log).toEqual(["other:0.5", "guest:0.5", "host:send:in"]);
});
