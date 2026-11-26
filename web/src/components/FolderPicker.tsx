import { useEffect, useState } from "react";
import { useStore } from "../store";

function joinDir(parent: string, name: string): string {
  if (parent === "/") return `/${name}`;
  return parent.endsWith("/") ? `${parent}${name}` : `${parent}/${name}`;
}

/** 브라우저용 폴더 탐색기. Electron에서는 네이티브 창을 쓰고 이 컴포넌트는 안 연다.
 *  onSelect가 있으면 워크스페이스를 바로 열지 않고 경로만 넘긴다(온보딩용). */
export function FolderPicker({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect?: (dir: string) => void;
}) {
  const browse = useStore((s) => s.browse);
  const listBrowse = useStore((s) => s.listBrowse);
  const clearBrowse = useStore((s) => s.clearBrowse);
  const openWorkspace = useStore((s) => s.openWorkspace);
  const notice = useStore((s) => s.notice);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    if (!open) {
      clearBrowse();
      return;
    }
    listBrowse();
  }, [open]);

  useEffect(() => {
    if (browse?.path) setTyped(browse.path);
  }, [browse?.path]);

  if (!open) return null;

  const confirm = (dir: string) => {
    const d = dir.trim();
    if (!d) return;
    if (onSelect) {
      onSelect(d);
      onClose();
      return;
    }
    openWorkspace(d, false);
  };

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog folder-picker"
        role="dialog"
        aria-modal="true"
        aria-label="폴더 열기"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>폴더 열기</h2>
        <div className="folder-path-row">
          <button
            className="secondary"
            type="button"
            disabled={!browse?.parent}
            onClick={() => browse?.parent && listBrowse(browse.parent)}
          >
            위로
          </button>
          <input
            value={typed}
            aria-label="폴더 경로"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) listBrowse(typed.trim());
              if (e.key === "Escape") onClose();
            }}
          />
        </div>
        <ul className="folder-list">
          {!browse && <li className="w-state">불러오는 중…</li>}
          {browse?.error && <li className="w-state w-error" role="alert">{browse.error}</li>}
          {browse?.entries.map((e) => (
            <li key={e.name}>
              <button type="button" className="folder-item" onClick={() => listBrowse(joinDir(browse.path, e.name))}>
                {e.name}/
              </button>
            </li>
          ))}
          {browse && !browse.error && browse.entries.length === 0 && <li className="w-state">하위 폴더 없음</li>}
        </ul>
        {!onSelect && notice && <small className="bad" role="alert">{notice.message}</small>}
        <div className="row">
          <button type="button" className="secondary" onClick={onClose}>
            취소
          </button>
          <button type="button" disabled={!typed.trim()} onClick={() => confirm(typed)}>
            이 폴더 열기
          </button>
        </div>
      </div>
    </div>
  );
}
