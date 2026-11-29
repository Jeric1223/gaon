import { ArrowLeft, ArrowRight, RotateCw } from "lucide-react";
import { useEffect, useRef, useState, createElement } from "react";
import type { Widget } from "../../../shared/pack";
import { Button } from "../components/ui/button";

/** Electron webview 요소의 쓰는 부분만. */
type WebviewEl = HTMLElement & { goBack(): void; goForward(): void; reload(): void; canGoBack(): boolean; canGoForward(): boolean; getURL(): string };

/** 앱 안 브라우저. webview는 별도 프로세스라 X-Frame-Options에 걸리지 않고, 로그인 세션은 partition에 남는다. */
export function Browser({ widget }: { widget: Extract<Widget, { type: "browser" }> }) {
  const ref = useRef<WebviewEl | null>(null);
  const [nav, setNav] = useState({ url: widget.url, back: false, forward: false });
  const desktop = typeof window.gaon?.webview === "boolean";
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => setNav({ url: el.getURL(), back: el.canGoBack(), forward: el.canGoForward() });
    el.addEventListener("did-navigate", sync);
    el.addEventListener("did-navigate-in-page", sync);
    return () => {
      el.removeEventListener("did-navigate", sync);
      el.removeEventListener("did-navigate-in-page", sync);
    };
  }, [desktop, widget.url]);
  if (!desktop) return <div className="w-state">앱 안 브라우저는 데스크톱 앱에서만 열립니다. ({widget.url})</div>;
  return (
    <div className="w-browser">
      <div className="w-browser-bar">
        <Button variant="ghost" size="icon-sm" tooltip="뒤로" aria-label="뒤로" disabled={!nav.back} onClick={() => ref.current?.goBack()}><ArrowLeft size={14} /></Button>
        <Button variant="ghost" size="icon-sm" tooltip="앞으로" aria-label="앞으로" disabled={!nav.forward} onClick={() => ref.current?.goForward()}><ArrowRight size={14} /></Button>
        <Button variant="ghost" size="icon-sm" tooltip="새로고침" aria-label="새로고침" onClick={() => ref.current?.reload()}><RotateCw size={14} /></Button>
        <small>{nav.url}</small>
      </div>
      {createElement("webview", { ref, key: widget.url, src: widget.url, partition: "persist:gaon-browser" })}
    </div>
  );
}
