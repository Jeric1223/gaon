import { expect, test } from "bun:test";
import { CHAT_NOTIFY, forwardChatNotifications } from "./chatNotify";

type Listener = (...args: any[]) => void;

function setup() {
  const shown: [string, string][] = [];
  const preloads: string[] = [];
  const workers = new Map<number, { scope: string; ipc: { on(c: string, l: Listener): void }; heard: Listener[] }>();
  let status: Listener = () => {};
  let created: Listener = () => {};
  const session = {
    registerPreloadScript: (s: { type: string }) => (preloads.push(s.type), s.type),
    serviceWorkers: {
      on: (_: string, l: Listener) => (status = l),
      getWorkerFromVersionID: (id: number) => workers.get(id),
    },
  };
  forwardChatNotifications({
    app: { on: ((_: string, l: Listener) => (created = l)) as any },
    session: session as any,
    preload: "/p.cjs",
    show: (title, body) => shown.push([title, body]),
  });
  const addWorker = (id: number, scope: string) => {
    const heard: Listener[] = [];
    workers.set(id, { scope, heard, ipc: { on: (c, l) => void (c === CHAT_NOTIFY && heard.push(l)) } });
    return heard;
  };
  const start = (versionId: number) => status({ versionId, runningStatus: "starting" });
  const open = (contentsSession: unknown) => {
    const heard: Listener[] = [];
    created({}, { session: contentsSession, ipc: { on: (_: string, l: Listener) => heard.push(l) } });
    return heard;
  };
  return { shown, preloads, session, addWorker, start, open };
}

test("서비스 워커와 화면 둘 다에 preload를 건다", () => {
  expect(setup().preloads).toEqual(["service-worker", "frame"]);
});

test("구글 챗 서비스 워커의 알림을 띄운다. 다시 뜬 알림에도 한 번만 듣는다", () => {
  const t = setup();
  const heard = t.addWorker(1, "https://chat.google.com/");
  t.start(1);
  t.start(1);
  expect(heard).toHaveLength(1);
  heard[0]!({}, "보낸 사람", "내용");
  expect(t.shown).toEqual([["보낸 사람", "내용"]]);
});

test("다른 주소와 글이 아닌 값은 띄우지 않고, 긴 글은 자른다", () => {
  const t = setup();
  const other = t.addWorker(1, "https://example.com/");
  const chat = t.addWorker(2, "https://chat.google.com/");
  t.start(1);
  t.start(2);
  other[0]!({}, "a", "b");
  chat[0]!({}, { x: 1 }, "b");
  chat[0]!({}, "가".repeat(300), "나".repeat(2000));
  expect(t.shown.map(([a, b]) => [a.length, b.length])).toEqual([[200, 1000]]);
});

test("화면이 부른 알림은 업무 앱 세션의 구글 챗 화면만 띄운다", () => {
  const t = setup();
  expect(t.open({})).toHaveLength(0);
  const heard = t.open(t.session);
  heard[0]!({ senderFrame: { url: "https://chat.google.com/room" } }, "a", "b");
  heard[0]!({ senderFrame: { url: "https://example.com/" } }, "c", "d");
  expect(t.shown).toEqual([["a", "b"]]);
});
