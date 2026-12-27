// 비서 소식이 소켓으로 들어와 알림·배지·비서 화면 열기까지 이어지는지 본다.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import type { ChiefItem, ClientMsg, ServerMsg } from "../../shared/protocol";
import { desktopStatus } from "./notify";
import { initialState } from "./store";

// 소켓은 스토어 모듈에 하나뿐이라, 다른 테스트 파일의 연결과 섞이지 않게 이 파일만의 스토어를 읽는다.
const own = "./store?chief-notice";
const { useStore } = (await import(own)) as typeof import("./store");

const globals = globalThis as unknown as Record<string, unknown>;
const NAMES = ["WebSocket", "location", "document", "window", "Notification"];
const before = NAMES.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let receive = (_m: ServerMsg) => {};
let connected = () => {};
const sent: ClientMsg[] = [];
class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  set onopen(f: () => void) {
    connected = f;
  }
  set onmessage(f: (e: { data: string }) => void) {
    receive = (m) => f({ data: JSON.stringify(m) });
  }
  send(data: string) {
    sent.push(JSON.parse(data) as ClientMsg);
  }
  close() {}
}
let notes: FakeNote[] = [];
class FakeNote {
  static permission = "granted";
  onclick?: () => void;
  constructor(
    public title: string,
    public options: { body: string; tag: string },
  ) {
    notes.push(this);
  }
  close() {}
}
let focused = false;
let shown = 0;

beforeAll(() => {
  const set = (n: string, value: unknown) => Object.defineProperty(globalThis, n, { value, configurable: true, writable: true });
  set("WebSocket", FakeSocket);
  set("location", { hash: "", hostname: "" });
  set("document", { get hidden() { return !focused; }, hasFocus: () => focused });
  set("window", { focus() {}, gaon: { showWindow: () => shown++ } });
  set("Notification", FakeNote);
  useStore.getState().connect();
});
afterAll(() => {
  useStore.setState(initialState());
  for (const [n, d] of before) d ? Object.defineProperty(globalThis, n, d) : delete globals[n];
});
beforeEach(() => {
  useStore.setState(initialState());
  notes = [];
  sent.length = 0;
  focused = false;
  shown = 0;
});

const report = (n: number, kind?: ChiefItem["kind"]): ChiefItem => ({ type: "report", text: `#${n} shop · '결제' — 소식\n"#${n} 답"처럼 보내면 이 목표에 전달합니다.`, report: n, ...(kind ? { kind } : {}) });
const state = (items: ChiefItem[], unread = 0) => receive({ type: "chief.state", items, ...(unread ? { unread } : {}), busy: false, model: "sonnet", drafts: {}, reports: {}, replies: {}, controls: {}, projects: [] });

test("비서 화면을 열지 않아도 연결되면 소식을 받겠다고 한다", () => {
  connected();
  expect(sent).toContainEqual({ type: "chief.open" });
});

test("새 소식은 종류마다 한 번만 알리고, 켤 때 이미 있던 소식은 알리지 않는다", () => {
  state([report(1, "done")], 1);
  expect(notes).toEqual([]);
  const all = [report(1, "done"), report(2, "waiting"), report(3, "done"), report(4, "failed"), report(5, "paused"), report(6)];
  state(all.slice(0, 2), 2);
  state(all.slice(0, 2), 2);
  expect(notes.map((n) => [n.title, n.options.body])).toEqual([["비서: 답을 기다리는 목표", "#2 shop · '결제' — 소식"]]);
  state(all, 6);
  state(all, 6);
  expect(notes.map((n) => n.title)).toEqual(["비서: 답을 기다리는 목표", "비서: 목표 완료", "비서: 목표 실패", "비서: 목표가 멈춤", "비서 소식"]);
  expect(new Set(notes.map((n) => n.options.tag)).size).toBe(5);
});

test("연결이 끊긴 사이 온 소식은 다시 붙었을 때 한 번 알린다", () => {
  state([report(1, "done")]);
  useStore.setState((s) => ({ ...s, connected: false }));
  connected();
  state([report(1, "done"), report(2, "failed")], 1);
  state([report(1, "done"), report(2, "failed")], 1);
  expect(notes.map((n) => n.title)).toEqual(["비서: 목표 실패"]);
});

test("비서를 보고 있으면 알리지 않는다. 창을 떠났거나 다른 화면이 덮었으면 알린다", () => {
  state([]);
  useStore.getState().showChief(true);
  useStore.getState().chiefShow(true);
  focused = true;
  state([report(1, "done")], 1);
  expect(notes).toEqual([]);
  focused = false;
  state([report(1, "done"), report(2, "done")], 2);
  expect(notes).toHaveLength(1);
  // 설정 화면이 비서를 덮었다.
  focused = true;
  useStore.getState().chiefShow(false);
  state([report(1, "done"), report(2, "done"), report(3, "done")], 3);
  expect(notes).toHaveLength(2);
});

test("알림을 누르면 숨긴 창을 띄우고, 설정 화면을 닫고, 비서 화면을 연다", () => {
  state([]);
  state([report(1, "waiting")], 1);
  const { revealed } = useStore.getState();
  notes[0]!.onclick!();
  expect(useStore.getState()).toMatchObject({ chiefOpen: true, revealed: revealed + 1 });
  expect(shown).toBe(1);
});

test("안 읽은 소식 수는 독 배지에 더하고, 읽으면 마지막 번호까지 읽었다고 알린다", () => {
  state([report(1, "done"), report(4, "done")], 2);
  expect(desktopStatus(useStore.getState()).badge).toBe(2);
  useStore.getState().readChief();
  expect(sent.at(-1)).toEqual({ type: "chief.seen", report: 4 });
  state([report(1, "done"), report(4, "done")]);
  expect(desktopStatus(useStore.getState()).badge).toBe(0);
  sent.length = 0;
  useStore.getState().readChief();
  expect(sent).toEqual([]);
});

test("비서가 돌리는 채팅의 턴·권한은 소식과 겹치지 않게 따로 알리지 않는다. 목표가 돌지 않으면 알린다", () => {
  receive({ type: "workspace.ready", dir: "/p/shop", workspaceId: "/p/shop" } as ServerMsg);
  const at = { workspaceId: "/p/shop", chatId: "chief-1" };
  const goal = (status: string) => receive({ type: "goal.update", goal: { id: "g", ...at, text: "t", status, costUsd: 0, log: [], createdAt: 1, updatedAt: 1 } } as unknown as ServerMsg);
  const done = (chatId = at.chatId) => receive({ type: "chat.event", ...at, chatId, event: { type: "done" } } as ServerMsg);
  receive({ type: "chat.ready", ...at, hosted: true });
  goal("running");
  done();
  goal("waiting-user");
  receive({ type: "permission.request", ...at, id: "p", tool: "Bash" });
  expect(notes).toEqual([]);
  done("mine");
  expect(notes.map((n) => n.title)).toEqual(["응답 완료"]);
  goal("done");
  done();
  expect(notes).toHaveLength(2);
});
