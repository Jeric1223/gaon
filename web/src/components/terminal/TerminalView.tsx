// xterm 연결부(맞춤 크기로 open, ResizeObserver로 resize, replay 시 reset)는 ruri(MIT, justin06lee) web/src/components/Terminal.tsx를 고쳐 썼다.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as Xterm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { useTerminals } from "../../terminal/store";

/** xterm은 실제 색 값을 원하므로 CSS 변수를 읽어 넘긴다. ANSI 16색은 xterm 기본값을 쓴다. */
function theme() {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: token("--background"),
    foreground: token("--foreground"),
    cursor: token("--foreground"),
    cursorAccent: token("--background"),
    selectionBackground: token("--accent"),
  };
}

/** 칸 하나의 셸 화면. 마운트되면 서버에 term.open을 보내고(이미 떠 있으면 replay를 받는다) 언마운트돼도 셸은 남는다. */
export function TerminalView({ workspaceId, termId, focused }: { workspaceId: string; termId: string; focused: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Xterm | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const { send, listen } = useTerminals.getState();
    const term = new Xterm({
      cursorBlink: true,
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim(),
      fontSize: 12,
      lineHeight: 1.2,
      theme: theme(),
      scrollback: 5000,
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);

    // 셸은 첫 fit 크기로 시작한다. 레이아웃 도중이라 실패하면 기본 크기로 연다.
    try {
      fit.fit();
    } catch {
      // ResizeObserver가 곧 다시 맞춘다
    }
    const stop = listen(termId, (data, replay) => {
      if (replay) term.reset();
      term.write(data);
    });
    send({ type: "term.open", termId, workspaceId, cols: term.cols, rows: term.rows });
    const typing = term.onData((data) => send({ type: "term.input", termId, data }));

    let last = `${term.cols}x${term.rows}`;
    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        return;
      }
      const size = `${term.cols}x${term.rows}`;
      if (size === last) return;
      last = size;
      send({ type: "term.resize", termId, cols: term.cols, rows: term.rows });
    });
    observer.observe(host);
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const retheme = () => (term.options.theme = theme());
    dark.addEventListener("change", retheme);

    return () => {
      observer.disconnect();
      dark.removeEventListener("change", retheme);
      typing.dispose();
      stop();
      termRef.current = null;
      term.dispose();
    };
  }, [workspaceId, termId]);

  useEffect(() => {
    if (focused) termRef.current?.focus();
  }, [focused]);

  return <div ref={hostRef} className="term-view" />;
}
