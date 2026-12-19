// xterm 연결부(맞춤 크기로 open, ResizeObserver로 resize, replay 시 reset)는 ruri(MIT, justin06lee) web/src/components/Terminal.tsx를 고쳐 썼다.
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal as Xterm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import type { TermProfile } from "../../../../shared/protocol";
import { useTerminals } from "../../terminal/store";

/** xterm은 실제 색 값을 원하므로 CSS 변수를 읽어 넘긴다. iTerm 프로필이 있으면 그 색(ANSI 16색 포함)이 앞선다. */
function theme(profile: TermProfile | null) {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: token("--background"),
    foreground: token("--foreground"),
    cursor: token("--foreground"),
    cursorAccent: token("--background"),
    selectionBackground: token("--accent"),
    ...profile?.theme,
  };
}

/** iTerm 글꼴이 이 맥에 없으면 앱 모노 글꼴로 그린다. */
function font(profile: TermProfile | null) {
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim();
  return { fontFamily: profile?.fontFamily ? `"${profile.fontFamily}", ${mono}` : mono, fontSize: profile?.fontSize ?? 12 };
}

/** 선택한 글자, 없으면 지금 화면에 보이는 줄들(끝의 빈 줄 제외). 에이전트에게 붙여 넣을 맥락으로 쓴다. */
function contextText(term: Xterm) {
  const picked = term.getSelection();
  if (picked) return picked;
  const buf = term.buffer.active;
  const lines: string[] = [];
  for (let y = buf.viewportY; y < buf.viewportY + term.rows; y++) lines.push(buf.getLine(y)?.translateToString(true) ?? "");
  return lines.join("\n").trimEnd();
}

/**
 * 칸 하나의 셸 화면. 마운트되면 서버에 term.open을 보내고(이미 떠 있으면 replay를 받는다) 언마운트돼도 셸은 남는다.
 * agent를 주면 셸 대신 Claude Code를 띄운다(패널 탭의 Claude 터미널). termId마다 고정이라 바뀌어도 다시 열지 않는다.
 */
export function TerminalView({ workspaceId, termId, focused, agent }: { workspaceId: string; termId: string; focused: boolean; agent?: { session?: string } }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Xterm | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const { send, listen, profile } = useTerminals.getState();
    const term = new Xterm({
      cursorBlink: true,
      ...font(profile),
      lineHeight: 1.2,
      theme: theme(profile),
      scrollback: 5000,
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    const search = new SearchAddon();
    term.loadAddon(search);
    searchRef.current = search;
    // Electron은 window.open을 기본 브라우저로 넘긴다(desktop/main.ts setWindowOpenHandler).
    term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri, "_blank", "noopener")));
    term.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && e.metaKey && e.key === "f") {
        setSearching(true);
        return false;
      }
      return true;
    });
    term.open(host);
    // Orca처럼 WebGL로 그린다(DOM보다 출력이 많을 때 훨씬 빠르다). 못 쓰거나 GPU 컨텍스트를 잃으면 기본(DOM) 렌더러로 돌아간다.
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // WebGL2가 없는 환경
    }
    const onMenu = (e: MouseEvent) => {
      e.preventDefault();
      void navigator.clipboard.writeText(contextText(term)).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      });
    };
    host.addEventListener("contextmenu", onMenu);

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
    send({ type: "term.open", termId, workspaceId, cols: term.cols, rows: term.rows, agent });
    const typing = term.onData((data) => send({ type: "term.input", termId, data }));

    let last = `${term.cols}x${term.rows}`;
    const refit = () => {
      try {
        fit.fit();
      } catch {
        return;
      }
      const size = `${term.cols}x${term.rows}`;
      if (size === last) return;
      last = size;
      send({ type: "term.resize", termId, cols: term.cols, rows: term.rows });
    };
    const observer = new ResizeObserver(refit);
    observer.observe(host);
    // 테마는 루트의 data-theme이 바뀔 때 바뀐다(theme.ts). 그때 색을 다시 읽는다.
    const themeWatch = new MutationObserver(() => (term.options.theme = theme(useTerminals.getState().profile)));
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    // iTerm 프로필이 칸보다 늦게 오면 그때 입힌다. 글꼴 크기가 바뀌면 칸 수도 바뀌므로 다시 맞춘다.
    const stopProfile = useTerminals.subscribe((s, prev) => {
      if (s.profile === prev.profile) return;
      term.options = { ...font(s.profile), theme: theme(s.profile) };
      refit();
    });

    return () => {
      observer.disconnect();
      host.removeEventListener("contextmenu", onMenu);
      searchRef.current = null;
      themeWatch.disconnect();
      stopProfile();
      typing.dispose();
      stop();
      termRef.current = null;
      term.dispose();
    };
  }, [workspaceId, termId]);

  // 다시 연결되면 서버의 셸이 사라졌으므로 워크스페이스가 다시 열릴 때 새로 띄운다(처음 마운트는 위에서 보낸다).
  const generation = useTerminals((s) => s.generation[workspaceId] ?? 0);
  const seenGeneration = useRef(generation);
  useEffect(() => {
    const term = termRef.current;
    if (generation === seenGeneration.current || !term) return;
    seenGeneration.current = generation;
    useTerminals.getState().send({ type: "term.open", termId, workspaceId, cols: term.cols, rows: term.rows, agent });
  }, [generation, termId, workspaceId]);

  useEffect(() => {
    if (focused) termRef.current?.focus();
  }, [focused]);

  const closeSearch = () => {
    setSearching(false);
    searchRef.current?.clearDecorations();
    termRef.current?.focus();
  };

  return (
    <div className="term-wrap">
      <div ref={hostRef} className="term-view" title="우클릭: 선택(없으면 보이는 화면)을 복사" />
      {searching && (
        <input
          className="term-search"
          autoFocus
          placeholder="찾기 (Enter 다음, ⇧Enter 이전)"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            searchRef.current?.findNext(e.target.value, { incremental: true });
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") closeSearch();
            else if (e.key === "Enter") (e.shiftKey ? searchRef.current?.findPrevious(query) : searchRef.current?.findNext(query));
          }}
        />
      )}
      {copied && <span className="term-toast">복사됨</span>}
    </div>
  );
}
