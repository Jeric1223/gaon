import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

export type DiscardAsk = { workspaceId: string; path: string; hunk: number; rev: string; kind: "hunk" | "newFile" | "deleted" };

export const DISCARD_LABEL = { hunk: "이 덩어리 버리기", newFile: "파일 삭제", deleted: "파일 되살리기" } as const;

const TEXT = {
  hunk: { title: "이 덩어리를 버릴까요?", body: "고른 덩어리의 줄을 마지막 커밋 내용으로 되돌립니다. 버린 내용은 다시 살릴 수 없습니다.", ok: "버리기" },
  newFile: { title: "파일을 삭제할까요?", body: "커밋한 적 없는 새 파일이라 버리면 파일 삭제입니다. 다시 살릴 수 없습니다.", ok: "파일 삭제" },
  deleted: { title: "삭제한 파일을 되살릴까요?", body: "마지막 커밋의 내용으로 파일을 다시 만듭니다.", ok: "되살리기" },
} as const;

export function DiscardConfirm({ ask, onCancel, onConfirm }: { ask: DiscardAsk; onCancel: () => void; onConfirm: () => void }) {
  const text = TEXT[ask.kind];
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{text.title}</DialogTitle>
        </DialogHeader>
        <p className="font-mono text-xs break-all">{ask.path}</p>
        <p className="text-sm text-muted-foreground">{text.body}</p>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onCancel}>취소</Button>
          <Button variant="destructive" size="sm" onClick={onConfirm}>{text.ok}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
