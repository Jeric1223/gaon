import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

/** 직접 만든 팩이 둘 이상일 때 도구를 넣을 곳을 고르고, 새 스킬을 언제부터 쓸 수 있는지 알린다. */
export function ToolDialogs() {
  const { toolChoice, toolSkills, placeTool, dismissToolChoice, dismissToolSkills } = useStore();
  if (toolChoice) {
    return (
      <Dialog open onOpenChange={(o) => !o && dismissToolChoice()}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>'{toolChoice.title}'을 어느 팩에 넣을까요?</DialogTitle>
            <DialogDescription>지금 고르지 않아도 남아 있고, 팩 메뉴에서 다시 고를 수 있습니다.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            {toolChoice.packs.map((p) => (
              <Button key={p.id} variant="secondary" onClick={() => placeTool(p.id)}>{p.name}</Button>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={dismissToolChoice}>나중에</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
  if (!toolSkills) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && dismissToolSkills()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>새 스킬: {toolSkills.skills.join(", ")}</DialogTitle>
          <DialogDescription>
            지금 열린 채팅은 아직 모릅니다. {toolSkills.codex ? "Codex 채팅은 .claude의 스킬을 읽지 않습니다. Claude의 새 채팅부터 쓸 수 있습니다." : "새 채팅부터 쓸 수 있습니다."}
            {toolSkills.worktree && " worktree 채팅에서는 새로 열어도 안 보일 수 있습니다."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={dismissToolSkills}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
