import { Check, ExternalLink } from "lucide-react";
import { useState } from "react";
import type { PackManifest } from "../../../shared/pack";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FolderPicker } from "../components/FolderPicker";
import { hasNativeFolderPicker, pickFolderNative } from "../pickFolder";
import { safeHttpsUrl } from "../safeUrl";
import { secretsOf, useStore } from "../store";

type Step = PackManifest["onboarding"][number];

/** onSkip: 비밀값 단계에서 "나중에 하기"를 눌렀을 때. */
export function Onboarding({ pack, packId, step, onSkip }: { pack: PackManifest | null; packId?: string; step: Step; onSkip?: () => void }) {
  const s = useStore();
  const [dir, setDir] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [pickerOpen, setPickerOpen] = useState(false);

  const browse = async () => {
    if (hasNativeFolderPicker()) {
      const picked = await pickFolderNative();
      if (picked) setDir(picked);
      return;
    }
    setPickerOpen(true);
  };

  if (step === "harness") {
    return (
      <div className="step">
        <h2 className="text-lg font-semibold tracking-tight">에이전트 선택</h2>
        {s.harnesses.map((h) => (
          <label key={h.id} className="row">
            <input type="radio" name="harness" disabled={!h.installed} checked={s.harness === h.id} onChange={() => s.chooseHarness(h.id)} />
            <span>{h.label}</span>
            {!h.installed && <small>설치 필요: <code>{h.installHint}</code></small>}
            {h.installed && <small>설치됨 (로그인이 필요하면 <code>{h.loginCommand}</code>)</small>}
          </label>
        ))}
      </div>
    );
  }
  if (step === "workspace") {
    return (
      <div className="step">
        <h2 className="text-lg font-semibold tracking-tight">워크스페이스</h2>
        <div className="row">
          <Input className="flex-1" placeholder="폴더 절대 경로" value={dir} onChange={(e) => setDir(e.target.value)} />
          <Button type="button" variant="outline" onClick={() => void browse()}>찾아보기</Button>
        </div>
        <div className="row">
          <Button disabled={!dir} onClick={() => s.openWorkspace(dir)}>폴더 열기</Button>
          {s.packs.map((p) => (
            <Button key={p.id} variant="outline" disabled={!dir} onClick={() => s.openWorkspace(dir, p.id)}>{p.name} 템플릿으로 새로 만들기(빈 폴더)</Button>
          ))}
        </div>
        <FolderPicker open={pickerOpen} onClose={() => setPickerOpen(false)} onSelect={setDir} />
      </div>
    );
  }
  const names = pack?.secrets ?? [];
  return (
    <div className="step flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold tracking-tight">{pack?.name ?? "팩"} 연결 키</h2>
        <p className="text-sm text-muted-foreground">
          이 팩이 외부 서비스에서 데이터를 가져오려면 키가 필요합니다. 입력한 값은 이 컴퓨터에만 저장됩니다.
        </p>
      </div>
      {names.map((name) => {
        const help = pack?.secretHelp?.[name];
        const link = safeHttpsUrl(help?.url);
        return (
          <div key={name} className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={`secret-${name}`}>{help?.label ?? name}</Label>
              {link && (
                <a
                  href={link.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  키 발급받기 ({link.host})
                  <ExternalLink className="size-3.5" />
                </a>
              )}
            </div>
            {help?.hint && <p className="text-xs text-muted-foreground">{help.hint}</p>}
            {secretsOf(s, packId ?? "").includes(name) ? (
              <span className="inline-flex items-center gap-1 text-sm text-foreground">
                <Check className="size-4" />
                저장됨
              </span>
            ) : (
              <div className="flex gap-2">
                <Input
                  id={`secret-${name}`}
                  className="flex-1"
                  type="password"
                  autoComplete="off"
                  value={values[name] ?? ""}
                  onChange={(e) => setValues({ ...values, [name]: e.target.value })}
                />
                <Button
                  disabled={!values[name]}
                  onClick={() => {
                    s.setSecret(name, values[name]!, packId ?? "");
                    setValues({ ...values, [name]: "" });
                  }}
                >
                  저장
                </Button>
              </div>
            )}
          </div>
        );
      })}
      <div className="flex flex-col items-start gap-1.5">
        <Button variant="outline" onClick={onSkip}>나중에 하기</Button>
        <p className="text-xs text-muted-foreground">건너뛰면 채팅만 쓸 수 있습니다. 나중에 왼쪽 사이드바의 설정(⌘,) → 비밀값에서 넣을 수 있고, 조회·주문 도구는 키를 넣은 뒤 새 채팅부터 켜집니다.</p>
      </div>
    </div>
  );
}
