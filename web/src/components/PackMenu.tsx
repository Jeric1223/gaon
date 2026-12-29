import { Package, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { activePacks, useStore } from "../store";

/** 팩 메뉴: 저장해 둔 팩 붙이기 / 새 팩 만들기 / 내 팩으로 저장. 탭 줄 오른쪽과 왼쪽 레일(rail)에 둔다. */
export function PackMenu({ rail = false }: { rail?: boolean }) {
  const { packs, attachPack, createPack, sharePack, openToolChoice, openBundle, activeWorkspace, pendingTools } = useStore();
  const waiting = (activeWorkspace && pendingTools[activeWorkspace]) || [];
  const attached = useStore(activePacks);
  const [name, setName] = useState<string | null>(null);
  const attachable = packs.filter((p) => !attached.some((a) => a.id === p.id));
  const unsaved = attached.filter((a) => !packs.some((p) => p.id === a.id));
  const submit = () => {
    if (!name?.trim()) return;
    createPack(name.trim());
    setName(null);
  };
  if (name !== null && rail) {
    return (
      <Dialog open onOpenChange={(o) => !o && setName(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>새 팩 만들기</DialogTitle>
          </DialogHeader>
          <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <Input autoFocus placeholder="팩 이름 (예: 부동산 관리)" value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" disabled={!name.trim()}>만들기</Button>
          </form>
        </DialogContent>
      </Dialog>
    );
  }
  if (name !== null) {
    return (
      <form
        className="flex shrink-0 items-center gap-1"
        onSubmit={(e) => { e.preventDefault(); submit(); }}
      >
        <Input autoFocus density="compact" className="w-40" placeholder="팩 이름 (예: 부동산 관리)" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setName(null)} />
        <Button type="submit" size="xs" disabled={!name.trim()}>만들기</Button>
      </form>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {rail ? (
          <Button variant="muted-field-icon" size="icon-sm" tooltip="팩 붙이기 · 만들기 · 저장" aria-label="팩">
            <Package size={16} />
          </Button>
        ) : (
          <Button variant="ghost-muted" size="sm" className="shrink-0 gap-1" tooltip="팩 붙이기 · 만들기 · 저장">
            <Package className="size-3.5" />
            팩
            <Plus className="size-3.5" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={rail ? "start" : "end"} side={rail ? "right" : "bottom"} className="w-64">
        <DropdownMenuLabel>이 폴더에 팩 붙이기</DropdownMenuLabel>
        {attachable.length === 0 && <DropdownMenuItem disabled>붙일 수 있는 저장된 팩이 없습니다</DropdownMenuItem>}
        {attachable.map((p) => (
          <DropdownMenuItem key={p.id} title={p.description} onSelect={() => attachPack(p.id)}>{p.name}</DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setName("")}>＋ 새 팩 만들기</DropdownMenuItem>
        {waiting.length > 0 && <DropdownMenuSeparator />}
        {waiting.map((t) => (
          <DropdownMenuItem key={t.id} title="넣을 팩을 고릅니다" onSelect={() => openToolChoice(t.id)}>{t.title} — 팩 고르기</DropdownMenuItem>
        ))}
        {attached.length > 0 && <DropdownMenuSeparator />}
        {attached.length > 0 && <DropdownMenuItem title="이 폴더의 도구를 골라 다른 폴더에서도 쓸 새 팩으로 저장합니다" onSelect={openBundle}>묶어서 저장</DropdownMenuItem>}
        {unsaved.length > 0 && <DropdownMenuSeparator />}
        {unsaved.map((a) => (
          <DropdownMenuItem key={a.id} title="저장하면 다른 폴더에서도 붙일 수 있습니다" onSelect={() => sharePack(a.id)}>{a.manifest.name} — 내 팩으로 저장</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
