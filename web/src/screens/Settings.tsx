import { CHIEF_MODELS, type ChiefModel } from "../../../shared/protocol";
import { Fragment, useState, type ReactNode, useEffect } from "react";
import { ArrowLeft, Bot, Briefcase, CircleCheck, Database, ExternalLink, KeyRound, MessagesSquare, Monitor, Moon, Package, Palette, Plug, Wand2, Smartphone, Wrench, UserRound, Sun } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/class-names";
import type { PackManifest } from "../../../shared/pack";
import type { BotPlatform, BotStatus, PermissionMode, PhoneDevice, ScopedSkill } from "../../../shared/protocol";
import { safeHttpsUrl } from "../safeUrl";
import { GRADIENT_AMOUNT, type ThemePref, useGradientAmount, useGradientPref, useThemePref } from "../theme";
import { activePacks, secretsOf, useStore } from "../store";
import { ruleTarget } from "../rules";
import { useDb } from "../db/store";
import { CHAT_ICON_OPACITY, CHAT_ICON_SIZE, type ChatIcon, useShellUi } from "../shellUi";
import { useChatDefaults } from "../chatDefaults";
import { WorkModeSettings } from "../components/WorkModeSettings";
import { chatHarnesses } from "../harness";
import { PERMISSION_LABEL, SessionControls } from "../components/SessionControls";
import { QrCode } from "../components/QrCode";
import { AppIcon } from "../components/AppIcon";
import { MyThemeSettings } from "../components/MyThemeSettings";
import { Switch } from "@/components/ui/switch";

// 화면 구성(280px 내비, h2 머리말, 카드 그룹)은 Orca의 settings/navigation·section-layout을 따랐다.
const SECTIONS = [
  { id: "agent", title: "에이전트", icon: Bot },
  { id: "appearance", title: "화면", icon: Palette },
  { id: "packs", title: "팩", icon: Package },
  { id: "secrets", title: "비밀값", icon: KeyRound },
  { id: "skills", title: "스킬", icon: Wand2 },
  { id: "mcp", title: "MCP", icon: Plug },
  { id: "database", title: "데이터베이스", icon: Database },
  { id: "chief", title: "비서", icon: Briefcase },
  { id: "account", title: "계정", icon: UserRound },
  { id: "phone", title: "폰", icon: Smartphone },
  { id: "bots", title: "봇", icon: MessagesSquare },
  { id: "troubleshoot", title: "문제 해결", icon: Wrench },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

export function Settings({ onClose, initial = "agent" }: { onClose: () => void; initial?: SectionId }) {
  const [active, setActive] = useState<SectionId>(initial);
  // 앱 화면과 같은 짜임: 물든 틀 위에 탐색, 내용은 떠 있는 패널.
  return (
    <div className="flex h-full w-full [background:var(--frame-fill)] text-foreground">
      <aside className="flex w-[280px] shrink-0 flex-col">
        <div className="flex h-12 shrink-0 items-center px-3">
          <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-sm text-muted-foreground" onClick={onClose}>
            <ArrowLeft className="size-4" />
            앱으로 돌아가기
          </Button>
        </div>
        <nav className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-4">
          <p className="px-3 text-xs font-medium text-muted-foreground">설정</p>
          <div className="space-y-1">
            {SECTIONS.filter(({ id }) => id !== "troubleshoot" || window.gaon?.openLogs).map(({ id, title, icon: Icon }) => (
              <button
                key={id}
                data-slot="settings-nav-item"
                onClick={() => setActive(id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  id === active ? "bg-(--row-active) font-medium text-foreground" : "text-muted-foreground hover:bg-(--row-active) hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{title}</span>
              </button>
            ))}
          </div>
        </nav>
      </aside>
      <div className="my-1.5 mr-1.5 min-w-0 flex-1 overflow-y-auto rounded-(--r-xl) bg-background shadow-(--shadow-panel)">
        <div className="mx-auto flex w-full max-w-[784px] flex-col gap-6 px-8 pt-6 pb-12">
          {active === "agent" && <AgentSection />}
          {active === "appearance" && <AppearanceSection />}
          {active === "packs" && <PacksSection />}
          {active === "secrets" && <SecretsSection />}
          {active === "skills" && <SkillsSection />}
          {active === "mcp" && <McpSection />}
          {active === "database" && <DatabaseSection />}
          {active === "chief" && <ChiefSection />}
          {active === "account" && <AccountSection />}
          {active === "phone" && <PhoneSection />}
          {active === "bots" && <BotsSection />}
          {active === "troubleshoot" && <TroubleshootSection />}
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
      <h3 className="text-base font-semibold leading-tight">{title}</h3>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/50 px-5">{children}</div>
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
    <Section title="에이전트" description="채팅을 맡을 코딩 에이전트를 고릅니다. 설치된 에이전트만 고를 수 있습니다. 새 채팅이 쓸 모델과 권한도 여기서 정합니다.">
      <Group title="새 채팅 기본값">
        {chatHarnesses(harnesses).filter((h) => h.installed).map((h) => <DefaultsRow key={h.id} id={h.id} label={h.label} />)}
      </Group>
      <Group title="작업 모드">
        {chatHarnesses(harnesses).filter((h) => h.installed).map((h) => <ModesRow key={h.id} id={h.id} label={h.label} />)}
      </Group>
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
            description={h.installed ? <>로그인이 필요하면 <code className="font-mono">{h.loginCommand}</code></> : <code className="font-mono">{h.installHint}</code>}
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

const NO_SETTINGS = {};
const CLAUDE_MODES = { models: [], permissionModes: Object.keys(PERMISSION_LABEL) as PermissionMode[] };
const NO_OPTIONS = { models: [], permissionModes: [] };

/** 모델 목록은 CLI가 주므로 이미 열린 그 하네스의 채팅에서 가져온다. */
const useLiveOptions = (id: string) => useStore((s) => Object.values(s.chats).find((c) => (c.harness ?? s.harness) === id && c.options?.models.length)?.options);

function ModesRow({ id, label }: { id: string; label: string }) {
  const live = useLiveOptions(id);
  return <WorkModeSettings harness={id} label={label} models={live?.models ?? NO_OPTIONS.models} />;
}

/** 하네스 하나의 새 채팅 기본값. 모델 목록은 CLI가 주므로 이미 열린 그 하네스의 채팅에서 가져온다. */
function DefaultsRow({ id, label }: { id: string; label: string }) {
  const settings = useChatDefaults((s) => s.byHarness[id]) ?? NO_SETTINGS;
  const setDefaults = useChatDefaults((s) => s.setDefaults);
  const live = useLiveOptions(id);
  const options = live ?? (id === "claude" ? CLAUDE_MODES : NO_OPTIONS);
  return (
    <Row
      label={label}
      description={
        <>
          {id === "claude" ? "새 채팅과 새 Claude 터미널부터" : "새 채팅부터"} 적용됩니다. 이미 열린 채팅은 그대로이고, 채팅마다 입력창 아래에서 따로 바꿀 수 있습니다.
          {!live && " 모델은 이 에이전트의 채팅을 한 번 연 뒤에 고를 수 있습니다."}
        </>
      }
      control={<SessionControls forDefault options={options} settings={settings} onChange={(v) => setDefaults(id, v)} />}
    />
  );
}

const THEMES: { id: ThemePref; label: string; icon: typeof Sun }[] = [
  { id: "light", label: "라이트", icon: Sun },
  { id: "dark", label: "다크", icon: Moon },
  { id: "system", label: "시스템", icon: Monitor },
];

const CHAT_ICON_PLACES: { id: ChatIcon; label: string }[] = [
  { id: "top-left", label: "왼쪽 위" },
  { id: "bottom-right", label: "오른쪽 아래" },
];

/** 미리보기는 1000px 너비 채팅을 이 비율로 줄여 그린다. */
const PREVIEW_SCALE = 0.4;

function Range({ label, slot, range, value, unit, onChange }: { label: string; slot: string; range: { min: number; max: number; step: number }; value: number; unit: string; onChange: (v: number) => void }) {
  return (
    <span className="flex items-center gap-2">
      <input
        type="range"
        data-slot={slot}
        aria-label={label}
        className="w-48 accent-(--gaon)"
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">{value}{unit}</span>
    </span>
  );
}

function ChatIconPreview({ place, size, opacity }: { place: ChatIcon; size: number; opacity: number }) {
  return (
    <div data-slot="chat-icon-preview" aria-hidden className="relative mx-auto my-3 h-64 w-full max-w-[400px] overflow-hidden rounded-lg border border-border bg-background">
      <div className={cn("absolute", place === "top-left" ? "top-2 left-2" : "right-2 bottom-16")} style={{ opacity: opacity / 100 }}>
        <AppIcon size={size * PREVIEW_SCALE} />
      </div>
      <div className="relative space-y-2 p-3">
        <div className="ml-auto h-6 w-2/5 rounded-lg bg-muted" />
        <div className="h-2 w-4/5 rounded-full bg-muted" />
        <div className="h-2 w-3/5 rounded-full bg-muted" />
      </div>
      <div className="absolute inset-x-8 bottom-2 h-12 rounded-lg border border-border bg-card" />
    </div>
  );
}

function SkillsSection() {
  const scopes = useStore((s) => s.skillScopes);
  const connected = useStore((s) => s.connected);
  const workspace = useStore((s) => s.activeWorkspace);
  useEffect(() => useStore.getState().loadSkillScopes(), [connected, workspace]);
  const pending = useStore((s) => s.skillLinks);
  const rows = (list: ScopedSkill[], to: "shared" | "project", action: string) =>
    list.map((s) => (
      <Fragment key={s.name}>
        <Row
          label={s.name}
          description={s.changed ? `원본이 바뀌었습니다. ${s.description}` : s.description}
          control={
            <span className="flex gap-2">
              {s.changed && <Button size="sm" aria-label={`${s.name} 다시 가져오기`} onClick={() => useStore.getState().refreshSkill(s.name)}>다시 가져오기</Button>}
              <Button size="sm" variant="outline" aria-label={`${s.name} ${action}`} onClick={() => useStore.getState().moveSkill(s.name, to)}>{action}</Button>
            </span>
          }
        />
        {pending?.name === s.name && (
          <div data-slot="skill-links" role="alert" className="space-y-2 py-3 text-xs">
            <p>링크가 든 스킬입니다. 아래 원본의 내용을 복사해 모든 곳에서 씁니다. 원본은 그대로 둡니다.</p>
            <ul className="font-mono break-all text-muted-foreground">{pending.links.map((l) => <li key={l}>{l}</li>)}</ul>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => (pending.action === "refresh" ? useStore.getState().refreshSkill(s.name, pending.links) : useStore.getState().moveSkill(s.name, "shared", pending.links))}>복사해서 쓰기</Button>
              <Button size="sm" variant="ghost" onClick={() => useStore.getState().cancelSkillLinks()}>취소</Button>
            </div>
          </div>
        )}
      </Fragment>
    ));
  return (
    <Section title="스킬" description="스킬을 지금 프로젝트에서만 쓸지, 모든 프로젝트와 일반 채팅에서 쓸지 정합니다. 옮기면 스킬 폴더가 이동합니다(링크가 든 스킬은 원본을 복사합니다). 새 채팅부터 적용됩니다.">
      <Group title="모든 곳에서 쓰는 스킬">
        {scopes?.shared.length === 0 && <Row label="아직 없습니다" control={null} />}
        {scopes && rows(scopes.shared, "project", "이 프로젝트만으로")}
      </Group>
      <Group title="지금 프로젝트의 스킬">
        {scopes?.project.length === 0 && <Row label="이 프로젝트에는 스킬이 없습니다" control={null} />}
        {scopes && rows(scopes.project, "shared", "모든 곳에서 쓰기")}
      </Group>
      <p className="text-sm text-muted-foreground">모든 곳의 스킬은 <code>/my:이름</code>으로 부릅니다. 도구 권한이나 명령이 생기는 스킬과 반복 일정이 있는 스킬은 올릴 수 없습니다. 일반 채팅은 파일·셸 도구가 없어 글을 다루는 스킬만 제대로 동작합니다.</p>
    </Section>
  );
}

function McpSection() {
  const servers = useStore((s) => s.userMcp);
  const connected = useStore((s) => s.connected);
  useEffect(() => useStore.getState().loadUserMcp(), [connected]);
  return (
    <Section title="MCP" description="터미널의 claude에 등록한 개인 MCP 서버(사용자 범위) 중 가온의 프로젝트 채팅에서도 쓸 것을 고릅니다. 새 채팅이나 앱을 다시 켠 뒤부터 적용됩니다.">
      <Group title="개인 MCP 서버">
        {servers?.length === 0 && <Row label="등록한 서버가 없습니다" description="터미널에서 claude mcp add -s user 로 등록하면 여기에 보입니다." control={null} />}
        {servers?.map((s) => (
          <Row key={s.name} label={s.name} control={<Switch checked={s.on} onCheckedChange={(on) => useStore.getState().setUserMcp(s.name, on)} aria-label={s.name} />} />
        ))}
      </Group>
      <p className="text-sm text-muted-foreground">켠 서버의 도구는 채팅의 권한 모드를 그대로 따릅니다. "전체 허용"이면 만들기·수정·삭제·주문도 묻지 않고 실행합니다. 승인이 필요한(commit) 도구가 든 팩을 붙인 채팅, 일반 채팅, 믿지 않는 worktree에서는 쓰지 않습니다.</p>
    </Section>
  );
}

function DatabaseSection() {
  const { confirmDanger, setConfirmDanger } = useDb();
  return (
    <Section title="데이터베이스" description="데이터베이스 탭에서 직접 실행하는 쿼리의 설정입니다. 접속은 탭에서 추가하고 고칩니다.">
      <Group title="쿼리 실행">
        <Row
          label="위험한 쿼리 실행 전에 확인"
          description="WHERE 없는 UPDATE·DELETE와 DROP·TRUNCATE를 실행하기 전에 묻습니다. 끄면 바로 실행합니다."
          control={<Switch checked={confirmDanger} onCheckedChange={setConfirmDanger} aria-label="위험한 쿼리 실행 전에 확인" />}
        />
      </Group>
    </Section>
  );
}

function AppearanceSection() {
  const [pref, setPref] = useThemePref();
  const [gradient, setGradient] = useGradientPref();
  const [amount, setAmount] = useGradientAmount();
  const { vimMode, setVimMode, chatIcon, setChatIcon, chatIconSize, setChatIconSize, chatIconOpacity, setChatIconOpacity } = useShellUi();
  return (
    <Section title="화면" description="앱의 밝기를 고릅니다. 시스템을 고르면 macOS 설정을 따라 바뀝니다.">
      <Group title="테마">
        <Row
          label="테마"
          description="이 컴퓨터에만 저장됩니다."
          control={
            <div role="radiogroup" aria-label="테마" className="inline-flex rounded-lg bg-muted p-0.5">
              {THEMES.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  data-slot="theme-option"
                  role="radio"
                  aria-checked={pref === id}
                  onClick={() => setPref(id)}
                  className={cn(
                    "flex h-7 items-center gap-1.5 rounded-md px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    pref === id ? "bg-background font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                  {label}
                </button>
              ))}
            </div>
          }
        />
        <Row
          label="배경 그라데이션"
          description="바깥 틀에 다른 색이 옅게 번집니다. 내 테마를 쓰면 이미지의 두 번째 대표색이 쓰입니다."
          control={<Switch checked={gradient} onCheckedChange={setGradient} aria-label="배경 그라데이션" />}
        />
        {gradient && <Row label="그라데이션 진하기" control={<Range label="그라데이션 진하기" slot="gradient-amount" range={GRADIENT_AMOUNT} value={amount} unit="%" onChange={setAmount} />} />}
      </Group>
      <Group title="내 테마">
        <MyThemeSettings />
      </Group>
      <Group title="채팅 배경">
        <Row
          label="배경에 아이콘 보이기"
          description="지금 쓰는 아이콘을 채팅 뒤에 옅게 깝니다. 내 테마를 켜면 고른 이미지가 보입니다. 이 컴퓨터에만 저장됩니다."
          control={<Switch checked={chatIcon !== "off"} onCheckedChange={(on) => setChatIcon(on ? "bottom-right" : "off")} aria-label="배경에 아이콘 보이기" />}
        />
        {chatIcon !== "off" && (
          <>
            <Row
              label="아이콘 위치"
              control={
                <div role="radiogroup" aria-label="아이콘 위치" className="inline-flex rounded-lg bg-muted p-0.5">
                  {CHAT_ICON_PLACES.map(({ id, label }) => (
                    <button
                      key={id}
                      data-slot="chat-icon-place"
                      role="radio"
                      aria-checked={chatIcon === id}
                      onClick={() => setChatIcon(id)}
                      className={cn(
                        "h-7 rounded-md px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                        chatIcon === id ? "bg-background font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              }
            />
            <Row label="아이콘 크기" control={<Range label="아이콘 크기" slot="chat-icon-size" range={CHAT_ICON_SIZE} value={chatIconSize} unit="px" onChange={setChatIconSize} />} />
            <Row label="아이콘 진하기" description="낮출수록 더 투명합니다." control={<Range label="아이콘 진하기" slot="chat-icon-opacity" range={CHAT_ICON_OPACITY} value={chatIconOpacity} unit="%" onChange={setChatIconOpacity} />} />
            <ChatIconPreview place={chatIcon} size={chatIconSize} opacity={chatIconOpacity} />
          </>
        )}
      </Group>
      <Group title="편집기">
        <Row
          label="Vim 키"
          description="파일 탭 편집기에서 Vim 키(노멀·입력·비주얼 모드)를 씁니다. 저장은 :w나 ⌘S. 이 컴퓨터에만 저장됩니다."
          control={<Switch checked={vimMode} onCheckedChange={setVimMode} aria-label="Vim 키" />}
        />
      </Group>
    </Section>
  );
}

function PacksSection() {
  const { packs, attachPack, activeWorkspace } = useStore();
  const attached = useStore(activePacks);
  return (
    <Section title="팩" description="팩은 특정 업무에 맞춘 탭·위젯·스킬 묶음입니다. 한 워크스페이스에 여러 개를 붙일 수 있고, 붙이면 그 폴더(.gaon/packs)에 복사됩니다.">
      <Group title="설치된 팩">
        {packs.map((p) => (
          <Row
            key={p.id}
            label={p.name}
            description={p.description}
            control={
              attached.some((a) => a.id === p.id) ? <Badge>붙음</Badge>
              : <Button size="sm" variant="outline" disabled={!activeWorkspace} onClick={() => attachPack(p.id)}>이 워크스페이스에 붙이기</Button>
            }
          />
        ))}
      </Group>
    </Section>
  );
}

/** 데스크톱 앱에서만 보인다(브라우저로 열면 폴더를 열 수 없다). */
function ChiefSection() {
  const { limits, projects, chief, loadChiefSettings, setLimits, setChiefModel, describeProject, removeProject } = useStore();
  // 설정 화면에는 오류 알림 자리가 없다. 이 화면을 연 뒤에 온 오류만 보인다.
  const notice = useStore((s) => s.notice);
  const [before] = useState(notice);
  const [draft, setDraft] = useState<{ maxConcurrent: string; dailyUsd: string } | null>(null);
  useEffect(() => loadChiefSettings(), [loadChiefSettings]);
  useEffect(() => setDraft(null), [limits]);
  const value = draft ?? (limits && { maxConcurrent: String(limits.maxConcurrent), dailyUsd: String(limits.dailyUsd) });
  const number = (label: string, key: "maxConcurrent" | "dailyUsd") => (
    <Input type="number" min={1} step={1} aria-label={label} className="h-8 w-28" value={value?.[key] ?? ""} onChange={(e) => value && setDraft({ ...value, [key]: e.target.value })} />
  );
  return (
    <Section title="비서" description="목표의 상한과, 서버가 연 적 있는 프로젝트를 관리합니다.">
      <Group title="비서 대화">
        <Row
          label="비서 모델"
          description="다음 답부터 적용합니다. 비서의 비용도 하루 비용에 더합니다."
          control={
            <select aria-label="비서 모델" className="h-8 rounded-md border bg-background px-2" value={chief?.model ?? "sonnet"} disabled={!chief} onChange={(e) => setChiefModel(e.target.value as ChiefModel)}>
              {CHIEF_MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          }
        />
      </Group>
      <Group title="목표 상한">
        <Row label="동시에 도는 목표" description="넘으면 시작·재개·예약 실행을 하지 않고 이유를 알립니다." control={number("동시에 도는 목표", "maxConcurrent")} />
        <Row label="하루 비용($)" description={limits?.error ?? `이 컴퓨터의 날짜 기준. 오늘 $${(limits?.spentUsd ?? 0).toFixed(2)} 썼습니다. 넘으면 도는 목표는 턴이 끝난 뒤 일시정지합니다. 금액을 알려 주지 않는 실행(Codex 등)은 그 목표의 비용 상한(없으면 하루 상한 ÷ 동시 목표 수)을 그날 쓴 것으로 칩니다.`} control={number("하루 비용 상한", "dailyUsd")} />
        <Row label="" control={<Button size="sm" disabled={!draft} onClick={() => draft && setLimits({ maxConcurrent: Number(draft.maxConcurrent), dailyUsd: Number(draft.dailyUsd) })}>상한 저장</Button>} />
      </Group>
      <RuleGroup />
      <Group title="프로젝트">
        {projects?.length === 0 && <Row label="아직 연 폴더가 없습니다" />}
        {projects?.map((p) => (
          <Row
            key={p.id}
            label={p.name}
            description={<>{p.path} · {new Date(p.lastUsedAt).toLocaleDateString("ko-KR")}</>}
            control={
              <span className="flex items-center gap-2">
                <Input
                  key={p.description}
                  aria-label={`${p.name} 설명`}
                  className="h-8 w-64"
                  maxLength={120}
                  placeholder="한 줄 설명"
                  defaultValue={p.description}
                  onBlur={(e) => e.target.value !== p.description && describeProject(p.id, e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
                />
                <Button size="sm" variant="ghost" aria-label={`${p.name} 빼기`} onClick={() => removeProject(p.id)}>빼기</Button>
              </span>
            }
          />
        ))}
      </Group>
      {notice && notice !== before && <p role="alert" className="px-1 text-sm text-destructive">{notice.message}</p>}
    </Section>
  );
}

/** 목표에서 확인해 저장한 규칙. 프로젝트별로 보이고 끄거나 지운다. */
function RuleGroup() {
  const { goalRules, loadRules, setRule, deleteRule } = useStore();
  useEffect(() => loadRules(), [loadRules]);
  const projects = [...new Set(goalRules?.rules.map((r) => r.project))];
  return (
    <Group title="나를 배우는 비서">
      {goalRules?.error && <p role="alert" className="px-4 py-3 text-sm text-destructive">{goalRules.error}. 고치거나 지우기 전까지 규칙 없이 사람에게 묻습니다.</p>}
      {goalRules && !goalRules.error && !projects.length && <Row label="저장한 규칙이 없습니다" description="목표가 도는 동안 같은 답이 3번 이어지거나, 비서의 질문에 “다음에도 이렇게”를 고르면 생깁니다." />}
      {projects.map((project) => (
        <div key={project} data-rules={project}>
          <p className="px-4 pt-3 text-xs text-muted-foreground">{project}</p>
          {goalRules!.rules.filter((r) => r.project === project).map((r) => {
            const what = r.type === "answer" ? r.text : ruleTarget(r);
            return (
              <Row
                key={r.id}
                label={r.type === "answer" ? "답변 규칙" : `늘 ${r.allow ? "허용" : "거부"}${r.command !== undefined ? " · Bash" : ""}`}
                description={<span className="whitespace-pre-wrap break-all">{what}</span>}
                control={
                  <span className="flex items-center gap-3">
                    <label className="flex items-center gap-1 text-sm"><input type="checkbox" aria-label={`${what} 켜기`} checked={r.enabled} onChange={(e) => setRule(r.id, e.target.checked)} /> 켜기</label>
                    <Button size="sm" variant="ghost" aria-label={`${what} 지우기`} onClick={() => deleteRule(r.id)}>지우기</Button>
                  </span>
                }
              />
            );
          })}
        </div>
      ))}
    </Group>
  );
}

function TroubleshootSection() {
  const [error, setError] = useState("");
  const open = async () => {
    setError("");
    setError(await window.gaon!.openLogs!().catch((e) => String(e)));
  };
  return (
    <Section title="문제 해결" description="처리되지 않은 오류는 ~/.gaon/logs에 남습니다. 오류 종류와 코드 위치만 적고, 메시지·대화 내용·비밀값은 적지 않습니다.">
      <Group title="로그">
        <Row label="오류 로그" description="파일 하나 1MB, 최대 7개, 14일이 지나면 지웁니다." control={<Button size="sm" variant="outline" onClick={() => void open()}>로그 폴더 열기</Button>} />
      </Group>
      {error && <p role="alert" className="px-1 text-sm text-destructive">로그 폴더를 열지 못했습니다: {error}</p>}
    </Section>
  );
}

function SecretsSection() {
  const attached = useStore(activePacks).filter((p) => (p.manifest.secrets ?? []).length > 0);
  return (
    <Section title="비밀값" description="팩이 쓰는 API 키 등을 저장합니다. 값은 이 컴퓨터에만 저장되고 화면에는 다시 보내지 않습니다. 새로 저장한 키는 새 채팅부터 적용됩니다.">
      {attached.length === 0 ? (
        <p className="px-1 text-sm text-muted-foreground">비밀값이 필요한 팩이 붙은 워크스페이스를 열면 여기에 나옵니다.</p>
      ) : (
        attached.map((p) => <PackSecrets key={p.id} packId={p.id} pack={p.manifest} />)
      )}
    </Section>
  );
}

function PackSecrets({ packId, pack }: { packId: string; pack: PackManifest }) {
  const { setSecret } = useStore();
  const secretNames = useStore((s) => secretsOf(s, packId));
  const [values, setValues] = useState<Record<string, string>>({});
  return (
    <Group title={`${pack.name} 팩`}>
      {(pack.secrets ?? []).map((name) => {
        const help = pack.secretHelp?.[name];
        const link = safeHttpsUrl(help?.url);
        return (
          <Row
            key={name}
            label={help?.label ?? <span className="font-mono text-sm">{name}</span>}
            description={
              <>
                <span>{secretNames.includes(name) ? "저장됨. 새 값을 넣으면 바꿉니다." : "아직 저장하지 않았습니다."}</span>
                {help?.hint && <span className="block">{help.hint}</span>}
                {link && (
                  <a href={link.href} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 underline-offset-2 hover:text-foreground hover:underline">
                    키 발급받기 ({link.host})
                    <ExternalLink className="size-3.5" />
                  </a>
                )}
              </>
            }
            control={
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setSecret(name, values[name]!, packId);
                  setValues({ ...values, [name]: "" });
                }}
              >
                <Input type="password" autoComplete="off" className="h-8 w-56" value={values[name] ?? ""} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
                <Button size="sm" type="submit" disabled={!values[name]}>저장</Button>
              </form>
            }
          />
        );
      })}
    </Group>
  );
}

const BOT_INFO: Record<BotPlatform, { name: string; channel: string; user: string }> = {
  telegram: { name: "Telegram", channel: "채팅 id", user: "내 사용자 id" },
  slack: { name: "Slack", channel: "채널 id (C…)", user: "내 멤버 id (U…)" },
  discord: { name: "Discord", channel: "채널 id", user: "내 사용자 id" },
};

function BotsSection() {
  const bots = useStore((s) => s.bots);
  const loadBots = useStore((s) => s.loadBots);
  // 설정 화면에는 오류 알림 자리가 없다. 이 화면을 연 뒤에 온 오류(토큰 저장·시작 실패)만 보인다.
  const notice = useStore((s) => s.notice);
  const [before] = useState(notice);
  useEffect(() => loadBots(), [loadBots]);
  // 폴링 오류는 시작한 뒤에 생기므로 켜져 있는 동안 상태를 다시 읽는다.
  const anyRunning = !!bots?.some((b) => b.running);
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(loadBots, 3000);
    return () => clearInterval(t);
  }, [anyRunning, loadBots]);
  return (
    <Section
      title="봇"
      description="Slack·Discord·Telegram 채널에 쓴 글을 가온의 열린 채팅으로 보내고 답을 채널에 돌려줍니다. 적어 둔 사용자 한 명의 글만 받고, 도구 권한 요청은 맥에서 답합니다. 토큰은 이 컴퓨터에만 저장되고 화면에는 다시 보내지 않습니다."
    >
      {notice && notice !== before && <p role="alert" className="px-1 text-sm text-destructive">{notice.message}</p>}
      {!bots ? <p className="px-1 text-sm text-muted-foreground">불러오는 중…</p> : bots.map((b) => <BotGroup key={b.platform} status={b} />)}
    </Section>
  );
}

function BotGroup({ status }: { status: BotStatus }) {
  const { setBotToken, startBot, stopBot } = useStore();
  const info = BOT_INFO[status.platform];
  const [token, setToken] = useState("");
  const [channel, setChannel] = useState(status.channel ?? "");
  const [user, setUser] = useState(status.allowUser ?? "");
  return (
    <Group title={info.name}>
      <Row
        label="봇 토큰"
        description={status.hasToken ? "저장됨. 새 값을 넣으면 바꿉니다." : "아직 저장하지 않았습니다."}
        control={
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setBotToken(status.platform, token);
              setToken("");
            }}
          >
            <Input type="password" autoComplete="off" aria-label={`${info.name} 봇 토큰`} className="h-8 w-56" value={token} onChange={(e) => setToken(e.target.value)} />
            <Button size="sm" type="submit" disabled={!token.trim()}>저장</Button>
          </form>
        }
      />
      <Row
        label={info.channel}
        control={<Input aria-label={`${info.name} ${info.channel}`} className="h-8 w-56 font-mono" value={channel} disabled={status.running} onChange={(e) => setChannel(e.target.value)} />}
      />
      <Row
        label={info.user}
        description="이 사용자의 글만 채팅으로 보냅니다."
        control={<Input aria-label={`${info.name} ${info.user}`} className="h-8 w-56 font-mono" value={user} disabled={status.running} onChange={(e) => setUser(e.target.value)} />}
      />
      <Row
        label={status.running ? "연결됨" : "꺼짐"}
        description={status.error ? <span className="text-destructive">오류: {status.error}</span> : status.running ? "3초마다 새 글을 확인합니다." : undefined}
        control={
          status.running ? (
            <Button size="sm" variant="outline" onClick={() => stopBot(status.platform)}>멈추기</Button>
          ) : (
            <Button size="sm" disabled={!status.hasToken || !channel.trim() || !user.trim()} onClick={() => startBot(status.platform, channel, user)}>시작</Button>
          )
        }
      />
    </Group>
  );
}

function AccountSection() {
  const accounts = useStore((s) => s.accounts);
  const account = useStore((s) => s.account);
  const [name, setName] = useState("");
  useEffect(() => account({ type: "account.list" }), [account]);
  const active = accounts?.active ?? null;
  const use = (next: string | null) =>
    active === next ? <Badge>사용 중</Badge> : <Button size="sm" variant="outline" onClick={() => account({ type: "account.use", name: next })}>사용</Button>;
  return (
    <Section title="계정" description="Claude 계정을 바꿉니다. 새 채팅과 새 터미널부터 적용됩니다. 대화 기록과 설정은 같이 쓰고 로그인만 따로입니다. 가온은 로그인 정보를 읽거나 옮기지 않습니다.">
      <Group title="Claude 계정">
        <Row label="기본 계정" description="지금까지 쓰던 Claude Code 로그인" control={use(null)} />
        {accounts?.list.map((a) => (
          <Row
            key={a.name}
            label={a.name}
            description={<>처음 한 번은 터미널에서 <span className="font-mono break-all">CLAUDE_CONFIG_DIR="{a.dir}" claude</span> 실행 후 /login 하세요.</>}
            control={
              <span className="flex gap-2">
                {use(a.name)}
                <Button size="sm" variant="ghost" onClick={() => account({ type: "account.remove", name: a.name })}>목록에서 빼기</Button>
              </span>
            }
          />
        ))}
        <Row
          label="계정 추가"
          control={
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                account({ type: "account.add", name: name.trim() });
                setName("");
              }}
            >
              <Input className="h-8 w-40" aria-label="계정 이름" placeholder="예: 회사" value={name} onChange={(e) => setName(e.target.value)} />
              <Button size="sm" type="submit" disabled={!name.trim()}>추가</Button>
            </form>
          }
        />
      </Group>
    </Section>
  );
}

/** 남은 시간을 "14:05"로. */
const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

function PhoneSection() {
  const { phonePair, phones, requestPhonePair, clearPhonePair, loadPhones } = useStore();
  const [terminal, setTerminal] = useState(false);
  // 설정 화면에는 오류 알림 자리가 없다. 이 화면을 연 뒤에 온 오류(포트 사용 중·해제 실패)만 보인다.
  const notice = useStore((s) => s.notice);
  const [before] = useState(notice);
  // 서버에 다시 붙으면 구독도 새로 한다.
  const connected = useStore((s) => s.connected);
  useEffect(() => {
    if (connected) loadPhones();
  }, [connected, loadPhones]);
  useEffect(() => clearPhonePair, [clearPhonePair]); // 떠난 화면에 연결용 비밀을 남기지 않는다.
  const connect = (allow = terminal) => {
    clearPhonePair();
    requestPhonePair(allow);
  };
  return (
    <Section title="폰" description="가온 iOS 앱에서 이 컴퓨터의 채팅을 보고 메시지를 보냅니다. 같은 Wi-Fi 또는 Tailscale로 연결됩니다. 맥에서만 하는 승인은 폰에서 할 수 없고, 터미널과 변경 보기는 아래에서 허용한 기기만 쓸 수 있습니다.">
      {notice && notice !== before && <p role="alert" className="px-1 text-sm text-destructive">{notice.message}</p>}
      <Group title="폰 연결">
        <Row
          label="터미널 허용"
          description="켜면 이 QR로 연결한 폰이 이 컴퓨터의 셸을 직접 실행할 수 있습니다. 폰 분실 시 셸이 열리는 것과 같으니 꼭 필요할 때만 켜세요."
          control={
            <input
              type="checkbox"
              className="size-4"
              checked={terminal}
              onChange={(e) => {
                setTerminal(e.target.checked);
                // 보이는 QR의 권한이 체크와 어긋나지 않게 새로 만든다.
                if (phonePair && !phonePair.paired) connect(e.target.checked);
              }}
              aria-label="터미널 허용"
            />
          }
        />
        {phonePair ? (
          <PhonePairing key={phonePair.link} pair={phonePair} onRenew={() => connect()} />
        ) : (
          <Row
            label="새 폰 연결"
            description="아이폰의 가온 앱이나 기본 카메라로 찍을 QR을 만듭니다. 한 번만 쓸 수 있고 15분 뒤 만료됩니다."
            control={<Button size="sm" onClick={() => connect()}>연결하기</Button>}
          />
        )}
      </Group>
      <Group title="연결된 폰">
        {!phones ? (
          <Row label={<span className="font-normal text-muted-foreground">불러오는 중…</span>} />
        ) : phones.length === 0 ? (
          <Row label={<span className="font-normal text-muted-foreground">아직 연결된 폰이 없습니다</span>} />
        ) : (
          phones.map((p) => <PhoneRow key={p.id} phone={p} />)
        )}
      </Group>
    </Section>
  );
}

function PhonePairing({ pair, onRenew }: { pair: { link: string; expiresAt: number; paired?: string }; onRenew: () => void }) {
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now);
  const left = pair.expiresAt - now;
  const waiting = !pair.paired && left > 0;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  if (pair.paired) {
    return (
      <Row
        label={<span role="status" className="flex items-center gap-2"><CircleCheck className="size-4 text-(--ok)" />{pair.paired} 연결됨</span>}
        description="이제 폰에서 이 컴퓨터의 채팅을 볼 수 있습니다."
        control={<Button size="sm" variant="outline" onClick={onRenew}>다른 폰 연결</Button>}
      />
    );
  }
  if (!waiting) {
    return (
      <Row
        label={<span role="status">QR이 만료됐습니다</span>}
        description="새로 만들어 다시 찍어 주세요."
        control={<Button size="sm" onClick={onRenew}>새로 만들기</Button>}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-6 py-5">
      <QrCode text={pair.link} label="폰 연결 QR" />
      <div className="min-w-0 grow basis-56 space-y-4">
        <ol className="list-decimal space-y-1 pl-4 text-sm">
          <li>아이폰을 이 컴퓨터와 같은 Wi-Fi 또는 Tailscale에 둡니다</li>
          <li>가온 앱에서 “QR 스캔”을 누릅니다</li>
          <li>이 QR을 비춥니다</li>
        </ol>
        <p className="text-xs text-muted-foreground"><span className="tabular-nums">{clock(left)}</span> 뒤 만료 · 한 번만 쓸 수 있습니다</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(pair.link).then(() => setCopied(true), () => setCopied(false))}>
            {copied ? "복사됨" : "링크 복사"}
          </Button>
          <Button size="sm" variant="ghost" onClick={onRenew}>새로 만들기</Button>
        </div>
      </div>
    </div>
  );
}

function PhoneRow({ phone }: { phone: PhoneDevice }) {
  const revokePhone = useStore((s) => s.revokePhone);
  const allowPhoneChanges = useStore((s) => s.allowPhoneChanges);
  const allowPhoneControl = useStore((s) => s.allowPhoneControl);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Row
        label={phone.name}
        description={asking ? "이 폰의 연결을 끊습니다. 다시 쓰려면 QR을 새로 찍어야 합니다." : [phone.online ? "접속 중" : "접속 안 함", ...(phone.terminal ? ["터미널 허용"] : []), ...(phone.changes ? ["변경 보기 허용"] : []), ...(phone.control ? ["원격 제어 허용"] : [])].join(" · ")}
        control={
          asking ? (
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>취소</Button>
              <Button size="sm" variant="destructive" onClick={() => revokePhone(phone.id)}>해제</Button>
            </div>
          ) : (
            <Button size="sm" variant="outline" aria-label={`${phone.name} 연결 해제`} onClick={() => setAsking(true)}>연결 해제</Button>
          )
        }
      />
      <Row
        label={<span className="pl-4 font-normal">변경 보기 허용</span>}
        description={<span className="block pl-4">켜면 이 폰에서 열린 워크스페이스의 바뀐 파일과 그 내용을 읽을 수 있습니다. 고치거나 되돌릴 수는 없습니다.</span>}
        control={
          <input
            type="checkbox"
            className="size-4"
            checked={!!phone.changes}
            onChange={(e) => allowPhoneChanges(phone.id, e.target.checked)}
            aria-label={`${phone.name} 변경 보기 허용`}
          />
        }
      />
      <Row
        label={<span className="pl-4 font-normal">원격 제어 허용</span>}
        description={<span className="block pl-4">켜면 이 폰에서 권한 모드를 바꾸고(전체 허용 포함) 목표를 시작할 수 있습니다. 완료 검사 명령은 이 컴퓨터에서 실행됩니다.</span>}
        control={
          <input
            type="checkbox"
            className="size-4"
            checked={!!phone.control}
            onChange={(e) => allowPhoneControl(phone.id, e.target.checked)}
            aria-label={`${phone.name} 원격 제어 허용`}
          />
        }
      />
    </>
  );
}
