import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ClientMsg } from "../../shared/protocol";
import { Hub } from "./hub";
import { SentLog } from "./sent";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "phone-sent-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));
const file = () => path.join(tmp, "s", "phone-sent.json");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("들어간 번호를 파일에 남겨 앱을 다시 켜도 안다. 내용은 적지 않고 권한은 0600", async () => {
  const a = new SentLog(file());
  a.add(uuid(1));
  a.add(uuid(1));
  expect(new SentLog(file()).has(uuid(1))).toBe(true);
  expect(new SentLog(file()).has(uuid(2))).toBe(false);
  expect(JSON.parse(await readFile(file(), "utf8"))).toEqual([uuid(1)]);
  expect((await stat(file())).mode & 0o777).toBe(0o600);
});

test("최근 500개만 둔다", () => {
  const a = new SentLog(file());
  for (let i = 0; i < 510; i++) a.add(uuid(i));
  const b = new SentLog(file());
  expect([b.has(uuid(9)), b.has(uuid(10)), b.has(uuid(509))]).toEqual([false, true, true]);
});

test("깨진 파일이나 쓸 수 없는 자리여도 앱을 막지 않고 메모리로 이어 간다", async () => {
  const err = spyOn(console, "error").mockImplementation(() => {});
  await writeFile(path.join(tmp, "bad.json"), "{깨짐");
  expect(new SentLog(path.join(tmp, "bad.json")).has(uuid(1))).toBe(false);
  await writeFile(path.join(tmp, "file"), "");
  const a = new SentLog(path.join(tmp, "file", "x.json"));
  a.add(uuid(1));
  expect(a.has(uuid(1))).toBe(true);
  expect(err).toHaveBeenCalled();
  err.mockRestore();
});

/** 받으면 chat.user를 알리는 맥. mode로 거절이나 지연을 흉내 낸다. */
function mac(log?: SentLog) {
  const hub = new Hub(log);
  const state = { got: [] as string[], refuse: false, silent: false, wait: undefined as Promise<void> | undefined };
  const { id } = hub.register({
    snapshot: () => [],
    handle: async (m: ClientMsg) => {
      if (m.type !== "chat.send") return;
      await state.wait;
      if (state.refuse) throw new Error("이전 응답이 끝나지 않았습니다");
      if (state.silent) return;
      state.got.push(m.text);
      hub.emit(id, { type: "chat.user", workspaceId: "/w", chatId: "main", text: m.text, from: "phone", ...(m.sendId ? { sendId: m.sendId } : {}) });
    },
  });
  const send = (n: number | undefined, text = "가") => hub.route(id, { type: "chat.send", text, workspaceId: "/w", chatId: "main", ...(n === undefined ? {} : { sendId: uuid(n) }) });
  return { hub, state, send };
}

test("같은 번호는 몇 번을 보내도 한 번만 들어가고, 번호가 다르면 같은 글도 따로 들어간다", async () => {
  const { hub, state, send } = mac();
  await send(1);
  await send(1);
  await send(2);
  expect(state.got).toEqual(["가", "가"]);
  expect(hub.sent([uuid(1), uuid(2), uuid(3)])).toEqual([uuid(1), uuid(2)]);
  // 번호가 없는 예전 폰 앱은 그대로 쓴다.
  await send(undefined);
  await send(undefined);
  expect(state.got).toHaveLength(4);
});

test("넘기는 중에 또 와도 한 번만 들어간다", async () => {
  const { state, send } = mac();
  let go = () => {};
  state.wait = new Promise((r) => (go = r));
  const first = send(1);
  await send(1);
  go();
  await first;
  expect(state.got).toEqual(["가"]);
});

test("거절된 번호는 들어간 것이 아니며, 같은 번호로 다시 보낼 수 있다", async () => {
  const { hub, state, send } = mac();
  state.refuse = true;
  await expect(send(1)).rejects.toThrow("끝나지 않았습니다");
  expect(hub.sent([uuid(1)])).toEqual([]);
  state.refuse = false;
  state.silent = true;
  await expect(send(1)).rejects.toThrow("받지 않았습니다");
  state.silent = false;
  await send(1);
  expect(state.got).toEqual(["가"]);
});

test("맥 앱을 다시 켜도 이미 들어간 메시지는 다시 넣지 않는다", async () => {
  await mac(new SentLog(file())).send(1);
  const again = mac(new SentLog(file()));
  await again.send(1);
  expect(again.state.got).toEqual([]);
  await again.send(2);
  expect(again.state.got).toEqual(["가"]);
});
