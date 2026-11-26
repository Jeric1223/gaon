import { useEffect, type ReactNode } from "react";
import type { SourceData } from "../../../shared/protocol";
import { useStore } from "../store";

/** 소스를 요청하고 로딩·오류·데이터 없음을 처리한다. 데이터가 있을 때만 render가 호출된다. */
export function Source({ source, render }: { source: string; render: (d: SourceData) => ReactNode }) {
  const entry = useStore((s) => s.data[source]);
  const getData = useStore((s) => s.getData);
  const workspaceDir = useStore((s) => s.workspaceDir);
  useEffect(() => {
    getData(source);
  }, [source, workspaceDir]);
  if (!entry) return <div className="w-state">불러오는 중…</div>;
  if (entry.error) return <div className="w-state w-error">읽기 실패: {entry.error}</div>;
  if (!entry.data) return <div className="w-state">데이터 없음</div>;
  return <>{render(entry.data)}</>;
}
