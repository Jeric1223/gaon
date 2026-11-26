import { useEffect, useState, type ReactNode } from "react";
import { FolderTree, GitBranch, Settings as SettingsIcon, SquareTerminal } from "lucide-react";
import { BRAND } from "../../shared/brand";
import { Button } from "@/components/ui/button";
import { CommandPalette } from "./components/CommandPalette";
import { FilePanel } from "./components/FilePanel";
import { FolderPicker } from "./components/FolderPicker";
import { GitPanel } from "./components/GitPanel";
import { QuickOpen } from "./components/QuickOpen";
import { TerminalPanel } from "./components/terminal/TerminalPanel";
import { WorkspaceList } from "./components/WorkspaceList";
import { hasNativeFolderPicker, pickFolderNative } from "./pickFolder";
import { useStore } from "./store";
import { useTerminals } from "./terminal/store";

export function Layout({ children, onOpenSettings }: { children: ReactNode; onOpenSettings: () => void }) {
  const { pack, packs, selectPack, connected, notice, workspaces, activeWorkspace, openWorkspace } = useStore();
  const [pickerOpen, setPickerOpen] = useState(false);
  // 오른쪽 패널은 하나만 연다.
  const [panel, setPanel] = useState<"git" | "files" | null>(null);
  const showGit = panel === "git" && !!activeWorkspace;
  const showFiles = panel === "files" && !!activeWorkspace;
  const openFile = useStore((s) => s.openFile);
  const terminalOpen = useTerminals((s) => s.open && !!activeWorkspace && !!s.layouts[activeWorkspace]);
  const toggleTerminal = useTerminals((s) => s.toggle);

  // 폴더가 열리면(활성 워크스페이스가 바뀌면) 선택창을 닫는다.
  useEffect(() => {
    setPickerOpen(false);
  }, [activeWorkspace]);

  const onAdd = async () => {
    if (hasNativeFolderPicker()) {
      const dir = await pickFolderNative();
      if (dir) openWorkspace(dir, false);
      return;
    }
    setPickerOpen(true);
  };

  return (
    <div className={showGit || showFiles ? "shell with-side" : "shell"}>
      <nav className="rail" aria-label={BRAND.name}>
        <div className="mark">{BRAND.name.slice(0, 1)}</div>
        <span className={connected ? "dot on" : "dot"} title={connected ? "연결됨" : "서버에 연결 중…"} />
        {activeWorkspace && (
          <Button variant="ghost" size="icon-sm" className={terminalOpen ? "bg-accent" : undefined} title="터미널 (⌃`)" aria-label="터미널" aria-pressed={terminalOpen} onClick={() => toggleTerminal(activeWorkspace)}>
            <SquareTerminal size={16} />
          </Button>
        )}
        {activeWorkspace && (
          <Button variant="ghost" size="icon-sm" className={showGit ? "bg-accent" : undefined} title="Git 변경" aria-label="Git 변경" aria-pressed={showGit} onClick={() => setPanel(showGit ? null : "git")}>
            <GitBranch size={16} />
          </Button>
        )}
        {activeWorkspace && (
          <Button variant="ghost" size="icon-sm" className={showFiles ? "bg-accent" : undefined} title="파일 (⌘P로 찾기)" aria-label="파일" aria-pressed={showFiles} onClick={() => setPanel(showFiles ? null : "files")}>
            <FolderTree size={16} />
          </Button>
        )}
      </nav>
      <aside className="side">
        <h1>{BRAND.name}</h1>
        <WorkspaceList onAdd={() => void onAdd()} />
        <div className="side-foot">
          {packs.length > 0 && (
            <details className="packs">
              <summary className="section">팩{pack ? ` · ${pack.name}` : " (선택)"}</summary>
              <button className={pack ? "item" : "item on"} onClick={() => selectPack(null)}>
                팩 없이 (기본 채팅)
              </button>
              {packs.map((p) => (
                <button key={p.id} className={p.id === pack?.id ? "item on" : "item"} title={p.description} onClick={() => selectPack(p.id)}>
                  {p.name}
                </button>
              ))}
            </details>
          )}
          {/* 연결 상태는 레일의 점이 늘 보여 준다. 여기서는 끊겼을 때만 알린다. */}
          {!connected && <small className="bad">서버에 연결 중…</small>}
          {!pickerOpen && notice && workspaces.length === 0 && <small className="bad" role="alert">{notice.message}</small>}
          <button className="item settings-link" title="설정 (⌘,)" onClick={onOpenSettings}>
            <SettingsIcon size={14} aria-hidden />
            설정
          </button>
        </div>
      </aside>
      <main>
        {children}
        <TerminalPanel />
      </main>
      {showGit && <GitPanel onClose={() => setPanel(null)} />}
      {showFiles && <FilePanel onClose={() => setPanel(null)} />}
      <FolderPicker open={pickerOpen} onClose={() => setPickerOpen(false)} />
      <QuickOpen
        onOpen={(path) => {
          setPanel("files");
          openFile(path);
        }}
      />
      <CommandPalette onOpenFolder={() => void onAdd()} onOpenSettings={onOpenSettings} />
    </div>
  );
}
