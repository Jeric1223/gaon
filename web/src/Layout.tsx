import { useState, type ReactNode } from "react";
import { BRAND } from "../../shared/brand";
import { useStore } from "./store";

export function Layout({ children }: { children: ReactNode }) {
  const { pack, packs, selectPack, connected, workspaces, activeWorkspace, selectWorkspace, closeWorkspace, openWorkspace } = useStore();
  const [adding, setAdding] = useState(false);
  const [dir, setDir] = useState("");
  const add = () => {
    const d = dir.trim();
    if (!d) return;
    openWorkspace(d, false);
    setDir("");
    setAdding(false);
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
          <button className="icon" aria-label="폴더 열기" title="폴더 열기" onClick={() => setAdding(!adding)}>+</button>
        </div>
        {adding && (
          <input
            className="ws-input"
            autoFocus
            value={dir}
            placeholder="/절대/경로 후 Enter"
            onChange={(e) => setDir(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) add();
              if (e.key === "Escape") setAdding(false);
            }}
          />
        )}
        {workspaces.length === 0 && !adding && <small className="ws">폴더를 열어 시작하세요</small>}
        {workspaces.map((w) => (
          <div key={w.id} className={w.id === activeWorkspace ? "ws-row on" : "ws-row"}>
            <button className={w.id === activeWorkspace ? "item on" : "item"} title={w.dir} onClick={() => selectWorkspace(w.id)}>
              {w.dir.split("/").filter(Boolean).pop() ?? w.dir}
            </button>
            <button className="x" aria-label={`${w.dir} 닫기`} title="워크스페이스 닫기" onClick={() => closeWorkspace(w.id)}>×</button>
          </div>
        ))}
        {packs.length > 0 && (
          <details className="packs">
            <summary className="section">팩 (선택)</summary>
            {packs.map((p) => (
              <button key={p.id} className={p.id === pack?.id ? "item on" : "item"} title={p.description} onClick={() => selectPack(p.id)}>
                {p.name}
              </button>
            ))}
          </details>
        )}
        <small className={connected ? "ok" : "bad"}>{connected ? "연결됨" : "서버에 연결 중…"}</small>
      </aside>
      <main>{children}</main>
    </div>
  );
}
