// xterm 연결부(맞춤 크기로 open, ResizeObserver로 resize, replay 시 reset)는 ruri(MIT, justin06lee) web/src/components/Terminal.tsx를 고쳐 썼다.
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal as Xterm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import type { TermAgent, TermProfile } from "../../../../shared/protocol";
import { useTerminals } from "../../terminal/store";
import { useStore } from "../../store";
import { useZoom, zoomKey } from "../../zoom";
import { ZoomFlash } from "../ZoomFlash";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const ANSI = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;

/** xterm은 실제 색 값을 원하므로 CSS 변수를 읽어 넘긴다. ANSI 16색도 테마별 토큰(--term-*)을 쓴다. iTerm 프로필이 있으면 그 색(ANSI 16색 포함)이 앞선다. */
function theme(profile: TermProfile | null) {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: token("--background"),
    foreground: token("--foreground"),
    cursor: token("--foreground"),
    cursorAccent: token("--background"),
    selectionBackground: token("--accent"),
    ...Object.fromEntries(ANSI.map((name) => [name, token(`--term-${name}`)])),
    ...profile?.theme,
  };
}

/** iTerm 글꼴이 이 맥에 없으면 앱 모노 글꼴로 그린다. 직접 바꾼 크기(size)가 프로필보다 앞선다. */
function font(profile: TermProfile | null, size?: number) {
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim();
  return { fontFamily: profile?.fontFamily ? `"${profile.fontFamily}", ${mono}` : mono, fontSize: size ?? profile?.fontSize ?? 12 };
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
 * agent를 주면 셸 대신 Claude Code를, ssh를 주면 그 Host로 ssh를 띄운다. termId마다 고정이라 바뀌어도 다시 열지 않는다.
 */
export function TerminalView({ workspaceId, termId, zoomId = termId, focused, agent, ssh, onClose, closeLabel = "닫기" }: { workspaceId: string; termId: string; /** 크기를 기억할 이름. 채팅을 터미널로 볼 때는 채팅 키(터미널 id는 바꿀 때마다 새로 생긴다). */ zoomId?: string; focused: boolean; agent?: TermAgent; /** 원격 터미널: ~/.ssh/config Host. */ ssh?: string; onClose?: () => void; closeLabel?: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Xterm | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  // 잠깐 보이는 안내("복사됨", 채팅에 넣지 못한 이유).
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flash = (text: string, ms = 1200) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  };
  const zoomed = zoomKey("term", zoomId);
  const size = useZoom((s) => s.values[zoomed]);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const refitRef = useRef<() => void>(() => {});

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const { send, listen, profile } = useTerminals.getState();
    const term = new Xterm({
      cursorBlink: true,
      ...font(profile, sizeRef.current),
      lineHeight: 1.2,
      theme: theme(profile),
      scrollback: 5000,
      // vim·tmux처럼 마우스를 받는 프로그램 안에서도 ⌥를 누르고 끌면 선택한다.
      macOptionClickForcesSelection: true,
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
      // ⌘L: 선택(없으면 보이는 화면)을 채팅 입력창에. 한글 입력 상태에서도 되게 code로 본다.
      if (e.type === "keydown" && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && e.code === "KeyL") {
        e.preventDefault();
        const why = useStore.getState().terminalToChat(termId, workspaceId, contextText(term));
        if (why) flash(why, 2500);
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
    const copy = (text: string) =>
      void navigator.clipboard.writeText(text).then(() => flash("복사됨"));
    const onMenu = (e: MouseEvent) => {
      e.preventDefault();
      copy(contextText(term));
    };
    host.addEventListener("contextmenu", onMenu);
    // Orca처럼 끌어서(두 번·세 번 눌러서) 선택하면 바로 복사한다. 밖에서 손을 떼도 되게 window에서 받는다.
    const onUp = () => {
      const picked = term.getSelection();
      if (picked) copy(picked);
    };
    const onDown = (e: MouseEvent) => {
      // 스크롤바를 끄는 것은 선택이 아니다.
      if (e.button === 0 && (e.target as Element).closest(".xterm-screen")) window.addEventListener("mouseup", onUp, { once: true });
    };
    host.addEventListener("mousedown", onDown, true);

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
    send({ type: "term.open", termId, workspaceId, cols: term.cols, rows: term.rows, agent, ...(ssh ? { ssh } : {}) });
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
    refitRef.current = refit;
    const observer = new ResizeObserver(refit);
    observer.observe(host);
    // 루트의 data-theme(theme.ts)이나 data-my-theme(mytheme/store.ts)이 바뀌면 색을 다시 읽는다.
    const themeWatch = new MutationObserver(() => (term.options.theme = theme(useTerminals.getState().profile)));
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-my-theme"] });
    // iTerm 프로필이 칸보다 늦게 오면 그때 입힌다. 글꼴 크기가 바뀌면 칸 수도 바뀌므로 다시 맞춘다.
    const stopProfile = useTerminals.subscribe((s, prev) => {
      if (s.profile === prev.profile) return;
      term.options = { ...font(s.profile, sizeRef.current), theme: theme(s.profile) };
      refit();
    });

    return () => {
      observer.disconnect();
      host.removeEventListener("contextmenu", onMenu);
      host.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("mouseup", onUp);
      searchRef.current = null;
      themeWatch.disconnect();
      stopProfile();
      typing.dispose();
      stop();
      termRef.current = null;
      // 연 직후에 닫으면 xterm이 open 때 예약한 화면 맞춤이 뒤에 돌아 예외를 낸다(5.5). 그것이 끝난 뒤 버린다.
      setTimeout(() => term.dispose());
    };
  }, [workspaceId, termId]);

  // 다시 연결되면 서버의 셸이 사라졌으므로 워크스페이스가 다시 열릴 때 새로 띄운다(처음 마운트는 위에서 보낸다).
  const generation = useTerminals((s) => s.generation[workspaceId] ?? 0);
  const seenGeneration = useRef(generation);
  useEffect(() => {
    const term = termRef.current;
    if (generation === seenGeneration.current || !term) return;
    seenGeneration.current = generation;
    useTerminals.getState().send({ type: "term.open", termId, workspaceId, cols: term.cols, rows: term.rows, agent, ...(ssh ? { ssh } : {}) });
  }, [generation, termId, workspaceId]);

  // "다시 시작": 지난 출력 아래에 구분선을 찍고 같은 칸 id로 새 셸(Claude 탭이면 같은 세션)을 띄운다.
  const exited = useTerminals((s) => s.exited[termId]);
  const restarts = useTerminals((s) => s.restarts[termId] ?? 0);
  const seenRestarts = useRef(restarts);
  useEffect(() => {
    const term = termRef.current;
    if (restarts === seenRestarts.current || !term) return;
    seenRestarts.current = restarts;
    term.write("\r\n\x1b[2m── 다시 시작 ──\x1b[0m\r\n");
    useTerminals.getState().send({ type: "term.open", termId, workspaceId, cols: term.cols, rows: term.rows, agent, ...(ssh ? { ssh } : {}) });
    term.focus();
  }, [restarts, termId, workspaceId]);

  // 직접 바꾼 크기: 다시 그리고 칸 수를 맞춰 term.resize를 보낸다.
  useEffect(() => {
    const term = termRef.current;
    const next = size ?? useTerminals.getState().profile?.fontSize ?? 12;
    if (!term || term.options.fontSize === next) return;
    term.options.fontSize = next;
    refitRef.current();
  }, [size]);

  useEffect(() => {
    if (focused) termRef.current?.focus();
  }, [focused]);

  const closeSearch = () => {
    setSearching(false);
    searchRef.current?.clearDecorations();
    termRef.current?.focus();
  };

  return (
    <div className="term-wrap" data-zoom-term={zoomId} data-zoom-size={size}>
      <div ref={hostRef} className="term-view" title="끌어서 선택하면 복사 · 우클릭: 선택(없으면 보이는 화면)을 복사 · ⌘L: 채팅 입력창에 넣기" />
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
      {toast && <span className="term-toast" role="status">{toast}</span>}
      <ZoomFlash id={zoomed} />
      {exited && (
        <div className="term-exited" role="status">
          <span>{ssh ? "SSH 연결이" : agent ? "Claude가" : "셸이"} 끝났습니다{exited.code !== undefined ? ` (종료 코드 ${exited.code})` : ""}</span>
          <Button size="xs" onClick={() => useTerminals.getState().restart(termId)}><RotateCw />다시 시작</Button>
          {onClose && <Button size="xs" variant="ghost" onClick={onClose}>{closeLabel}</Button>}
        </div>
      )}
    </div>
  );
}
