import type { ChatImage, ClientMsg } from "../../shared/protocol";

/** 폰이 보낼 수 있는 이미지: 한 장 5MB(Claude API 한도), 한 번에 5장. */
export const MAX_IMAGES = 5;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** 폰 소켓이 받는 한 메시지의 상한. base64로 불어난 이미지 5장이 들어간다. */
export const MAX_PHONE_MESSAGE = 36 * 1024 * 1024;
const MAX_TEXT = 100_000;
const MAX_ID = 300;
const MAX_PATH = 4096;
const HARNESSES = new Set(["claude", "codex"]);

/** 폰이 메시지마다 붙이는 번호(UUID). 같은 번호는 한 번만 채팅에 넣는다. */
export const isSendId = (v: unknown): v is string => typeof v === "string" && /^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$/.test(v);

type Raw = Record<string, unknown>;
const bad = (what: string): never => {
  throw new Error(`${what} 올바르지 않습니다`);
};
const str = (v: unknown, max: number, what: string): string => (typeof v === "string" && v.length > 0 && v.length <= max ? v : bad(what));
const maybe = <K extends string>(m: Raw, key: K, max: number, what: string): { [k in K]?: string } =>
  (m[key] === undefined ? {} : { [key]: str(m[key], max, what) }) as { [k in K]?: string };
const size = (v: unknown, what: string): number => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 1000 ? (v as number) : bad(what));
/** 어느 채팅인지. 생략하면 서버의 기본 채팅이다(예전 폰 앱과 같다). */
const at = (m: Raw) => ({ ...maybe(m, "workspaceId", MAX_PATH, "워크스페이스가"), ...maybe(m, "chatId", MAX_ID, "채팅이") });
const inChat = (m: Raw) => ({ workspaceId: str(m.workspaceId, MAX_PATH, "워크스페이스가"), chatId: str(m.chatId, MAX_ID, "채팅이") });

/** 적힌 형식과 실제 내용의 앞부분이 같은지 본다. */
const MAGIC: Record<string, (b: Buffer) => boolean> = {
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/gif": (b) => /^GIF8[79]a/.test(b.toString("latin1", 0, 6)),
  "image/webp": (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP",
};

function image(v: unknown): ChatImage {
  const { data, mediaType } = (v ?? {}) as Raw;
  const magic = typeof mediaType === "string" && Object.hasOwn(MAGIC, mediaType) ? MAGIC[mediaType] : undefined;
  if (!magic) throw new Error("PNG·JPEG·GIF·WebP 사진만 보낼 수 있습니다");
  if (typeof data !== "string" || !data) return bad("사진이");
  if (data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) throw new Error("사진은 한 장에 5MB까지 보낼 수 있습니다");
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return bad("사진이");
  if (!magic(Buffer.from(data.slice(0, 32), "base64"))) return bad("사진이");
  return { data, mediaType: mediaType as string };
}

function send(m: Raw): ClientMsg {
  if (typeof m.text !== "string") return bad("보낼 글이");
  if (m.text.length > MAX_TEXT) throw new Error("글이 너무 깁니다");
  if (m.images !== undefined && !Array.isArray(m.images)) return bad("사진이");
  const list = (m.images as unknown[] | undefined) ?? [];
  if (list.length > MAX_IMAGES) throw new Error(`사진은 한 번에 ${MAX_IMAGES}장까지 보낼 수 있습니다`);
  if (!m.text.trim() && !list.length) throw new Error("보낼 글이 비어 있습니다");
  if (m.sendId !== undefined && !isSendId(m.sendId)) return bad("메시지 번호가");
  return { type: "chat.send", text: m.text, ...(m.sendId !== undefined ? { sendId: m.sendId as string } : {}), ...(list.length ? { images: list.map(image) } : {}), ...at(m) };
}

function answer(m: Raw): ClientMsg {
  if (typeof m.allow !== "boolean") return bad("답이");
  const base = { type: "permission.answer" as const, id: str(m.id, MAX_ID, "요청이"), allow: m.allow };
  if (m.answers === undefined) return base;
  const a = m.answers;
  if (typeof a !== "object" || a === null || Array.isArray(a)) return bad("답이");
  const entries = Object.entries(a);
  if (entries.length > 20 || entries.some(([k, v]) => k.length > 10_000 || typeof v !== "string" || v.length > 10_000)) return bad("답이");
  return { ...base, answers: Object.fromEntries(entries) as Record<string, string> };
}

function open(m: Raw): ClientMsg {
  if (typeof m.harness !== "string" || !HARNESSES.has(m.harness)) return bad("에이전트가");
  // 가지 고르기, 대화 가르기, 맥 터미널 넘겨받기는 맥에서만 한다.
  if (m.fork !== undefined || m.branch !== undefined || m.fromTerm !== undefined) throw new Error("폰에서는 할 수 없는 채팅 열기입니다");
  return {
    type: "chat.open",
    harness: m.harness,
    ...at(m),
    ...maybe(m, "resume", MAX_ID, "이어 열 대화가"),
    ...maybe(m, "worktree", 100, "worktree 이름이"),
    ...model(m.settings),
  };
}

/** 모델과 추론 강도만. 권한 모드는 폰에서 바꾸지 못한다. */
function model(v: unknown): { settings?: { model?: string; effort?: string } } {
  if (v === undefined) return {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) return bad("설정이");
  if ("permissionMode" in v) throw new Error("권한 모드는 맥에서만 바꿀 수 있습니다");
  return { settings: { ...maybe(v as Raw, "model", 200, "모델이"), ...maybe(v as Raw, "effort", 50, "추론 강도가") } };
}

const goalId = (m: Raw) => str(m.goalId, MAX_ID, "목표가");
const termId = (m: Raw) => str(m.termId, MAX_PATH + MAX_ID, "터미널이");

/** 명령마다 모양과 크기를 확인하고, 아는 칸만 옮겨 새로 만든다. 여기 없는 명령은 폰에서 쓸 수 없다. */
const COMMANDS: Partial<Record<ClientMsg["type"], (m: Raw) => ClientMsg>> = {
  "chat.send": send,
  "chat.interrupt": (m) => ({ type: "chat.interrupt", ...at(m) }),
  "chat.open": open,
  "chat.close": (m) => ({ type: "chat.close", ...at(m) }),
  "chat.configure": (m) => ({ type: "chat.configure", ...inChat(m), settings: model(m.settings).settings ?? bad("설정이") }),
  "chat.tool": (m) => ({ type: "chat.tool", ...inChat(m), id: str(m.id, MAX_ID, "도구가") }),
  "permission.answer": answer,
  "commands.list": (m) => ({ type: "commands.list", workspaceId: str(m.workspaceId, MAX_PATH, "워크스페이스가") }),
  "goal.pause": (m) => ({ type: "goal.pause", goalId: goalId(m) }),
  "goal.resume": (m) => ({ type: "goal.resume", goalId: goalId(m) }),
  "goal.stop": (m) => ({ type: "goal.stop", goalId: goalId(m) }),
  "goal.reply": (m) => {
    const text = str(m.text, 10_000, "답이");
    return { type: "goal.reply", goalId: goalId(m), text: text.trim() || bad("답이") };
  },
  "usage.get": () => ({ type: "usage.get" }),
};

/** 터미널을 허용한 폰만 보내는 명령. 셸을 여는 것과 같으므로 기기별로 따로 허용한다. */
const TERMINAL: Partial<Record<ClientMsg["type"], (m: Raw) => ClientMsg>> = {
  "term.open": (m) => ({ type: "term.open", termId: termId(m), workspaceId: str(m.workspaceId, MAX_PATH, "워크스페이스가"), cols: size(m.cols, "터미널 크기가"), rows: size(m.rows, "터미널 크기가") }),
  "term.input": (m) => ({ type: "term.input", termId: termId(m), data: str(m.data, MAX_TEXT, "입력이") }),
  "term.resize": (m) => ({ type: "term.resize", termId: termId(m), cols: size(m.cols, "터미널 크기가"), rows: size(m.rows, "터미널 크기가") }),
  "term.close": (m) => ({ type: "term.close", termId: termId(m) }),
};

/** 변경 보기를 허용한 폰만 보내는 명령. 읽기만 하며, 어떤 파일을 읽을 수 있는지는 Connection이 git 상태로 다시 확인한다. */
const CHANGES: Partial<Record<ClientMsg["type"], (m: Raw) => ClientMsg>> = {
  "changes.list": (m) => ({ type: "changes.list", workspaceId: str(m.workspaceId, MAX_PATH, "워크스페이스가"), ...maybe(m, "chatId", MAX_ID, "채팅이") }),
  "changes.diff": (m) => ({ type: "changes.diff", workspaceId: str(m.workspaceId, MAX_PATH, "워크스페이스가"), ...maybe(m, "chatId", MAX_ID, "채팅이"), path: str(m.path, MAX_PATH, "파일이") }),
};

/** 이 폰에 따로 허용한 것. 둘 다 기본은 꺼짐. */
export interface PhoneAllow {
  terminal?: boolean;
  changes?: boolean;
}

/** 폰에서 온 명령을 확인한다. 허용하지 않은 명령이거나 모양이 틀리면 throw. */
export function phoneCommand(msg: unknown, opts: PhoneAllow = {}): ClientMsg {
  const m = (typeof msg === "object" && msg !== null ? msg : {}) as Raw;
  const type = String(m.type) as ClientMsg["type"];
  const table = [COMMANDS, opts.terminal ? TERMINAL : {}, opts.changes ? CHANGES : {}].find((t) => Object.hasOwn(t, type));
  const parse = table?.[type];
  if (!parse) throw new Error(`폰에서 쓸 수 없는 명령: ${type.slice(0, 50)}`);
  return parse(m);
}
