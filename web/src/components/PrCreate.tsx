import { GitPullRequestArrow, LoaderCircle } from "lucide-react";
import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

/** "PR 만들기"를 누르면 초안을 받아 고치게 하고, 창의 버튼을 눌러야 만든다. */
export function PrCreate({ workspaceId }: { workspaceId: string }) {
  const box = useStore((s) => s.prBox[workspaceId]);
  const open = useStore((s) => s.openPr);
  const edit = useStore((s) => s.editPr);
  const create = useStore((s) => s.createPr);
  const close = useStore((s) => s.closePr);
  const form = box?.form;
  const creating = !!box?.creating;
  return (
    <div className="git-push">
      <Button size="sm" variant="outline" onClick={open}>
        <GitPullRequestArrow className="size-3.5" />
        PR 만들기
      </Button>
      {box?.url && (
        <p role="status">
          PR을 만들었습니다: <a className="underline" href={box.url} target="_blank" rel="noreferrer noopener">{box.url}</a>
        </p>
      )}
      {box && !box.url && (
        <Dialog open onOpenChange={(o) => !o && !creating && close()}>
          <DialogContent aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>PR 만들기</DialogTitle>
            </DialogHeader>
            {box.loading && <p className="text-sm text-muted-foreground">초안을 만드는 중…</p>}
            {form && (
              <form id="pr-create" className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); create(); }}>
                <p className="text-xs text-muted-foreground">
                  {form.branch} → {form.base} · {form.ai ? "AI가 쓴 초안입니다. 확인하고 고치세요." : "커밋과 파일 목록으로 만든 초안입니다."}
                </p>
                <Input aria-label="PR 제목" value={form.title} disabled={creating} onChange={(e) => edit({ title: e.target.value })} />
                <Textarea aria-label="PR 본문" className="max-h-60 min-h-32" value={form.body} disabled={creating} onChange={(e) => edit({ body: e.target.value })} />
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={!!box.draft} disabled={creating} onChange={(e) => edit({ draft: e.target.checked })} />
                  초안(draft) PR로 만들기
                </label>
              </form>
            )}
            {box.error && <p className="git-commit-error text-sm" role="alert">{box.error}</p>}
            <DialogFooter>
              <Button variant="ghost" size="sm" disabled={creating} onClick={close}>{form ? "취소" : "닫기"}</Button>
              {form && (
                <Button type="submit" form="pr-create" size="sm" disabled={creating || !form.title.trim()}>
                  {creating && <LoaderCircle className="size-3.5 animate-spin" />}
                  {creating ? "만드는 중…" : "만들기"}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
