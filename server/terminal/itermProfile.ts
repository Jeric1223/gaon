import { execFile } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import type { TermProfile } from "../../shared/protocol";

/**
 * iTerm2 기본 프로필의 글꼴·색. .zshrc 같은 셸 설정은 셸이 직접 읽지만, 글꼴·색은 iTerm이 가진 값이라 따로 가져온다.
 * plist 전체는 Date·Data 값이 섞여 JSON으로 바뀌지 않아 필요한 키만 plutil로 꺼낸다.
 */
const PLIST = path.join(homedir(), "Library/Preferences/com.googlecode.iterm2.plist");

const ANSI = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"];

/** iTerm 색 키 → xterm ITheme 키 */
const COLORS: Record<string, string> = {
  "Background Color": "background",
  "Foreground Color": "foreground",
  "Cursor Color": "cursor",
  "Cursor Text Color": "cursorAccent",
  "Selection Color": "selectionBackground",
  "Selected Text Color": "selectionForeground",
  ...Object.fromEntries(ANSI.map((name, i) => [`Ansi ${i} Color`, name])),
};

type Bookmark = Record<string, unknown>;

/** iTerm 색({Red Component: 0~1, …})을 #rrggbb로. 색 공간 차이는 무시한다. */
function hex(c: unknown): string | undefined {
  const o = c as Record<string, unknown> | undefined;
  const rgb = ["Red Component", "Green Component", "Blue Component"].map((k) => o?.[k]);
  if (!rgb.every((v): v is number => typeof v === "number")) return undefined;
  return `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

export function parseBookmark(b: Bookmark): TermProfile {
  const theme: Record<string, string> = {};
  for (const [key, name] of Object.entries(COLORS)) {
    const v = hex(b[key]);
    if (v) theme[name] = v;
  }
  // "D2Coding 14"처럼 글꼴 이름 뒤에 크기가 붙어 있다.
  const font = typeof b["Normal Font"] === "string" ? /^(.+) (\d+(?:\.\d+)?)$/.exec(b["Normal Font"]) : null;
  return { theme, ...(font ? { fontFamily: font[1], fontSize: Number(font[2]) } : {}) };
}

const plutil = (key: string, format: "raw" | "json") =>
  new Promise<string>((resolve, reject) => execFile("plutil", ["-extract", key, format, "-o", "-", PLIST], (err, out) => (err ? reject(err) : resolve(out))));

export async function readItermProfile(): Promise<TermProfile | null> {
  try {
    const [guid, list] = await Promise.all([plutil("Default Bookmark Guid", "raw").catch(() => ""), plutil("New Bookmarks", "json")]);
    const all = JSON.parse(list) as Bookmark[];
    const b = all.find((x) => x["Guid"] === guid.trim()) ?? all[0];
    return b ? parseBookmark(b) : null;
  } catch {
    // iTerm을 쓰지 않거나 형식이 달라도 터미널은 앱 기본 모양으로 연다.
    return null;
  }
}
