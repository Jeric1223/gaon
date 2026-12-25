import { Undo2 } from "lucide-react";
import { createContext, useContext } from "react";
import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

const LABEL = "이 메시지 전으로 파일 되돌리기";
const NO_CHECKPOINT = "이 메시지에는 되돌릴 기준이 없습니다(명령이거나, 답이 시작되기 전에 끝난 글)";

/** 버튼이 속한 채팅과 채팅 전체를 막는 이유. 메시지 목록을 다시 그리지 않고 버튼만 바뀐다. */
export const RewindContext = createContext<{ workspaceId: string; chatId: string; blocked: string | null } | null>(null);

/** 내 메시지의 버튼. 쓸 수 없어도 남겨 두고, 누르면 이유를 보여 준다. */
export function RewindButton({ uuid }: { uuid?: string }) {
  const chat = useContext(RewindContext);
  const open = useStore((s) => s.openRewind);
  if (!chat) return null;
  const reason = chat.blocked ?? (uuid ? null : NO_CHECKPOINT);
  return (
    <Button variant="ghost-muted" size="icon-xs" className="msg-rewind" aria-label={LABEL} aria-disabled={!!reason} title={reason ?? LABEL} onClick={() => open(chat.workspaceId, chat.chatId, uuid ?? "", reason ?? undefined)}>
      <Undo2 />
    </Button>
  );
}

/** 바뀔 파일을 먼저 보여 주고, "되돌리기"를 눌러야 실행한다. */
export function RewindDialog() {
  const rewind = useStore((s) => s.rewind);
  const apply = useStore((s) => s.applyRewind);
  const close = useStore((s) => s.closeRewind);
  if (!rewind) return null;
  const { result, applying } = rewind;
  const canApply = result?.state === "preview" && result.files.length > 0;
  return (
    <Dialog open onOpenChange={(open) => !open && !applying && close()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{LABEL}</DialogTitle>
        </DialogHeader>
        {!result && <p className="text-sm text-muted-foreground">바뀔 파일을 확인하는 중…</p>}
        {result?.state === "error" && <p className="text-sm" role="alert">{result.message}</p>}
        {result?.state === "done" && (
          <div role="status" className="flex flex-col gap-1">
            <p className="text-sm">{result.none ? "되돌린 파일이 없습니다." : "파일을 되돌렸습니다."}</p>
            {result.skipped > 0 && (
              <p className="text-sm text-status-warning">파일 {result.skipped}개는 되돌리지 못하고 건너뛰었습니다. 링크이거나 고칠 수 없는 파일일 수 있습니다.</p>
            )}
            {result.files && (
              <ul className="flex max-h-60 flex-col gap-0.5 overflow-y-auto font-mono text-xs" aria-label="건너뛴 파일">
                {result.files.map((f) => (
                  <li key={f} className="break-all">{f}</li>
                ))}
              </ul>
            )}
            {result.unchecked && <p className="text-xs text-status-warning">남은 파일이 있는지는 확인하지 못했습니다. Git 패널에서 확인해 주세요.</p>}
          </div>
        )}
        {result?.state === "preview" && (
          <>
            {result.changed && <p className="text-xs text-status-warning" role="alert">그사이 파일이 바뀌어 실행하지 않았습니다. 다시 확인해 주세요.</p>}
            {result.files.length === 0 ? (
              <p className="text-sm">바뀔 파일이 없습니다.</p>
            ) : (
              <>
                <p className="text-sm">파일 {result.files.length}개가 바뀝니다 · +{result.insertions}줄 −{result.deletions}줄</p>
                <ul className="flex max-h-60 flex-col gap-0.5 overflow-y-auto font-mono text-xs" aria-label="바뀔 파일">
                  {result.files.map((f) => (
                    <li key={f} className="break-all">{f}</li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">대화 내용은 그대로 남습니다.</p>
                {result.terminal && <p className="text-xs text-status-warning">이 폴더에 터미널이 열려 있습니다. 그 안에서 작업 중이면 끝난 뒤에 되돌리세요.</p>}
              </>
            )}
          </>
        )}
        {/* 상태와 상관없이 항상 보인다(바뀔 파일이 없어도). */}
        <p className="text-xs text-status-warning">셸 명령으로 바뀐 파일은 돌아오지 않을 수 있습니다.</p>
        <DialogFooter>
          <Button variant="ghost" size="sm" disabled={applying} onClick={close}>{canApply ? "취소" : "닫기"}</Button>
          {canApply && <Button variant="destructive" size="sm" disabled={applying} onClick={apply}>{applying ? "되돌리는 중…" : "되돌리기"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
