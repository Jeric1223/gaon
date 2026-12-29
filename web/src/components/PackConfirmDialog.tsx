import type { PackDiff } from "../../../shared/protocol";
import { useShallow } from "zustand/react/shallow";
import { activeConfirm, useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

const LABELS: Record<keyof PackDiff, string> = {
  id: "팩 id — 비밀값을 찾는 이름이 바뀝니다",
  mcp: "MCP 서버 — 실행할 프로그램이나 도구 등급",
  guard: "승인 가드 — 주문을 막는 규칙",
  secrets: "요구하는 비밀값(이름)",
  network: "외부 서버 접속 — 이 팩의 화면이 읽은 데이터를 이 서버로 보낼 수 있습니다",
  widgets: "위젯이 부를 수 있는 도구",
  records: "정기 기록 — 주기적으로 자동 조회할 도구",
};

const show = (v: unknown) => (v === undefined ? "(없음)" : JSON.stringify(v, null, 2));

/** 팩 파일이 바뀌었는데 승인이 필요한 부분(MCP·가드 등)이 달라졌을 때 묻는다. 신뢰된 클릭만 승인으로 인정한다. */
export function PackConfirmDialog() {
  const confirm = useStore(useShallow(activeConfirm));
  const { trustPack, dismissPackConfirm } = useStore();
  if (!confirm) return null;
  const { diff, packId, fresh } = confirm;
  const click = (fn: () => void) => (e: React.MouseEvent) => {
    if (!e.nativeEvent.isTrusted) return;
    fn();
  };

  // Esc·바깥 누르기는 "지금은 안 함"과 같다(이전 설정을 계속 쓴다).
  return (
    <Dialog open onOpenChange={(o) => !o && dismissPackConfirm(packId)}>
      <DialogContent initialFocus="cancel" showCloseButton={false} scrollable className="sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>{fresh ? "새 팩 추가 확인" : "팩 변경 확인"}</DialogTitle>
          <DialogDescription>
            {fresh
              ? <>이 워크스페이스에 팩 <b>{fresh}</b>을 더합니다. 승인하기 전에는 화면과 스킬이 반영되지 않습니다.</>
              : <>이 워크스페이스의 팩 {packId && <b>{packId}</b>}의 파일에서 다음이 바뀌었습니다. 승인하기 전에는 이전 설정을 계속 씁니다.</>}
          </DialogDescription>
        </DialogHeader>
        {(Object.keys(diff) as (keyof PackDiff)[]).filter((k) => !(fresh && k === "id")).map((k) => (
          <section key={k} className="pack-diff">
            <h3>{LABELS[k]}</h3>
            <div className="pack-diff-cols">
              <div><span>이전</span><pre>{show(diff[k]!.before)}</pre></div>
              <div><span>변경 후</span><pre>{show(diff[k]!.after)}</pre></div>
            </div>
          </section>
        ))}
        {diff.mcp && <p>승인하면 이 워크스페이스의 열린 채팅이 닫히고 새 설정으로 다시 열립니다.</p>}
        <DialogFooter>
          <Button variant="outline" data-dialog-cancel onClick={click(() => dismissPackConfirm(packId))}>지금은 안 함</Button>
          <Button onClick={click(trustPack)}>승인하고 적용</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
