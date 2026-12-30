import { useMemo, useRef, useState, type ReactNode } from "react";
import { Bot, ChevronRight, Database, FileText, GitBranch, GitBranchPlus, Globe, History, MessageSquare, Package, Plus, Server, Settings, Sparkles, SquareTerminal, Wand2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/class-names";
import { matches } from "../../addMenu";
import { ago } from "../../ago";
import { chatHarnesses } from "../../harness";
import { localUrl, ownPorts } from "../../localUrl";
import { usePanes } from "../../panes/store";
import { shortcutFor } from "../../panes/shortcuts";
import { rankFiles } from "../../quickOpen";
import { useShellUi } from "../../shellUi";
import { fileRootKey, fileRootOf, useStore } from "../../store";
import { Button } from "../ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

/** 열린 탭 하나(검색 결과). */
export interface OpenTabEntry {
  key: string;
  label: string;
  Icon: LucideIcon;
  go(): void;
}

interface Row {
  id: string;
  label: string;
  icon?: LucideIcon;
  run?: () => void;
  disabled?: boolean;
  /** 오른쪽에 붙는 흐린 글. */
  note?: string;
  /** 펼치면 아래에 보이는 하위 항목. run이 없으면 누르는 것이 펼치기다. */
  sub?: Row[];
  mono?: boolean;
}

interface Props {
  workspaceId: string;
  paneId: string;
  /** 일반 채팅(폴더 없음): 폴더 도구를 보이지 않는다. */
  chatSpace: boolean;
  tabs: OpenTabEntry[];
  onNewChat(opts?: { harness?: string }): void;
  onNewWorktree(): void;
  onSkill(): void;
  onNewPack(): void;
}

const FILE_HITS = 8;

/** 탭 줄의 + 메뉴: 검색, 새 터미널·브라우저·Markdown, 에이전트, 그 밖의 동작과 지난 세션. */
export function AddMenu(props: Props) {
  const { workspaceId, paneId, chatSpace } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  /** 항목을 실행했으면 닫힌 뒤 + 단추로 초점을 돌리지 않는다(새로 연 것이 초점을 갖는다). */
  const acted = useRef(false);
  const harnesses = chatHarnesses(useStore((s) => s.harnesses));
  const history = useStore((s) => s.history[workspaceId]);
  const sshHosts = useStore((s) => s.sshHosts);
  const ports = useStore((s) => s.ports[workspaceId]);
  const root = useStore((s) => fileRootOf(s, workspaceId));
  const files = useStore((s) => s.allFiles[fileRootKey(workspaceId, fileRootOf(s, workspaceId))]);

  const act = (fn: () => void) => {
    acted.current = true;
    setOpen(false);
    usePanes.getState().focus(workspaceId, paneId);
    fn();
  };
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    acted.current = false;
    setQuery("");
    setSelected("");
    setExpanded(null);
    const s = useStore.getState();
    s.loadHistory();
    s.loadSshHosts();
    s.loadPorts();
    if (!chatSpace) s.loadAllFiles();
  };

  const panes = usePanes.getState();
  const newShell = () => act(() => panes.openShell(workspaceId, paneId));
  const newBrowser = () => act(() => useShellUi.getState().setNewItem("browser"));
  const newMarkdown = () => act(() => useShellUi.getState().setNewItem("markdown"));

  const agents: Row[] = harnesses
    // 일반 채팅은 서버가 Claude만 연다.
    .filter((h) => !chatSpace || h.id === "claude")
    .map((h) => ({
      id: `agent:${h.id}`,
      label: h.label,
      icon: h.id === "claude" ? Sparkles : Bot,
      disabled: !h.installed,
      note: h.installed ? undefined : `설치 필요: ${h.hint}`,
      run: () => act(() => props.onNewChat({ harness: h.id })),
      ...(h.id === "claude" && !chatSpace && h.installed ? { sub: [{ id: "claude-term", label: "새 Claude 터미널", icon: SquareTerminal, run: () => act(() => panes.openTerm(workspaceId, paneId)) }] } : {}),
    }));
  const sessions = (history ?? []).slice(0, 8);
  const session = (x: (typeof sessions)[number], id: string, run: () => void): Row => ({ id: `${id}:${x.id}`, label: x.title, note: ago(x.updatedAt), run: () => act(run) });
  const others: Row[] = [
    { id: "chat", label: "새 채팅", icon: Plus, run: () => act(() => props.onNewChat()) },
    { id: "db", label: "데이터베이스", icon: Database, run: () => act(() => panes.openDb(workspaceId, paneId)) },
    ...(chatSpace
      ? []
      : [
          { id: "worktree", label: "새 채팅 (worktree)", icon: GitBranch, run: () => act(props.onNewWorktree) },
          { id: "branch", label: "가지 골라 새 채팅 (worktree)", icon: GitBranchPlus, run: () => act(() => useShellUi.getState().setBranchPicker(true)) },
          {
            id: "ssh",
            label: "원격 터미널 (SSH)",
            icon: Server,
            sub: !sshHosts
              ? [{ id: "ssh-loading", label: "불러오는 중…", disabled: true }]
              : sshHosts.length === 0
                ? [{ id: "ssh-none", label: "~/.ssh/config에 Host가 없습니다", disabled: true }]
                : sshHosts.map((h) => ({ id: `ssh:${h}`, label: h, mono: true, run: () => act(() => panes.openSsh(workspaceId, paneId, h)) })),
          },
          ...(sessions.length ? [{ id: "term-history", label: "지난 세션을 터미널로", icon: SquareTerminal, sub: sessions.map((x) => session(x, "term-session", () => panes.openTerm(workspaceId, paneId, x.id))) }] : []),
          { id: "pack", label: "도구 만들기", icon: Package, run: () => act(props.onNewPack) },
          { id: "skill", label: "스킬 만들기", icon: Wand2, run: () => act(props.onSkill) },
        ]),
  ];
  const past: Row[] = !history
    ? [{ id: "history-loading", label: "불러오는 중…", disabled: true }]
    : history.length === 0
      ? [{ id: "history-none", label: "이 폴더의 기록이 없습니다", disabled: true }]
      : sessions.map((x) => ({ ...session(x, "session", () => useStore.getState().resumeSession(x.id)), icon: History }));
  const settings: Row = { id: "settings", label: "에이전트 설정", icon: Settings, run: () => act(() => useStore.getState().openSettings("agent")) };

  const q = query.trim();
  const fileHits = useMemo(() => (q && !chatSpace ? rankFiles(files?.paths ?? [], q, FILE_HITS) : []), [files, q, chatSpace]);
  let groups: { heading?: string; rows: Row[] }[];
  if (!q) {
    groups = [{ heading: "에이전트", rows: agents }, { heading: "그 밖", rows: others }, { heading: "지난 세션", rows: past }, { rows: [settings] }];
  } else {
    const hit = (r: Row) => !r.disabled && matches(q, r.label);
    // 하위 항목은 윗 항목 이름으로도 찾는다("ssh", "터미널").
    const flat = (rows: Row[]) => rows.flatMap((r) => [...(r.run && matches(q, r.label) ? [{ ...r, sub: undefined }] : []), ...(r.sub ?? []).filter((c) => !c.disabled && matches(q, r.label, c.label))]);
    const typed = localUrl(q, ownPorts());
    const urls = [...new Set([...(typed ? [typed] : []), ...(ports ?? []).map((p) => `http://localhost:${p}/`).filter((u) => matches(q, u))])];
    groups = [
      { heading: "열린 탭", rows: props.tabs.filter((t) => matches(q, t.label, t.key)).map((t) => ({ id: `tab:${t.key}`, label: t.label, icon: t.Icon, run: () => act(t.go) })) },
      { heading: "파일", rows: fileHits.map((p) => ({ id: `file:${p}`, label: p, icon: FileText, run: () => act(() => useStore.getState().openFile(p, root)) })) },
      { heading: "로컬 주소", rows: urls.map((u) => ({ id: `url:${u}`, label: u, icon: Globe, run: () => act(() => void useStore.getState().openWeb(u)) })) },
      { heading: "에이전트", rows: flat(agents) },
      { heading: "그 밖", rows: flat(others) },
      { heading: "지난 세션", rows: (history ?? []).filter((x) => matches(q, x.title, "지난 세션")).slice(0, 8).map((x) => ({ ...session(x, "session", () => useStore.getState().resumeSession(x.id)), icon: History })) },
      { rows: [settings].filter(hit) },
    ].filter((g) => g.rows.length > 0);
  }

  const item = (r: Row, child = false): ReactNode => {
    const Icon = r.icon;
    const toggle = () => setExpanded((e) => (e === r.id ? null : r.id));
    return (
      <div key={r.id}>
        <CommandItem value={r.id} disabled={r.disabled} onSelect={r.run ?? toggle} className={cn(child && "pl-8")} aria-expanded={r.sub ? expanded === r.id : undefined}>
          {Icon && <Icon />}
          <span className={cn("min-w-0 flex-1 truncate", r.mono && "font-mono text-xs")} title={r.label}>{r.label}</span>
          {r.note && <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground" title={r.note}>{r.note}</span>}
          {r.sub && (
            <button
              type="button"
              tabIndex={-1}
              data-slot="add-expand"
              className="grid size-5 shrink-0 place-items-center rounded hover:bg-foreground/10"
              aria-label={`${r.label} 더 보기`}
              onClick={(e) => {
                e.stopPropagation();
                toggle();
              }}
            >
              <ChevronRight className={cn("size-3.5 transition-transform", expanded === r.id && "rotate-90")} />
            </button>
          )}
        </CommandItem>
        {r.sub && expanded === r.id && r.sub.map((c) => item(c, true))}
      </div>
    );
  };

  const quick: { label: string; keys: string; Icon: LucideIcon; run(): void; folder: boolean }[] = [
    { label: "새 터미널", keys: "⌥⌘T", Icon: SquareTerminal, run: newShell, folder: true },
    { label: "새 브라우저 탭", keys: "⇧⌘B", Icon: Globe, run: newBrowser, folder: false },
    { label: "새 Markdown", keys: "⌥⌘N", Icon: FileText, run: newMarkdown, folder: true },
  ];

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost-muted" size="icon-sm" aria-label="탭 추가" tooltip="채팅·터미널·팩 탭 추가"><Plus /></Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 p-0"
        aria-label="탭 추가"
        onCloseAutoFocus={(e) => acted.current && e.preventDefault()}
        onKeyDown={(e) => {
          // 메뉴가 열려 있을 때도 단축키가 된다.
          const hit = shortcutFor(e.nativeEvent);
          const run = hit?.type === "new-browser" ? newBrowser : chatSpace ? undefined : hit?.type === "new-shell" ? newShell : hit?.type === "new-markdown" ? newMarkdown : undefined;
          if (!run) return;
          e.preventDefault();
          run();
        }}
      >
        <Command shouldFilter={false} surface="inline" density="menu" value={selected} onValueChange={setSelected}>
          <CommandInput
            aria-label="탭·파일·주소·에이전트·세션 검색"
            placeholder="탭·파일·주소·에이전트·세션 검색…"
            value={query}
            onValueChange={setQuery}
            onKeyDown={(e) => {
              // 빈 검색칸에서 →·←로 하위 항목을 펼치고 접는다.
              if (query || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
              const rows = [...agents, ...others];
              const at = rows.find((r) => r.id === selected && r.sub) ?? (e.key === "ArrowLeft" ? rows.find((r) => r.id === expanded) : undefined);
              if (!at) return;
              e.preventDefault();
              setExpanded(e.key === "ArrowRight" ? at.id : null);
              setSelected(at.id);
            }}
          />
          {/* 단추의 Enter를 목록이 가로채지 않게 한다. */}
          <div className="flex items-center gap-1 border-b border-border px-2 py-1" onKeyDown={(e) => e.key === "Enter" && e.stopPropagation()}>
            {quick.filter((b) => !chatSpace || !b.folder).map((b) => (
              <Button key={b.label} variant="ghost-muted" size="icon-sm" aria-label={b.label} tooltip={`${b.label} (${b.keys})`} onClick={b.run}><b.Icon /></Button>
            ))}
          </div>
          <CommandList className="max-h-96">
            <CommandEmpty>맞는 것이 없습니다</CommandEmpty>
            {groups.map((g, i) => (
              <CommandGroup key={g.heading ?? i} heading={g.heading} className={cn(!g.heading && "border-t border-border")}>
                {g.rows.map((r) => item(r))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
