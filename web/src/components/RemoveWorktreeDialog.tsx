import { useEffect, useState } from "react";
import { usePanes } from "../panes/store";
import { useStore } from "../store";
import { useTerminals } from "../terminal/store";
import { worktreeBlock, worktreeTabs } from "../worktreeRemove";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

/** 사이드바에서 고른 worktree 하나를 지우는 확인 창. 열린 탭은 서버가 지울 수 있다고 본 뒤에 닫는다. */
export function RemoveWorktreeDialog({ workspaceId, name, title, onClose }: { workspaceId: string; name: string; title: string; onClose(): void }) {
  const state = useStore();
  const activity = useTerminals((s) => s.activity);
  const layout = usePanes((s) => s.layouts[workspaceId]);
  const [sent, setSent] = useState(false);
  useEffect(() => state.loadWorktrees(workspaceId), [workspaceId]);
  const { chats, files } = worktreeTabs(state, layout, workspaceId, name);
  const tabs = chats.length + files.length;
  const block = worktreeBlock(state, activity, workspaceId, name);
  const answer = state.worktrees[workspaceId];
  const refused = sent && answer?.failed === name ? answer.error : undefined;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>worktree 삭제: {title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          폴더만 지웁니다. 가지(gaon/{name})와 커밋은 남습니다. .env·node_modules처럼 git이 무시하는 파일은 폴더와 함께 지워집니다.
        </p>
        {tabs > 0 && <p className="text-sm">이 worktree의 탭 {tabs}개가 열려 있습니다. 지우려면 함께 닫아야 합니다.</p>}
        {(block ?? refused) && <p className="text-sm text-destructive" role="alert">{block ?? refused}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>취소</Button>
          <Button
            variant="destructive"
            disabled={!!block}
            onClick={() => {
              setSent(true);
              state.removeWorktree(name, workspaceId);
            }}
          >
            {tabs > 0 ? "탭을 닫고 삭제" : "삭제"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
