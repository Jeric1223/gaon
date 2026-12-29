import { useState } from "react";
import type { BundleItem, BundlePreview } from "../../../shared/protocol";
import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";

const KINDS: [BundleItem["kind"], string][] = [["screen", "화면"], ["skill", "스킬"], ["script", "스크립트"], ["doc", "문서"]];

/** 붙은 팩의 도구를 골라 새 내 팩으로 저장한다. 고르기 → 저장 전 확인 → 끝. */
export function BundleDialog() {
  const bundle = useStore((s) => s.bundle);
  return bundle ? <Bundle key={bundle.workspaceId} /> : null;
}

function Bundle() {
  const { bundle, previewBundle, saveBundle, backBundle, closeBundle } = useStore();
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  if (!bundle) return null;
  const { items, preview, error, saved, busy } = bundle;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <Dialog open onOpenChange={(o) => !o && closeBundle()}>
      <DialogContent showCloseButton={false} className="max-h-[85vh] overflow-y-auto">
        {saved ? (
          <>
            <DialogHeader>
              <DialogTitle>'{saved}'을 저장했습니다</DialogTitle>
              <DialogDescription>다른 폴더의 팩 메뉴에서 붙일 수 있습니다. 이 폴더의 도구는 그대로입니다.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={closeBundle}>확인</Button>
            </DialogFooter>
          </>
        ) : preview ? (
          <Confirm key={preview.fingerprint} preview={preview} error={error} busy={busy} onBack={backBundle} onCancel={closeBundle} onSave={(confirmed) => saveBundle(name, picked, confirmed)} />
        ) : (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (name.trim() && picked.length && !busy) previewBundle(name.trim(), picked); }}>
            <DialogHeader>
              <DialogTitle>도구 묶어서 저장</DialogTitle>
              <DialogDescription>담을 도구를 고르세요. 화면에 필요한 파일은 함께 담깁니다. 비밀값은 저장하지 않습니다.</DialogDescription>
            </DialogHeader>
            <Input autoFocus aria-label="묶음 이름" placeholder="이름 (예: 파서 도구)" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            {!items ? (
              !error && <p className="text-sm text-muted-foreground">목록을 읽는 중…</p>
            ) : items.length === 0 ? (
              <p className="text-sm text-muted-foreground">묶을 도구가 없습니다.</p>
            ) : (
              KINDS.filter(([kind]) => items.some((i) => i.kind === kind)).map(([kind, label]) => (
                <fieldset key={kind} className="flex flex-col gap-1 text-sm">
                  <legend className="text-xs font-medium text-muted-foreground">{label}</legend>
                  {items.filter((i) => i.kind === kind).map((i) => (
                    <label key={i.id} className="flex items-center gap-2">
                      <input type="checkbox" data-item={i.id} checked={picked.includes(i.id)} onChange={() => toggle(i.id)} />
                      <span className="min-w-0 truncate">{i.name}</span>
                      <span className="shrink-0 text-2xs text-muted-foreground">{i.pack}</span>
                    </label>
                  ))}
                </fieldset>
              ))
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeBundle}>취소</Button>
              <Button type="submit" disabled={!name.trim() || !picked.length || busy}>다음</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section className="text-sm">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className="break-all">{items.map((i) => <li key={i}>{i}</li>)}</ul>
    </section>
  );
}

/** commit 도구와 실행될 명령은 팩 마법사처럼 하나씩 체크해야 저장된다. */
function Confirm({ preview, error, busy, onBack, onCancel, onSave }: { preview: BundlePreview; error?: string; busy?: boolean; onBack(): void; onCancel(): void; onSave(confirmed: { commitTools: string[]; commands: string[] }): void }) {
  const risks = [...preview.commitTools.map((t) => `commit 도구: ${t}`), ...preview.commands.map((c) => `실행 command: ${c}`)];
  const [checked, setChecked] = useState<string[]>([]);
  const toggle = (k: string) => setChecked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  return (
    <>
      <DialogHeader>
        <DialogTitle>저장 전 확인</DialogTitle>
        <DialogDescription>이 묶음을 붙인 폴더에서 일어날 수 있는 일입니다.</DialogDescription>
      </DialogHeader>
      <List title="외부 네트워크" items={preview.network === "any" ? ["모든 https 주소"] : (preview.network ?? [])} />
      <List title="스크립트 파일" items={preview.scripts} />
      <List title="함께 가지 않는 것" items={preview.notices} />
      {risks.length > 0 && (
        <section className="flex flex-col gap-1 text-sm">
          <h3 className="text-xs font-medium text-destructive">내 컴퓨터에서 실행되거나 주문을 낼 수 있습니다. 하나씩 확인하세요</h3>
          {risks.map((k) => (
            <label key={k} className="flex items-start gap-2 break-all">
              <input type="checkbox" data-risk checked={checked.includes(k)} onChange={() => toggle(k)} />
              {k}
            </label>
          ))}
        </section>
      )}
      {!risks.length && !preview.network && <p className="text-sm text-muted-foreground">외부 네트워크, MCP 명령, commit 도구는 없습니다.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>취소</Button>
        <Button variant="outline" onClick={onBack}>뒤로</Button>
        <Button disabled={checked.length !== risks.length || busy} onClick={(e) => e.nativeEvent.isTrusted && onSave({ commitTools: preview.commitTools, commands: preview.commands })}>저장</Button>
      </DialogFooter>
    </>
  );
}
