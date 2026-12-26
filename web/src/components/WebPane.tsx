import { createElement, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw, SquareMousePointer } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { localUrl, ownPorts } from "../localUrl";
import { composePicked } from "../pick";
import { composePageLog } from "../pageLog";
import { usePanes } from "../panes/store";
import { activeWorkspaceView, chatKey, useStore } from "../store";

/** Electron webview 요소의 쓰는 부분만. */
type WebviewEl = HTMLElement & { goBack(): void; goForward(): void; reload(): void; canGoBack(): boolean; canGoForward(): boolean; getURL(): string; getWebContentsId(): number; loadURL(url: string): Promise<void> };

/** 바꿔 볼 화면 폭(CSS px). null은 칸에 맞춤. */
const WIDTHS = [
  { width: null, label: "맞춤", name: "칸에 맞춤" },
  { width: 390, label: "390", name: "휴대폰 폭 390px" },
  { width: 768, label: "768", name: "태블릿 폭 768px" },
  { width: 1280, label: "1280", name: "데스크톱 폭 1280px" },
];

/**
 * 로컬 개발 서버를 보는 브라우저 칸. 데스크톱 앱은 webview(partition gaon-local: 앱 권한 없음, 이 컴퓨터 밖으로 못 감),
 * 브라우저로 연 화면(개발용)은 iframe으로 띄운다. 주소 줄도 이 컴퓨터의 개발 서버만 받는다.
 */
export function WebPane({ url }: { url: string }) {
  const desktop = typeof window.gaon?.webview === "boolean";
  const view = useRef<WebviewEl | null>(null);
  const [src, setSrc] = useState(url);
  const [reloads, setReloads] = useState(0);
  const [nav, setNav] = useState({ url, back: false, forward: false });
  const [draft, setDraft] = useState(url);
  const [invalid, setInvalid] = useState(false);
  // webview가 준비돼야 id를 물을 수 있다.
  const [ready, setReady] = useState(false);
  const [picking, setPicking] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [counts, setCounts] = useState({ errors: 0, failures: 0 });
  const [width, setWidth] = useState<number | null>(null);
  const live = useRef<{ picking: number | null; gone: boolean }>({ picking: null, gone: false });
  const cancelPick = () => {
    if (live.current.picking !== null) window.gaon?.inspectCancel?.(live.current.picking);
  };
  useEffect(() => {
    live.current.gone = false;
    return () => {
      live.current.gone = true;
      cancelPick();
    };
  }, []);
  // 초점이 앱 쪽에 있을 때의 Esc. webview 안의 Esc는 메인이 받는다.
  useEffect(() => {
    if (picking === null) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && cancelPick();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picking]);
  // 이 webview의 콘솔 오류·실패 요청 수. 듣기 시작하기 전에 생긴 것은 한 번 읽어 온다.
  useEffect(() => {
    if (!ready || !view.current || !window.gaon?.onPageLog) return;
    const id = view.current.getWebContentsId();
    const off = window.gaon.onPageLog((from, next) => from === id && setCounts(next));
    void window.gaon.readPageLog?.(id).then((log) => log && setCounts({ errors: log.errors, failures: log.failures })).catch(() => {});
    return off;
  }, [ready]);
  const fillLog = async () => {
    const w = activeWorkspaceView(useStore.getState());
    if (!view.current || !w || !window.gaon?.readPageLog) return;
    // 누를 때 보고 있던 채팅에 넣는다.
    const { id: workspaceId, activeChat } = w;
    const log = await window.gaon.readPageLog(view.current.getWebContentsId()).catch(() => null);
    if (live.current.gone) return;
    if (!log) return setNotice("이 화면의 콘솔 오류를 읽을 수 없습니다");
    const why = useStore.getState().fillChat(workspaceId, activeChat, composePageLog(log));
    usePanes.getState().showBeside(workspaceId, { kind: "web", url }, { kind: "chat", chatId: activeChat });
    setNotice(["채팅 입력창에 넣었습니다. 확인한 뒤 직접 보내 주세요", why].filter(Boolean).join(" · "));
  };
  const pick = async () => {
    if (live.current.picking !== null) return cancelPick();
    const s = useStore.getState();
    const w = activeWorkspaceView(s);
    if (!view.current || !w || !window.gaon?.inspectPick) return;
    // 고르기를 시작할 때 보고 있던 채팅에 넣는다.
    const { id: workspaceId, activeChat } = w;
    const id = view.current.getWebContentsId();
    live.current.picking = id;
    setPicking(id);
    setNotice("");
    // 터미널로 보는 채팅에는 이미지를 붙일 수 없어 파일 경로를 넘긴다.
    const file = !!s.chats[chatKey(workspaceId, activeChat)]?.term;
    const reply = await window.gaon.inspectPick(id, { file }).catch(() => ({ ok: false as const, reason: "요소를 고르지 못했습니다" }));
    live.current.picking = null;
    // 그사이 닫혔으면 버린다. 만든 이미지 파일이 있으면 지우게 한다.
    if (live.current.gone) return void window.gaon?.inspectCancel?.(id);
    setPicking(null);
    if (!reply.ok) return setNotice("reason" in reply ? (reply.reason ?? "") : "");
    const text = composePicked(reply.element, !!reply.image) + (reply.file ? `\n\n고른 부분의 화면 이미지: ${reply.file}` : "");
    const image = reply.image && !reply.file ? ({ kind: "image", name: "고른 요소.png", mediaType: "image/png", data: reply.image } as const) : undefined;
    const why = useStore.getState().fillChat(workspaceId, activeChat, text, image);
    usePanes.getState().showBeside(workspaceId, { kind: "web", url }, { kind: "chat", chatId: activeChat });
    setNotice(["채팅 입력창에 넣었습니다. 확인한 뒤 직접 보내 주세요", reply.imageNote, why].filter(Boolean).join(" · "));
  };
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const sync = () => {
      setNav({ url: el.getURL(), back: el.canGoBack(), forward: el.canGoForward() });
      setDraft(el.getURL());
    };
    const loaded = () => setReady(true);
    el.addEventListener("dom-ready", loaded);
    el.addEventListener("did-navigate", sync);
    el.addEventListener("did-navigate-in-page", sync);
    return () => {
      el.removeEventListener("dom-ready", loaded);
      el.removeEventListener("did-navigate", sync);
      el.removeEventListener("did-navigate-in-page", sync);
    };
  }, [desktop]);
  const go = (input: string) => {
    const next = localUrl(input, ownPorts());
    setInvalid(next === null);
    if (!next) return;
    setDraft(next);
    if (view.current) void view.current.loadURL(next);
    else setSrc(next);
  };
  const current = desktop ? nav.url : src;
  return (
    <div className="w-browser web-pane">
      <div className="w-browser-bar">
        {desktop && (
          <>
            <Button variant="ghost" size="icon-sm" tooltip="뒤로" aria-label="뒤로" disabled={!nav.back} onClick={() => view.current?.goBack()}><ArrowLeft size={14} /></Button>
            <Button variant="ghost" size="icon-sm" tooltip="앞으로" aria-label="앞으로" disabled={!nav.forward} onClick={() => view.current?.goForward()}><ArrowRight size={14} /></Button>
          </>
        )}
        <Button variant="ghost" size="icon-sm" tooltip="새로 고침" aria-label="새로 고침" onClick={() => (view.current ? view.current.reload() : setReloads((n) => n + 1))}><RotateCw size={14} /></Button>
        <form
          className="min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            go(draft);
          }}
        >
          <Input
            className="h-7 font-mono text-xs"
            value={draft}
            aria-label="주소 (이 컴퓨터의 개발 서버만)"
            aria-invalid={invalid || undefined}
            title={invalid ? "localhost·127.0.0.1 주소만 열 수 있습니다" : undefined}
            onChange={(e) => {
              setDraft(e.target.value);
              setInvalid(false);
            }}
          />
        </form>
        <Button
          variant={picking === null ? "ghost" : "secondary"}
          size="icon-sm"
          tooltip={!desktop ? "요소 고르기 (데스크톱 앱에서만)" : picking === null ? "요소 고르기" : "고르기 취소 (Esc)"}
          aria-label="요소 고르기"
          aria-pressed={picking !== null}
          disabled={!desktop || !ready || !window.gaon?.inspectPick}
          onClick={() => void pick()}
        >
          <SquareMousePointer size={14} />
        </Button>
        <Button variant="ghost" size="icon-sm" tooltip="기본 브라우저로 열기" aria-label="기본 브라우저로 열기" onClick={() => window.open(current, "_blank", "noopener")}><ExternalLink size={14} /></Button>
      </div>
      {counts.errors + counts.failures > 0 && (
        <div className="web-pane-note web-pane-log">
          <Button variant="ghost" size="sm" tooltip="채팅 입력창에 넣기" onClick={() => void fillLog()}>콘솔 오류 {counts.errors} · 실패 요청 {counts.failures}</Button>
        </div>
      )}
      <div className="web-pane-widths" role="radiogroup" aria-label="화면 폭">
        {WIDTHS.map((w) => (
          <Button key={w.label} variant={width === w.width ? "secondary" : "ghost"} size="sm" role="radio" aria-checked={width === w.width} aria-label={w.name} tooltip={w.name} onClick={() => setWidth(w.width)}>{w.label}</Button>
        ))}
      </div>
      {!desktop && <p className="web-pane-note">요소 고르기는 데스크톱 앱에서만 됩니다(이 화면의 iframe은 다른 출처라 읽을 수 없습니다).</p>}
      {(picking !== null || notice) && <p className="web-pane-note" role="status">{picking !== null ? "페이지에서 고를 요소를 누르세요. Esc로 취소합니다." : notice}</p>}
      {/* 폭은 너비만 바꾼다. 다시 만들면 페이지를 새로 읽는다. */}
      <div className="web-pane-stage">
        {desktop
          ? createElement("webview", { ref: view, src: url, partition: "gaon-local", style: { width: width ?? "100%" } })
          : <iframe key={`${src}#${reloads}`} src={src} title={current} style={{ width: width ?? "100%" }} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" />}
      </div>
    </div>
  );
}
