import { useEffect, useState } from "react";
import { TEXT_MAX } from "../../../shared/handoff";
import { useStore } from "../store";
import { projectChoices, projectKey, useHandoff, type HandoffBox } from "../handoff";
import { useWebApps } from "../webApps";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Textarea } from "./ui/textarea";

export function HandoffDialog() {
  const box = useHandoff((s) => s.box);
  return box ? <Box key={`${box.guestId}:${box.item.at}`} box={box} /> : null;
}

function Box({ box }: { box: HandoffBox }) {
  const { busy, error, edit, widen, close, deliver } = useHandoff();
  const workspaces = useStore((s) => s.workspaces);
  const activeWorkspace = useStore((s) => s.activeWorkspace);
  const claude = useStore((s) => !!s.harnesses.find((h) => h.id === "claude")?.installed);
  const remembered = useWebApps((s) => s.projects[projectKey(box)]);
  const choices = projectChoices({ workspaces, activeWorkspace }, remembered);
  const [picked, setPicked] = useState(() => choices[0]?.id ?? "");
  // 고른 워크스페이스가 닫혔으면 다른 것을 대신 고르지 않고 다시 고르게 한다.
  const open = choices.some((w) => w.id === picked);
  useEffect(() => {
    if (!picked && choices[0]) setPicked(choices[0].id);
  }, [picked, choices.length]);
  const empty = !box.body.trim();
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent aria-describedby={undefined} className="handoff sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>AI에게 맡기기 · {box.appName}</DialogTitle>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-3">
          <p className="truncate text-xs text-muted-foreground">{box.item.url}</p>
          <Textarea className="max-h-60 min-h-32 font-mono text-xs" aria-label="가져온 글" value={box.body} onChange={(e) => edit({ body: e.target.value })} />
          <div className="flex flex-wrap items-center gap-2">
            {box.item.canWiden && (
              <Button type="button" variant="outline" size="sm" disabled={busy || box.edited} tooltip={box.edited ? "글을 고친 뒤에는 넓힐 수 없습니다" : undefined} onClick={() => void widen()}>범위 넓히기</Button>
            )}
            {box.item.cut && <small className="text-muted-foreground">{TEXT_MAX.toLocaleString()}자까지만 가져왔습니다</small>}
          </div>
          <Textarea className="min-h-16" aria-label="하고 싶은 말" placeholder="하고 싶은 말 (예: 원인을 찾아 주세요)" value={box.note} onChange={(e) => edit({ note: e.target.value })} />
          <label className="flex items-center gap-2 text-sm">
            프로젝트
            <select aria-label="프로젝트" className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2" value={open ? picked : ""} onChange={(e) => setPicked(e.target.value)}>
              {!open && <option value="">{choices.length ? "다시 골라 주세요" : "열린 워크스페이스가 없습니다"}</option>}
              {choices.map((w) => (
                <option key={w.id} value={w.id}>{w.dir}</option>
              ))}
            </select>
          </label>
          {!claude && <p className="text-xs text-muted-foreground">목표로 맡기려면 Claude가 설치돼 있어야 합니다.</p>}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={close}>취소</Button>
          <Button type="button" variant="outline" size="sm" disabled={busy || empty} onClick={() => void deliver({ mode: "ask" })}>그냥 묻기</Button>
          <Button type="button" variant="outline" size="sm" disabled={busy || empty || !open} onClick={() => void deliver({ mode: "project", workspaceId: picked })}>프로젝트에서 시작</Button>
          <Button type="button" size="sm" disabled={busy || empty || !open || !claude} onClick={() => void deliver({ mode: "goal", workspaceId: picked })}>목표로 맡기기</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
