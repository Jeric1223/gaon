import { MessageSquareText } from "lucide-react";
import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

/** PR 리뷰 코멘트를 골라 채팅 입력창에 채운다. 남이 쓴 글이라 글자 그대로만 그리고, 보내지 않는다. */
export function PrComments({ workspaceId }: { workspaceId: string }) {
  const box = useStore((s) => s.reviewBox[workspaceId]);
  const open = useStore((s) => s.openReviews);
  const pick = useStore((s) => s.pickReview);
  const fill = useStore((s) => s.fillReviews);
  const close = useStore((s) => s.closeReviews);
  const result = box?.result;
  return (
    <div className="git-push">
      <Button size="sm" variant="outline" onClick={open}>
        <MessageSquareText className="size-3.5" />
        리뷰 코멘트
      </Button>
      {box && (
        <Dialog open onOpenChange={(o) => !o && close()}>
          <DialogContent aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>리뷰 코멘트{result ? ` — PR #${result.number}` : ""}</DialogTitle>
            </DialogHeader>
            {box.loading && <p className="text-sm text-muted-foreground">읽는 중…</p>}
            {result && !result.comments.length && <p className="text-sm text-muted-foreground">리뷰 코멘트가 없습니다.</p>}
            {result && !!result.comments.length && (
              <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
                {result.comments.map((c) => (
                  <li key={c.id}>
                    <label className="flex gap-2 text-sm">
                      <input type="checkbox" className="mt-1 shrink-0" checked={box.picked.includes(c.id)} onChange={() => pick(c.id)} />
                      <span className="min-w-0">
                        <span className="block text-xs break-all text-muted-foreground">
                          {c.author}
                          {c.path && ` · ${c.path}${c.line ? `:${c.line}` : ""}`}
                          {c.clipped && " · 길어서 잘랐습니다"}
                        </span>
                        <span className="line-clamp-4 break-words whitespace-pre-wrap">{c.body}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {result?.more && <p className="text-xs text-muted-foreground">코멘트가 많아 일부만 읽었습니다. 나머지는 PR 페이지에서 보세요.</p>}
            {box.error && <p className="git-commit-error text-sm" role="alert">{box.error}</p>}
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={close}>닫기</Button>
              {!!result?.comments.length && (
                <Button size="sm" disabled={!box.picked.length} onClick={fill}>
                  입력창에 채우기
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
