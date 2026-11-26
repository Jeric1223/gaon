import { useState, type ReactNode } from "react";
import { ArrowLeft, Bot, KeyRound, Package } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/class-names";
import { activePack, activeSecrets, useStore } from "../store";

// 화면 구성(280px 내비, h2 머리말, 카드 그룹)은 Orca의 settings/navigation·section-layout을 따랐다.
const SECTIONS = [
  { id: "agent", title: "에이전트", icon: Bot },
  { id: "packs", title: "팩", icon: Package },
  { id: "secrets", title: "비밀값", icon: KeyRound },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

export function Settings({ onClose }: { onClose: () => void }) {
  const [active, setActive] = useState<SectionId>("agent");
  return (
    <div className="flex h-full w-full bg-background text-foreground">
      <aside className="flex w-[280px] shrink-0 flex-col border-r border-border">
        <div className="flex h-12 shrink-0 items-center border-b border-border px-3">
          <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-[13px] text-muted-foreground" onClick={onClose}>
            <ArrowLeft className="size-4" />
            앱으로 돌아가기
          </Button>
        </div>
        <nav className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-4">
          <p className="px-3 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">설정</p>
          <div className="space-y-1">
            {SECTIONS.map(({ id, title, icon: Icon }) => (
              <button
                key={id}
                data-slot="settings-nav-item"
                onClick={() => setActive(id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px] outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  id === active ? "bg-accent font-medium text-accent-foreground ring-1 ring-ring/25" : "text-foreground/60 hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{title}</span>
              </button>
            ))}
          </div>
        </nav>
      </aside>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[784px] flex-col gap-6 px-8 pt-6 pb-12">
          {active === "agent" && <AgentSection />}
          {active === "packs" && <PacksSection />}
          {active === "secrets" && <SecretsSection />}
        </div>
      </div>
    </div>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="space-y-6">
      <div className="space-y-2 border-b border-border/60 pb-5">
        <h2 className="text-2xl font-semibold leading-tight">{title}</h2>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="px-1 text-base font-semibold leading-tight">{title}</h3>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/50 px-5 shadow-xs">{children}</div>
    </section>
  );
}

function Row({ label, description, control }: { label: ReactNode; description?: ReactNode; control?: ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2", description ? "py-3" : "py-2")}>
      <div className="min-w-0 grow basis-32 space-y-1">
        <div className="text-sm font-medium">{label}</div>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {control && <div className="max-w-full shrink-0">{control}</div>}
    </div>
  );
}

function AgentSection() {
  const { harnesses, harness, chooseHarness } = useStore();
  return (
    <Section title="에이전트" description="채팅을 맡을 코딩 에이전트를 고릅니다. 설치된 에이전트만 고를 수 있습니다.">
      <Group title="에이전트">
        {harnesses.map((h) => (
          <Row
            key={h.id}
            label={
              <span className="flex items-center gap-2">
                {h.label}
                {h.installed ? <Badge variant="secondary">설치됨</Badge> : <Badge variant="outline">설치 필요</Badge>}
              </span>
            }
            description={h.installed ? `로그인이 필요하면 ${h.loginCommand}` : h.installHint}
            control={
              harness === h.id ? (
                <Badge>사용 중</Badge>
              ) : (
                <Button size="sm" variant="outline" disabled={!h.installed} onClick={() => chooseHarness(h.id)}>
                  사용
                </Button>
              )
            }
          />
        ))}
      </Group>
    </Section>
  );
}

function PacksSection() {
  const { packs, attachPack, activeWorkspace } = useStore();
  const pack = useStore(activePack);
  return (
    <Section title="팩" description="팩은 특정 업무에 맞춘 탭·위젯·스킬 묶음입니다. 지금 연 워크스페이스에 붙이면 그 폴더(.gaon/pack)에 복사됩니다.">
      <Group title="설치된 팩">
        {packs.map((p) => (
          <Row
            key={p.id}
            label={p.name}
            description={p.description}
            control={
              p.id === pack?.id ? <Badge>붙음</Badge>
              : <Button size="sm" variant="outline" disabled={!activeWorkspace || !!pack} onClick={() => attachPack(p.id)}>이 워크스페이스에 붙이기</Button>
            }
          />
        ))}
      </Group>
    </Section>
  );
}

function SecretsSection() {
  const { setSecret } = useStore();
  const pack = useStore(activePack);
  const secretNames = useStore(activeSecrets);
  const [values, setValues] = useState<Record<string, string>>({});
  const names = pack?.secrets ?? [];
  return (
    <Section title="비밀값" description="팩이 쓰는 API 키 등을 저장합니다. 값은 서버에만 저장되고 화면에는 다시 보내지 않습니다.">
      {names.length === 0 ? (
        <p className="px-1 text-sm text-muted-foreground">{pack ? `${pack.name} 팩은 비밀값이 필요 없습니다.` : "팩이 붙은 워크스페이스를 열면 그 팩이 쓰는 비밀값이 여기에 나옵니다."}</p>
      ) : (
        <Group title={`${pack!.name} 팩`}>
          {names.map((name) => (
            <Row
              key={name}
              label={<span className="font-mono text-[13px]">{name}</span>}
              description={secretNames.includes(name) ? "저장됨. 새 값을 넣으면 바꿉니다." : "아직 저장하지 않았습니다."}
              control={
                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setSecret(name, values[name]!);
                    setValues({ ...values, [name]: "" });
                  }}
                >
                  <Input type="password" autoComplete="off" className="h-8 w-56" value={values[name] ?? ""} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
                  <Button size="sm" type="submit" disabled={!values[name]}>저장</Button>
                </form>
              }
            />
          ))}
        </Group>
      )}
    </Section>
  );
}
