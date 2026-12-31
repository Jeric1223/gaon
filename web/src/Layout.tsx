import { useEffect, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Briefcase, FolderTree, GitBranch, PanelLeft, SquareKanban, Settings as SettingsIcon, SquareTerminal } from "lucide-react";
import { BRAND } from "../../shared/brand";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/class-names";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { CommandPalette } from "./components/CommandPalette";
import { FilePanel } from "./components/FilePanel";
import { FolderPicker } from "./components/FolderPicker";
import { AppIcon } from "./components/AppIcon";
import { PackMenu } from "./components/PackMenu";
import { GitPanel } from "./components/GitPanel";
import { InboxPanel } from "./components/InboxPanel";
import { QuickOpen } from "./components/QuickOpen";
import { RewindDialog } from "./components/Rewind";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { StatusBar } from "./components/StatusBar";
import { WorktreeJump } from "./components/WorktreeJump";
import { BranchPicker } from "./components/BranchPicker";
import { NewWorktreeDialog } from "./components/NewWorktreeDialog";
import { NewItemDialogs } from "./components/NewItemDialogs";
import { QuickCommandDialog } from "./components/terminal/QuickCommands";
import { TerminalPanel } from "./components/terminal/TerminalPanel";
import { WorkspaceList } from "./components/WorkspaceList";
import { AppRail } from "./components/AppRail";
import { Board } from "./screens/Board";
import { Chief } from "./screens/Chief";
import { hasNativeFolderPicker, pickFolderNative } from "./pickFolder";
import { fileRootOf, useStore } from "./store";
import { Tip } from "./components/Tip";
import { useTerminals } from "./terminal/store";
import { SIDEBAR_WIDTH, useShellUi } from "./shellUi";
import { useWebApps } from "./webApps";

// 레일은 물든 틀 위라 accent 덧칠이 거의 안 보인다. 켜진 버튼은 패널과 같은 바탕으로 띄운다.
const RAIL_PRESSED = "aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs";

export function Layout({ children, onOpenSettings }: { children: ReactNode; onOpenSettings: () => void }) {
  const { connected, notice, workspaces, activeWorkspace, openWorkspace, chiefOpen, showChief, chief, boardOpen, showBoard } = useStore();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const { panel, setPanel, sidebarHidden, toggleSidebar, sidebarWidth, setSidebarWidth } = useShellUi();
  // 일반 채팅에는 폴더 도구(터미널·팩·Git·파일)를 보이지 않는다.
  const folder = activeWorkspace && !workspaces.find((w) => w.id === activeWorkspace)?.chat ? activeWorkspace : null;
  const showGit = panel === "git" && !!folder;
  const showFiles = panel === "files" && !!folder;
  const showInbox = panel === "inbox";
  const openFile = useStore((s) => s.openFile);
  const terminalOpen = useTerminals((s) => s.open && !!activeWorkspace && !!s.layouts[activeWorkspace]);
  const toggleTerminal = useTerminals((s) => s.toggle);

  // 업무 앱은 작업 칸의 탭이다. 열린 워크스페이스가 없으면 일반 채팅을 열어 놓을 자리를 만든다.
  const appRequest = useWebApps((s) => s.request);
  useEffect(() => {
    if (appRequest && !activeWorkspace) useStore.getState().openChatSpace();
  }, [appRequest, activeWorkspace]);

  // 터미널을 열면 비서 화면 아래에 숨지 않게 비서를 닫는다.
  useEffect(() => {
    if (terminalOpen) showChief(false);
  }, [terminalOpen]);

  // 폴더가 열리면(활성 워크스페이스가 바뀌면) 선택창을 닫는다.
  useEffect(() => {
    setPickerOpen(false);
  }, [activeWorkspace]);

  // ⌘B: 사이드바 접기·펴기. 한글 입력 상태에서도 되도록 자리(code)로 본다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.code !== "KeyB" || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      toggleSidebar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidebar]);

  // ⌘/: 단축키 도움말. 다른 창이 떠 있을 때는 열지 않고, 도움말이 떠 있으면 닫는다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.code !== "Slash") return;
      if (!shortcutsOpen && document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setShortcutsOpen(!shortcutsOpen);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcutsOpen]);

  // ⇧⌘O: worktree 바로 가기. 다른 창이 떠 있으면 열지 않는다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.ctrlKey || e.altKey || e.repeat || e.code !== "KeyO") return;
      if (!jumpOpen && document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setJumpOpen(!jumpOpen);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [jumpOpen]);

  // ⇧⌘J: 답할 것 패널. ⌘J(다음으로 볼 채팅)는 따로다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.ctrlKey || e.altKey || e.repeat || e.code !== "KeyJ" || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setPanel(useShellUi.getState().panel === "inbox" ? null : "inbox");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setPanel]);

  const onResizeSidebar = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const left = handle.parentElement!.getBoundingClientRect().left;
    const move = (ev: globalThis.PointerEvent) => setSidebarWidth(ev.clientX - left);
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", move), { once: true });
  };

  const onAdd = async () => {
    if (hasNativeFolderPicker()) {
      const dir = await pickFolderNative();
      if (dir) openWorkspace(dir);
      return;
    }
    setPickerOpen(true);
  };

  return (
    <div className={cn("shell", (showGit || showFiles || showInbox) && "with-side", sidebarHidden && "no-side")} style={{ "--side-w": `${sidebarWidth}px` } as CSSProperties}>
      <nav className="rail" aria-label={BRAND.name}>
        <div className="mark" role="img" aria-label={BRAND.name}>
          <AppIcon size={32} />
        </div>
        <span className={connected ? "dot on" : "dot"} title={connected ? "연결됨" : "서버에 연결 중…"} />
        {folder && (
          <Button variant="muted-field-icon" size="icon-sm" className={RAIL_PRESSED} tooltip="터미널 (⌃`)" aria-label="터미널" aria-pressed={terminalOpen} onClick={() => toggleTerminal(folder)}>
            <SquareTerminal size={16} />
          </Button>
        )}
        {folder && <ErrorBoundary name="팩"><PackMenu rail /></ErrorBoundary>}
        {folder && (
          <Button variant="muted-field-icon" size="icon-sm" className={RAIL_PRESSED} tooltip="Git 변경" aria-label="Git 변경" aria-pressed={showGit} onClick={() => setPanel(showGit ? null : "git")}>
            <GitBranch size={16} />
          </Button>
        )}
        {folder && (
          <Button variant="muted-field-icon" size="icon-sm" className={RAIL_PRESSED} tooltip="파일 (⌘P로 찾기)" aria-label="파일" aria-pressed={showFiles} onClick={() => setPanel(showFiles ? null : "files")}>
            <FolderTree size={16} />
          </Button>
        )}
        <AppRail pressedClass={RAIL_PRESSED} />
        <Button variant="muted-field-icon" size="icon-sm" className={cn("mt-auto mb-2", RAIL_PRESSED)} tooltip={sidebarHidden ? "사이드바 펴기 (⌘B)" : "사이드바 접기 (⌘B)"} aria-label="사이드바" aria-pressed={!sidebarHidden} onClick={toggleSidebar}>
          <PanelLeft size={16} />
        </Button>
      </nav>
      <aside className="side" hidden={sidebarHidden}>
        <h1>{BRAND.name}</h1>
        <button className={cn("item chief-link", chiefOpen && "on")} aria-pressed={chiefOpen} onClick={() => showChief(true)}>
          <Briefcase size={14} aria-hidden />
          비서
          {!!chief?.unread && <span className="chief-unread" aria-label={`안 읽은 소식 ${chief.unread}개`}>{chief.unread}</span>}
        </button>
        <button className={cn("item chief-link", boardOpen && "on")} aria-pressed={boardOpen} onClick={() => showBoard(true)}>
          <SquareKanban size={14} aria-hidden />
          작업 보드
        </button>
        <ErrorBoundary name="사이드바">
          <WorkspaceList onAdd={() => void onAdd()} />
        </ErrorBoundary>
        <div className="side-foot">
          {/* 연결 상태는 레일의 점이 늘 보여 준다. 여기서는 끊겼을 때만 알린다. */}
          {!connected && <small className="bad">서버에 연결 중…</small>}
          {!pickerOpen && notice && workspaces.length === 0 && <small className="bad" role="alert">{notice.message}</small>}
          <Tip label="설정 (⌘,)">
            <button className="item settings-link" onClick={onOpenSettings}>
              <SettingsIcon size={14} aria-hidden />
              설정
            </button>
          </Tip>
        </div>
        <div
          className="side-resize"
          role="separator"
          aria-label="사이드바 폭"
          aria-orientation="vertical"
          aria-valuenow={sidebarWidth}
          aria-valuemin={SIDEBAR_WIDTH.min}
          aria-valuemax={SIDEBAR_WIDTH.max}
          tabIndex={0}
          title="끌어서 폭 조절 · 두 번 눌러 기본 폭"
          onPointerDown={onResizeSidebar}
          onDoubleClick={() => setSidebarWidth(SIDEBAR_WIDTH.default)}
          onKeyDown={(e) => {
            const step = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
            if (!step) return;
            e.preventDefault();
            setSidebarWidth(sidebarWidth + step);
          }}
        />
      </aside>
      <main>
        {/* 비서 화면을 보는 동안에도 아래 화면은 그대로 두되, 키보드가 닿지 않게 한다. */}
        <div className="main-work" inert={chiefOpen || boardOpen}>
          <ErrorBoundary key={activeWorkspace ?? ""} name="작업 화면" className="flex-1">
            {children}
          </ErrorBoundary>
          <ErrorBoundary name="터미널 패널">
            <TerminalPanel />
          </ErrorBoundary>
        </div>
        {boardOpen && (
          <ErrorBoundary name="작업 보드" className="board-screen" onClose={() => showBoard(false)}>
            <Board />
          </ErrorBoundary>
        )}
        {chiefOpen && (
          <ErrorBoundary name="비서" className="chief" onClose={() => showChief(false)}>
            <Chief />
          </ErrorBoundary>
        )}
      </main>
      {showGit && (
        <ErrorBoundary name="Git 패널" className="git-panel" onClose={() => setPanel(null)}>
          <GitPanel onClose={() => setPanel(null)} />
        </ErrorBoundary>
      )}
      {showFiles && (
        <ErrorBoundary name="파일 패널" className="git-panel" onClose={() => setPanel(null)}>
          <FilePanel onClose={() => setPanel(null)} />
        </ErrorBoundary>
      )}
      {showInbox && (
        <ErrorBoundary name="답할 것" className="git-panel" onClose={() => setPanel(null)}>
          <InboxPanel onClose={() => setPanel(null)} />
        </ErrorBoundary>
      )}
      {/* 상태 표시줄은 맨 아래 한 줄 자리를 그대로 차지한다. */}
      <div data-region="statusbar" className="contents">
        <ErrorBoundary name="상태 표시줄" className="status-bar">
          <StatusBar />
        </ErrorBoundary>
      </div>
      {/* 대화상자들은 떠 있는 것이라 오류 화면도 격자 밖에 띄운다. */}
      <ErrorBoundary name="대화상자" className="fixed right-3 bottom-9 z-50 rounded-lg bg-background shadow-panel">
      <FolderPicker open={pickerOpen} onClose={() => setPickerOpen(false)} />
      <QuickOpen onOpen={(path) => openFile(path, activeWorkspace ? fileRootOf(useStore.getState(), activeWorkspace) : undefined)} />
      <CommandPalette onOpenFolder={() => void onAdd()} onOpenSettings={onOpenSettings} onPanel={folder ? setPanel : undefined} onToggleSidebar={toggleSidebar} onShortcuts={() => setShortcutsOpen(true)} onWorktreeJump={() => setJumpOpen(true)} />
      <WorktreeJump open={jumpOpen} onOpenChange={setJumpOpen} />
      <BranchPicker />
      <NewWorktreeDialog />
      <NewItemDialogs />
      <QuickCommandDialog />
      <RewindDialog />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      </ErrorBoundary>
    </div>
  );
}
