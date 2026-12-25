// 서버 메시지가 소켓으로 들어와 알림·배지·채팅 열기까지 이어지는지 본다.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { desktopStatus } from "./notify";
import { chatKey, initialState } from "./store";

// 소켓은 스토어 모듈에 하나뿐이라, 다른 테스트 파일의 연결과 섞이지 않게 이 파일만의 스토어를 읽는다.
const own = "./store?goal-notice";
const { useStore } = (await import(own)) as typeof import("./store");

const globals = globalThis as unknown as Record<string, unknown>;
const NAMES = ["WebSocket", "location", "document", "window", "Notification"];
const before = NAMES.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let receive = (_m: ServerMsg) => {};
class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  set onmessage(f: (e: { data: string }) => void) {
    receive = (m) => f({ data: JSON.stringify(m) });
  }
  send() {}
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
  focused = false;
  shown = 0;
  receive({ type: "workspace.ready", dir: "/p/app", workspaceId: "/p/app" } as ServerMsg);
  receive({ type: "workspace.ready", dir: "/p/web", workspaceId: "/p/web" } as ServerMsg);
  useStore.getState().selectWorkspace("/p/app");
  text("main");
  text("c1");
});

const text = (chatId: string) => receive({ type: "chat.event", workspaceId: "/p/app", chatId, event: { type: "text", text: "작업" } } as ServerMsg);
const done = (chatId: string) => receive({ type: "chat.event", workspaceId: "/p/app", chatId, event: { type: "done" } } as ServerMsg);
const goal = (chatId: string, status: string, o: object = {}) =>
  receive({ type: "goal.update", goal: { id: `g-${chatId}`, workspaceId: "/p/app", chatId, text: "테스트 고치기", status, costUsd: 0, log: [], createdAt: 1, updatedAt: 1, ...o } } as unknown as ServerMsg);
const titles = () => notes.map((n) => n.title);
const badge = () => desktopStatus(useStore.getState()).badge;

test("목표 상태가 바뀔 때 한 번씩만 알리고 이유·목표·채팅 이름을 적는다", () => {
  goal("c1", "running");
  goal("c1", "waiting-user", { question: "어느 쪽으로 할까요?" });
  goal("c1", "waiting-user", { question: "어느 쪽으로 할까요?" });
  goal("c1", "deciding");
  goal("c1", "paused", { pauseReason: "비용 상한" });
  goal("c1", "paused", { pauseReason: "비용 상한" });
  goal("c1", "deciding");
  goal("c1", "failed", { pauseReason: "작업 턴이 3번 연속 실패" });
  goal("c1", "done");
  goal("c1", "done");
  expect(titles()).toEqual(["목표 확인 필요", "목표 일시정지", "목표 실패", "목표 완료"]);
  expect(notes[0]!.options.body).toBe("어느 쪽으로 할까요?\n테스트 고치기\napp · 채팅 2");
  expect(notes[1]!.options.body).toStartWith("비용 상한\n");
});

test("사용자가 직접 멈추면 알리지도 배지에 세지도 않는다", () => {
  for (const pauseReason of ["일시정지", "사용자 개입", "사용자 중단", "분업 일시정지"]) {
    goal("c1", "running");
    goal("c1", "paused", { pauseReason });
  }
  expect(titles()).toEqual([]);
  expect(badge()).toBe(0);
});

test("포커스된 창에서 그 채팅을 보고 있으면 알리지 않고, 다른 채팅이면 알린다", () => {
  focused = true;
  useStore.getState().selectChat("c1");
  goal("c1", "running");
  goal("c1", "waiting-user", { question: "?" });
  expect(titles()).toEqual([]);
  goal("main", "running");
  goal("main", "waiting-user", { question: "?" });
  expect(titles()).toEqual(["목표 확인 필요"]);
});

test("권한 대기는 승인 필요 알림만 띄우고 배지에 한 번만 센다", () => {
  goal("c1", "running");
  goal("c1", "waiting-user");
  receive({ type: "permission.request", workspaceId: "/p/app", chatId: "c1", id: "1", tool: "Bash" } as ServerMsg);
  expect(titles()).toEqual(["승인 필요: Bash"]);
  expect(badge()).toBe(1);
});

test("도는 목표의 중간 턴은 알림도 배지도 없고, 목표가 끝나면 한 번 센다", () => {
  goal("main", "running");
  done("main");
  goal("main", "deciding");
  useStore.getState().selectChat("c1");
  goal("main", "running");
  text("main");
  done("main");
  receive({ type: "chat.event", workspaceId: "/p/app", chatId: "main", event: { type: "error", kind: "failed", message: "잠깐 실패" } } as ServerMsg);
  expect(titles()).toEqual([]);
  expect(badge()).toBe(0);
  goal("main", "done");
  expect(titles()).toEqual(["목표 완료"]);
  expect(badge()).toBe(1);
  useStore.getState().selectChat("main");
  expect(badge()).toBe(0);
  goal("main", "done");
  expect(badge()).toBe(0);
});

test("목표가 없는 채팅과 목표가 끝난 뒤의 턴은 전처럼 알린다", () => {
  done("c1");
  goal("main", "running");
  goal("main", "done");
  done("main");
  expect(titles()).toEqual(["응답 완료", "목표 완료", "응답 완료"]);
});

test("답 대기·멈춘 목표는 채팅당 한 번 세고, 재개·중지하면 빠진다", () => {
  done("c1"); // 안 읽음
  goal("c1", "waiting-user", { question: "?" });
  goal("main", "paused", { pauseReason: "사용량 한도" });
  expect(badge()).toBe(2);
  goal("main", "deciding");
  expect(badge()).toBe(1);
  goal("main", "paused", { pauseReason: "사용량 한도" });
  goal("main", "stopped", { pauseReason: "사용량 한도" });
  expect(badge()).toBe(1);
});

test("알림을 누르면 창을 띄우고 다른 워크스페이스에서도 그 채팅으로 간다", () => {
  goal("c1", "running");
  goal("c1", "waiting-user", { question: "?" });
  useStore.getState().selectWorkspace("/p/web");
  const { revealed } = useStore.getState();
  notes[0]!.onclick!();
  const s = useStore.getState();
  expect(shown).toBe(1);
  expect(s.activeWorkspace).toBe("/p/app");
  expect(s.workspaces.find((w) => w.id === "/p/app")!.activeChat).toBe("c1");
  expect(s.revealed).toBe(revealed + 1);
  expect(s.chats[chatKey("/p/app", "c1")]).toBeDefined();
});

test("없어진 채팅의 알림을 눌러도 화면을 옮기지 않는다", () => {
  useStore.getState().selectWorkspace("/p/web");
  useStore.getState().revealChat("/p/app", "없음");
  expect(useStore.getState().activeWorkspace).toBe("/p/web");
});
