// 브라우저 칸 화면의 콘솔 오류와 실패한 요청을 webview마다 모은다. 화면에는 수만 보내고, 내용은 누를 때 대상 검사를 거쳐 준다.
// 주소는 고르기와 같은 함수로 가리고, 비밀로 보이는 콘솔 글은 담지 않는다. 메모리에만 두고 페이지를 새로 열면 비운다.
import { maskText, maskUrl } from "../shared/inspect";
import type { PageLog, PageLogCounts } from "../shared/pageLog";
import { checkTarget, type InspectDeps } from "./inspect";

const KEEP = 50;
const LINE_MAX = 300;
export const DROPPED = "(비밀로 보이는 내용이 있어 뺌)";
// 이름 없이도 꼴로 알 수 있는 토큰(GitHub·GitLab·sk-·AWS·Slack).
const TOKENS = /\b(gh[pousr]_|github_pat_|glpat-|sk-|xox[abprs]-)[\w-]{8,}|\bAKIA[0-9A-Z]{16}/g;
const SECRET = /(password|passwd|passphrase|pwd|token|secret|cookie|credential|authorization|(api|access|private)[-_ ]?key|session)[\w-]*["']?\s*[:=]|\bBearer\s+[\w.~+/-]{8,}|\beyJ[\w-]{8,}\.[\w-]{8,}\./i;

/** 주소를 가리고, 경로에 든 알려진 꼴의 토큰도 지운다. */
const cleanUrl = (url: string) => cut(maskUrl(url).replace(TOKENS, "…"));
const cut = (s: string) => (s.length > LINE_MAX ? `${s.slice(0, LINE_MAX)}…` : s);
/** 콘솔 글 하나를 담을 모양으로. 비밀로 보이면 일부만 지우지 않고 통째로 뺀다. */
export const cleanMessage = (message: string) => (SECRET.test(message) || message.search(TOKENS) >= 0 ? DROPPED : cut(maskText(message).replace(/\s*\n\s*/g, " ⏎ ")));

type Listener = (...args: any[]) => void;
export interface LoggedGuest {
  id: number;
  session: unknown;
  on(event: string, listener: Listener): unknown;
  removeListener(event: string, listener: Listener): unknown;
}
export interface Request {
  webContentsId?: number;
  method: string;
  url: string;
  statusCode?: number;
  error?: string;
}
export interface PageLogDeps extends Pick<InspectDeps, "host" | "localSession" | "fromId"> {
  /** 앱 창에 수를 알린다. */
  send(id: number, counts: PageLogCounts): void;
}

export function createPageLogs(deps: PageLogDeps) {
  const logs = new Map<number, PageLog & { timer?: ReturnType<typeof setTimeout> }>();
  const empty = (): PageLog => ({ errors: 0, failures: 0, errorLines: [], failureLines: [] });

  // 오류를 쏟아 내는 페이지가 있어 잠깐 모아서 알린다.
  const notify = (id: number) => {
    const log = logs.get(id);
    if (!log || log.timer) return;
    log.timer = setTimeout(() => {
      log.timer = undefined;
      deps.send(id, { errors: log.errors, failures: log.failures });
    }, 100);
  };
  const add = (id: number, kind: "errors" | "failures", line: string) => {
    const log = logs.get(id);
    if (!log) return;
    log[kind]++;
    const lines = kind === "errors" ? log.errorLines : log.failureLines;
    lines.push(line);
    if (lines.length > KEEP) lines.shift();
    notify(id);
  };

  return {
    /** 브라우저 칸 세션의 webview만 본다. */
    watch(guest: LoggedGuest): void {
      const { id } = guest;
      if (guest.session !== deps.localSession() || logs.has(id)) return;
      logs.set(id, empty());
      const onConsole: Listener = (e) => {
        if (e.level !== "error") return;
        add(id, "errors", `${cleanMessage(String(e.message))}${e.sourceId ? ` (${cleanUrl(String(e.sourceId))}:${Number(e.lineNumber) || 0})` : ""}`);
      };
      const onNavigate: Listener = (details) => {
        if (!details.isMainFrame || details.isSameDocument) return;
        const log = logs.get(id)!;
        Object.assign(log, empty());
        notify(id);
      };
      const onDestroyed: Listener = () => {
        clearTimeout(logs.get(id)?.timer);
        logs.delete(id);
        guest.removeListener("console-message", onConsole);
        guest.removeListener("did-start-navigation", onNavigate);
        guest.removeListener("destroyed", onDestroyed);
      };
      guest.on("console-message", onConsole);
      guest.on("did-start-navigation", onNavigate);
      guest.on("destroyed", onDestroyed);
    },
    /** 끝난 요청. 400 이상의 응답과 연결 실패를 센다. 화면이 스스로 그만둔 요청(이동·취소)은 세지 않는다. */
    request({ webContentsId, method, url, statusCode, error }: Request): void {
      const failed = error !== undefined ? error !== "net::ERR_ABORTED" : (statusCode ?? 0) >= 400;
      if (failed && webContentsId !== undefined) add(webContentsId, "failures", `${method} ${cleanUrl(url)} → ${error ?? statusCode}`);
    },
    read(sender: unknown, id: unknown): PageLog | null {
      const guest = checkTarget(deps, sender, id);
      const log = guest && logs.get(id as number);
      if (!guest || !log) return null;
      return { errors: log.errors, failures: log.failures, errorLines: [...log.errorLines], failureLines: [...log.failureLines], url: maskUrl(guest.getURL()) };
    },
  };
}

type Ipc = { handle(channel: string, listener: (event: { sender: unknown }, id: unknown) => unknown): void };
type Details = Omit<Request, "error"> & { error?: string };
export interface LoggedSession {
  webRequest: {
    onCompleted(listener: (d: Details) => void): void;
    onErrorOccurred(listener: (d: Details) => void): void;
  };
}

export function registerPageLog(ipc: Ipc, host: { on(event: "did-attach-webview", listener: (e: unknown, guest: any) => void): unknown }, session: LoggedSession, deps: PageLogDeps): void {
  const logs = createPageLogs(deps);
  host.on("did-attach-webview", (_e, guest) => logs.watch(guest));
  // webRequest는 세션마다 사건 하나에 듣는 것 하나다. 이 세션에서는 여기만 쓴다.
  session.webRequest.onCompleted(({ webContentsId, method, url, statusCode }) => logs.request({ webContentsId, method, url, statusCode }));
  session.webRequest.onErrorOccurred(({ webContentsId, method, url, error }) => logs.request({ webContentsId, method, url, error }));
  ipc.handle("gaon:pagelog:read", (e, id) => logs.read(e.sender, id));
}
