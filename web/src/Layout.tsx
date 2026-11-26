import { useEffect, useState, type ReactNode } from "react";
import { Settings as SettingsIcon } from "lucide-react";
import { BRAND } from "../../shared/brand";
import { CommandPalette } from "./components/CommandPalette";
import { FolderPicker } from "./components/FolderPicker";
import { hasNativeFolderPicker, pickFolderNative } from "./pickFolder";
import { useStore } from "./store";

export function Layout({ children, onOpenSettings }: { children: ReactNode; onOpenSettings: () => void }) {
  const { pack, packs, selectPack, connected, notice, workspaces, activeWorkspace, selectWorkspace, closeWorkspace, openWorkspace } = useStore();
  const [pickerOpen, setPickerOpen] = useState(false);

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
    <div className="shell">
      <nav className="rail" aria-label={BRAND.name}>
        <div className="mark">{BRAND.name.slice(0, 1)}</div>
        <span className={connected ? "dot on" : "dot"} title={connected ? "연결됨" : "서버에 연결 중…"} />
      </nav>
      <aside className="side">
        <h1>{BRAND.name}</h1>
        <div className="section-row">
          <small className="section">워크스페이스</small>
          <button className="icon" aria-label="폴더 열기" title="폴더 열기" onClick={() => void onAdd()}>+</button>
        </div>
        {workspaces.length === 0 && <small className="ws">폴더를 열어 시작하세요</small>}
        {workspaces.map((w) => (
          <div key={w.id} className={w.id === activeWorkspace ? "ws-row on" : "ws-row"}>
            <button className={w.id === activeWorkspace ? "item on" : "item"} title={w.dir} onClick={() => selectWorkspace(w.id)}>
              {w.dir.split("/").filter(Boolean).pop() ?? w.dir}
            </button>
            <button className="x" aria-label={`${w.dir} 닫기`} title="워크스페이스 닫기" onClick={() => closeWorkspace(w.id)}>×</button>
          </div>
        ))}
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
      <main>{children}</main>
      <FolderPicker open={pickerOpen} onClose={() => setPickerOpen(false)} />
      <CommandPalette onOpenFolder={() => void onAdd()} onOpenSettings={onOpenSettings} />
    </div>
  );
}
