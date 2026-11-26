import type { ReactNode } from "react";
import { BRAND } from "../../shared/brand";
import { useStore } from "./store";

export function Layout({ children }: { children: ReactNode }) {
  const { pack, packs, selectPack, connected, workspaceDir } = useStore();
  return (
    <div className="shell">
      <nav className="rail" aria-label={BRAND.name}>
        <div className="mark">{BRAND.name.slice(0, 1)}</div>
        <span className={connected ? "dot on" : "dot"} title={connected ? "연결됨" : "서버에 연결 중…"} />
      </nav>
      <aside className="side">
        <h1>{BRAND.name}</h1>
        <small className="section">워크스페이스</small>
        {workspaceDir ? (
          <button className="item on" title={workspaceDir}>{workspaceDir.split("/").filter(Boolean).pop()}</button>
        ) : (
          <small className="ws">폴더를 열어 시작하세요</small>
        )}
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
