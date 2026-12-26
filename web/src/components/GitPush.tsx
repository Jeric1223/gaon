import { useState } from "react";
import { ArrowUpFromLine, LoaderCircle } from "lucide-react";
import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

/** 서버와 같은 기준(server/git/ship.ts). 서버가 다시 확인한다. */
const isMain = (branch: string) => /^(main|master)$/i.test(branch);

export function GitPush({ workspaceId, branch, behind }: { workspaceId: string; branch: string; behind?: number }) {
  const push = useStore((s) => s.push);
  const box = useStore((s) => s.pushBox[workspaceId]);
  /** 확인 창에 보인 가지. 창을 띄운 뒤 가지가 바뀌면 서버가 거부한다. */
  const [confirming, setConfirming] = useState<string | null>(null);
  // 성공은 그 가지를 보고 있을 때만. 실패는 그사이 가지가 바뀌어 거부된 경우도 있어 가지가 달라도 보여 준다.
  const done = box && box.branch === branch ? box.done : undefined;
  const error = box?.error && (
    <p className="git-commit-error" role="alert">
      {box.branch !== branch && `${box.branch} push: `}
      {box.error}
    </p>
  );
  if (!branch)
    return (
      <div className="git-push">
        <p className="text-muted-foreground">분리된 HEAD에서는 push할 수 없습니다. 가지를 만든 뒤에 push하세요.</p>
        {error}
      </div>
    );
  return (
    <div className="git-push">
      <Button size="sm" variant="outline" disabled={!!box?.busy} onClick={() => (isMain(branch) ? setConfirming(branch) : push(branch))}>
        {box?.busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <ArrowUpFromLine className="size-3.5" />}
        {box?.busy ? "push 중…" : "Push"}
      </Button>
      {!!behind && <p role="note">원격이 커밋 {behind}개 앞서 있습니다. 터미널에서 git pull --rebase로 받은 뒤 Push하세요.</p>}
      {done && (
        <p role="status">
          {done.remote}/{branch}에 push했습니다.
          {done.upstreamSet && " upstream을 만들었습니다."}
          {done.upstream && ` upstream(${done.upstream})은 그대로입니다.`}
        </p>
      )}
      {error}
      {confirming !== null && (
        <Dialog open onOpenChange={(open) => !open && setConfirming(null)}>
          <DialogContent aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{confirming}에 push할까요?</DialogTitle>
            </DialogHeader>
            <p className="text-sm">원격의 {confirming} 가지가 바로 바뀝니다.</p>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>취소</Button>
              <Button size="sm" onClick={() => { push(confirming, confirming); setConfirming(null); }}>{confirming}에 push</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
