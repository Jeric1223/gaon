import { useEffect } from "react";
import type { Widget } from "../../../shared/pack";
import { useStore } from "../store";

export function Files({ widget }: { widget: Extract<Widget, { type: "files" }> }) {
  const entry = useStore((s) => s.files[widget.dir]);
  const listFiles = useStore((s) => s.listFiles);
  const workspaceDir = useStore((s) => s.workspaceDir);
  useEffect(() => {
    listFiles(widget.dir);
  }, [widget.dir, workspaceDir]);
  if (!entry) return <div className="w-state">불러오는 중…</div>;
  if (entry.error) return <div className="w-state w-error">읽기 실패: {entry.error}</div>;
  if (entry.names.length === 0) return <div className="w-state">파일 없음</div>;
  return <ul className="w-files">{entry.names.map((n) => <li key={n}>{n}</li>)}</ul>;
}
