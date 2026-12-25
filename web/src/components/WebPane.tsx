import { createElement, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { localUrl, ownPorts } from "../localUrl";

/** Electron webview 요소의 쓰는 부분만. */
type WebviewEl = HTMLElement & { goBack(): void; goForward(): void; reload(): void; canGoBack(): boolean; canGoForward(): boolean; getURL(): string; loadURL(url: string): Promise<void> };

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
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const sync = () => {
      setNav({ url: el.getURL(), back: el.canGoBack(), forward: el.canGoForward() });
      setDraft(el.getURL());
    };
    el.addEventListener("did-navigate", sync);
    el.addEventListener("did-navigate-in-page", sync);
    return () => {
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
        <Button variant="ghost" size="icon-sm" tooltip="기본 브라우저로 열기" aria-label="기본 브라우저로 열기" onClick={() => window.open(current, "_blank", "noopener")}><ExternalLink size={14} /></Button>
      </div>
      {desktop
        ? createElement("webview", { ref: view, src: url, partition: "gaon-local" })
        : <iframe key={`${src}#${reloads}`} src={src} title={current} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" />}
    </div>
  );
}
