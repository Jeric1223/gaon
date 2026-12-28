import { expect, test } from "bun:test";
import { MAX_IMAGE_BYTES, phoneCommand } from "./command";

const at = { workspaceId: "/w", chatId: "main" };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]).toString("base64");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]).toString("base64");
const ok = (m: unknown, terminal = false) => phoneCommand(m, { terminal });
const no = (m: unknown, why: string | RegExp = "올바르지 않습니다", terminal = false) => expect(() => phoneCommand(m, { terminal })).toThrow(why);

test("보내기: 글과 사진을 받고, 모르는 칸은 버린다", () => {
  expect(ok({ type: "chat.send", text: "안녕", ...at, extra: 1, origin: "goal" }) as unknown).toEqual({ type: "chat.send", text: "안녕", ...at });
  const images = [{ data: PNG, mediaType: "image/png", path: "/etc/passwd" }, { data: JPEG, mediaType: "image/jpeg" }];
  expect(ok({ type: "chat.send", text: "", images, ...at }) as unknown).toEqual({ type: "chat.send", text: "", images: [{ data: PNG, mediaType: "image/png" }, { data: JPEG, mediaType: "image/jpeg" }], ...at });
});

test("보내기: 비었거나 너무 길거나 글이 아니면 거부한다", () => {
  no({ type: "chat.send", text: "  ", ...at }, "비어 있습니다");
  no({ type: "chat.send", text: "가".repeat(100_001), ...at }, "너무 깁니다");
  for (const text of [undefined, 3, { a: 1 }]) no({ type: "chat.send", text, ...at });
  no({ type: "chat.send", text: "a", workspaceId: 3 });
  no({ type: "chat.send", text: "a", workspaceId: "/w", chatId: "x".repeat(301) });
});

test("사진: 형식·내용·장수·크기를 확인한다", () => {
  const one = (image: unknown) => ({ type: "chat.send", text: "a", images: [image], ...at });
  no(one({ data: PNG, mediaType: "image/svg+xml" }), "PNG·JPEG·GIF·WebP");
  no(one({ data: PNG, mediaType: "constructor" }), "PNG·JPEG·GIF·WebP");
  no(one(null), "PNG·JPEG·GIF·WebP");
  no(one({ data: PNG, mediaType: "image/jpeg" }));
  no(one({ data: "%%%%", mediaType: "image/png" }));
  no(one({ data: 3, mediaType: "image/png" }));
  no({ type: "chat.send", text: "a", images: "x", ...at });
  no(one({ data: "A".repeat(Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4), mediaType: "image/png" }), "5MB");
  no({ type: "chat.send", text: "a", images: Array(6).fill({ data: PNG, mediaType: "image/png" }), ...at }, "5장");
});

test("채팅 열기: 에이전트·모델만 고르고, 권한 모드·가지·가르기·터미널 넘겨받기는 거부한다", () => {
  expect(ok({ type: "chat.open", harness: "codex", ...at, settings: { model: "m", effort: "high", other: 1 } }) as unknown).toEqual({ type: "chat.open", harness: "codex", ...at, settings: { model: "m", effort: "high" } });
  // 예전 폰 앱이 보내는 모양.
  expect(ok({ type: "chat.open", harness: "claude", ...at }) as unknown).toEqual({ type: "chat.open", harness: "claude", ...at });
  for (const harness of [undefined, "gemini", 3]) no({ type: "chat.open", harness, ...at });
  no({ type: "chat.open", harness: "claude", ...at, settings: { permissionMode: "bypassPermissions" } }, "맥에서만");
  no({ type: "chat.open", harness: "claude", ...at, settings: [] });
  for (const extra of [{ fork: true }, { branch: "main" }, { fromTerm: "t" }]) no({ type: "chat.open", harness: "claude", ...at, ...extra }, "폰에서는 할 수 없는");
});

test("모델 바꾸기: 모델과 추론 강도만 받는다", () => {
  expect(ok({ type: "chat.configure", ...at, settings: { model: "m" } }) as unknown).toEqual({ type: "chat.configure", ...at, settings: { model: "m" } });
  for (const mode of ["bypassPermissions", "default", undefined]) no({ type: "chat.configure", ...at, settings: { model: "m", permissionMode: mode } }, "맥에서만");
  for (const settings of [undefined, null, "m", { model: 3 }, { effort: "x".repeat(51) }]) no({ type: "chat.configure", ...at, settings });
  no({ type: "chat.configure", settings: { model: "m" } });
});

test("도구 상세·명령 목록·권한 답·목표의 모양을 확인한다", () => {
  expect(ok({ type: "chat.tool", ...at, id: "t1", path: "/etc" }) as unknown).toEqual({ type: "chat.tool", ...at, id: "t1" });
  no({ type: "chat.tool", ...at });
  no({ type: "chat.tool", id: "t1" });
  expect(ok({ type: "commands.list", workspaceId: "/w" }) as unknown).toEqual({ type: "commands.list", workspaceId: "/w" });
  no({ type: "commands.list" });
  expect(ok({ type: "permission.answer", id: "p", allow: true, answers: { q: "a" } }) as unknown).toEqual({ type: "permission.answer", id: "p", allow: true, answers: { q: "a" } });
  no({ type: "permission.answer", id: "p", allow: "true" });
  for (const answers of [[], null, { q: 1 }, { q: "x".repeat(10_001) }]) no({ type: "permission.answer", id: "p", allow: true, answers });
  for (const type of ["goal.pause", "goal.resume", "goal.stop"]) {
    expect(ok({ type, goalId: "g", force: true }) as unknown).toEqual({ type, goalId: "g" });
    no({ type });
  }
  // 덧붙이기는 원격 제어를 허용한 폰만 한다.
  const add = { type: "goal.add", goalId: "g", text: "환불도" };
  expect(() => phoneCommand(add)).toThrow("폰에서 쓸 수 없는 명령");
  expect(phoneCommand(add, { control: true }) as unknown).toEqual(add);
  for (const text of [undefined, "", "  ", "x".repeat(2_001)]) expect(() => phoneCommand({ ...add, text }, { control: true })).toThrow();
  expect(ok({ type: "goal.reply", goalId: "g", text: " 네 " }) as unknown).toEqual({ type: "goal.reply", goalId: "g", text: "네" });
  for (const text of [undefined, "", "  ", 3, "x".repeat(10_001)]) no({ type: "goal.reply", goalId: "g", text });
});

test("폰에서 막는 명령은 터미널을 허용해도 그대로 막는다", () => {
  for (const type of ["goal.start", "git.push", "git.pr", "git.discard", "chat.rewind", "approval.approve", "chat.setup.answer", "chat.setup.retry", "worktree.setup.save", "file.view", "file.save", "tree.list", "workspace.open", "chief.send", "phone.pair", "constructor", "toString", undefined]) {
    no({ type, workspaceId: "/w" }, "폰에서 쓸 수 없는 명령", true);
  }
  for (const m of [null, 3, "x"]) no(m, "폰에서 쓸 수 없는 명령");
});

test("변경 보기 명령은 허용한 기기만, 워크스페이스와 경로의 모양을 확인한다", () => {
  const list = { type: "changes.list", workspaceId: "/w" };
  const diff = { type: "changes.diff", workspaceId: "/w", path: "a.txt" };
  // 기본은 꺼짐. 터미널 허용은 변경 보기를 켜지 않고, 그 반대도 같다.
  for (const m of [list, diff]) for (const allow of [undefined, {}, { terminal: true }, { changes: false }]) expect(() => phoneCommand(m, allow)).toThrow("폰에서 쓸 수 없는 명령");
  expect(() => phoneCommand({ type: "term.input", termId: "t", data: "x" }, { changes: true })).toThrow("폰에서 쓸 수 없는 명령");
  const on = (m: unknown) => phoneCommand(m, { changes: true }) as unknown;
  expect(on({ ...list, dir: "/etc" })).toEqual(list);
  expect(on({ ...diff, dir: "/etc", ref: "HEAD~1" })).toEqual(diff);
  for (const path of [undefined, "", 3, ["a"], "x".repeat(4097)]) expect(() => on({ ...diff, path })).toThrow("올바르지 않습니다");
  for (const type of ["changes.list", "changes.diff"]) expect(() => on({ type, path: "a" })).toThrow("올바르지 않습니다");
  // 고치는 명령과 맥 화면용 명령은 변경 보기를 켜도 막는다.
  for (const type of ["git.status", "git.diff", "git.diffAll", "git.stage", "git.commit", "git.push", "git.pr", "git.discard", "file.view", "file.save", "phone.changes"]) {
    expect(() => phoneCommand({ ...diff, type }, { changes: true, terminal: true })).toThrow("폰에서 쓸 수 없는 명령");
  }
});

test("터미널 명령은 허용한 기기만, 크기와 입력을 확인한다", () => {
  const open = { type: "term.open", termId: "t", workspaceId: "/w", cols: 80, rows: 24 };
  no(open, "폰에서 쓸 수 없는 명령");
  expect(ok({ ...open, agent: { session: "x" }, run: "rm" }, true) as unknown).toEqual(open);
  for (const cols of [0, 1.5, 1001, "80", undefined]) {
    no({ ...open, cols }, undefined, true);
    no({ type: "term.resize", termId: "t", cols, rows: 24 }, undefined, true);
  }
  for (const data of [undefined, 3, "x".repeat(100_001)]) no({ type: "term.input", termId: "t", data }, undefined, true);
});

test("메시지 번호는 UUID만 받고, 변경 보기의 채팅 id는 모양을 확인한다", () => {
  const sendId = "0F8FAD5B-D9CB-469F-A165-70867728950E";
  expect(ok({ type: "chat.send", text: "a", ...at, sendId }) as unknown).toEqual({ type: "chat.send", text: "a", ...at, sendId });
  for (const bad of ["", "1", 3, null, `${sendId}x`, "../../etc/passwd", sendId.replaceAll("-", "")]) no({ type: "chat.send", text: "a", ...at, sendId: bad });
  const on = (m: unknown) => phoneCommand(m, { changes: true }) as unknown;
  expect(on({ type: "changes.list", ...at, cwd: "/etc" })).toEqual({ type: "changes.list", ...at });
  expect(on({ type: "changes.diff", ...at, path: "a", cwd: "/etc" })).toEqual({ type: "changes.diff", ...at, path: "a" });
  for (const type of ["changes.list", "changes.diff"]) for (const chatId of ["", 3, "x".repeat(301)]) expect(() => on({ type, workspaceId: "/w", chatId, path: "a" })).toThrow("올바르지 않습니다");
});

test("권한 모드 바꾸기와 목표 시작은 원격 제어를 허용한 기기만", () => {
  const configure = { type: "chat.configure", ...at, settings: { model: "m", permissionMode: "bypassPermissions" } };
  const start = { type: "goal.start", ...at, text: "할 일" };
  // 터미널·변경 보기 허용은 원격 제어를 켜지 않는다.
  for (const allow of [undefined, {}, { terminal: true, changes: true }, { control: false }]) {
    expect(() => phoneCommand(configure, allow)).toThrow("맥에서만");
    expect(() => phoneCommand(start, allow)).toThrow("폰에서 쓸 수 없는 명령");
  }
  const on = (m: unknown) => phoneCommand(m, { control: true }) as unknown;
  expect(on(configure)).toEqual(configure);
  expect(on(start)).toEqual(start);
  const full = { ...start, autonomy: "auto", maxSteps: 5, maxUsd: 1.5, model: "opus", verify: "bun test", startAt: 1_800_000_000_000, repeat: "daily" };
  expect(on({ ...full, cwd: "/etc" })).toEqual(full);
  for (const bad of [{ text: "  " }, { text: "x".repeat(10_001) }, { autonomy: "root" }, { maxSteps: 0 }, { maxSteps: 1.5 }, { maxUsd: -1 }, { maxUsd: "1" }, { model: "x" }, { verify: 3 }, { verify: "x".repeat(4097) }, { startAt: "now" }, { repeat: "hourly" }, { chatId: undefined }]) {
    expect(() => on({ ...start, ...bad })).toThrow("올바르지 않습니다");
  }
  for (const settings of [{ permissionMode: "root" }, { permissionMode: null }, null, "m"]) expect(() => on({ ...configure, settings })).toThrow("올바르지 않습니다");
  // 채팅을 열 때는 원격 제어를 허용해도 권한 모드를 받지 않는다.
  expect(() => on({ type: "chat.open", harness: "claude", settings: { permissionMode: "bypassPermissions" } })).toThrow("맥에서만");
  // 원격 제어가 다른 명령까지 열지는 않는다.
  for (const type of ["git.push", "approval.approve", "file.save", "phone.control", "term.input", "changes.list"]) expect(() => on({ ...start, type })).toThrow("폰에서 쓸 수 없는 명령");
});
