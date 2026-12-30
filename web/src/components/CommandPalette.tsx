import { useEffect, useState } from "react";
import { useShellUi } from "../shellUi";
import { useQuickCommands } from "../quickCommands";
import { useTerminals } from "../terminal/store";
import { Columns2, FileDiff, FolderOpen, GitFork, Globe, KanbanSquare, Zap, Keyboard, FolderTree, GitBranch, GitBranchPlus, History, Inbox, TextSearch, LayoutPanelTop, MessageSquare, MessageSquarePlus, Package, PanelLeft, Rows2, Settings, SquareTerminal, SunMoon, Database } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { usePanes } from "../panes/store";
import { activePacks, activeWorkspaceView, chatKey, forkOpen, useStore } from "../store";
import { jumpToAttention, nextAttention } from "../attention";
import { useThemePref } from "../theme";

const NO_QUICK: never[] = [];
const NO_PORTS: number[] = [];

/** ⌘K 명령 팔레트. 워크스페이스·탭·지난 세션 전환과 자주 쓰는 동작을 검색해서 실행한다. */
export function CommandPalette({ onOpenFolder, onOpenSettings, onPanel, onToggleSidebar, onShortcuts, onWorktreeJump }: { onOpenFolder: () => void; onOpenSettings: () => void; onPanel?: (panel: "git" | "files") => void; onToggleSidebar: () => void; onShortcuts: () => void; onWorktreeJump: () => void }) {
  const { workspaces, activeWorkspace, selectWorkspace, newChat, packs, attachPack, chats, selectChat, loadHistory, resumeSession, searchHistory, openAllDiffs, forkChat } = useStore();
  const ports = useStore((s) => (activeWorkspace ? s.ports[activeWorkspace] : undefined)) ?? NO_PORTS;
  const quick = useQuickCommands((s) => (activeWorkspace ? s.byWorkspace[activeWorkspace] : undefined)) ?? NO_QUICK;
  const canFork = useStore((s) => forkOpen(s, s.activeWorkspace ?? "", activeWorkspaceView(s)?.activeChat ?? "", "") !== null);
  const found = useStore((s) => (activeWorkspace ? s.historySearch[activeWorkspace] : undefined));
  const attached = useStore(activePacks);
  const history = useStore((s) => (activeWorkspace ? s.history[activeWorkspace] : undefined));
  const attention = useStore((s) => !!nextAttention(s));
  const attachable = packs.filter((p) => !attached.some((a) => a.id === p.id));
  const w = workspaces.find((x) => x.id === activeWorkspace);
  const chatIds = w ? (w.chats.length > 0 ? w.chats : [w.activeChat]) : [];
  // 채팅 위젯만 있는 팩 탭은 채팅 탭과 겹치므로 뺀다(PaneArea와 같은 기준).
  const packTabs = attached.flatMap((pack) => pack.manifest.tabs.filter((t) => !t.widgets.every((x) => x.type === "chat")).map((tab) => ({ pack, tab })));
  const [open, setOpen] = useState(false);
  const [, setTheme] = useThemePref();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) loadHistory();
  }, [open, activeWorkspace]);

  // 두 글자부터 지난 세션 본문까지 찾는다. 기록 파일을 통째로 읽으니 입력이 멈출 때만 보낸다.
  const q = open && search.trim().length >= 2 ? search.trim() : "";
  useEffect(() => {
    const t = setTimeout(() => searchHistory(q), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, activeWorkspace]);
  // 결과는 늦게 도착해서 팔레트가 이미 다른 항목을 골라 둔 뒤다. 도착하면 첫 결과로 옮긴다.
  const firstHit = found?.query === q ? found.hits?.[0]?.id : undefined;
  useEffect(() => {
    if (firstHit) setSelected(`내용 ${firstHit}`);
  }, [firstHit, q]);

  // 실행하면 팔레트를 닫는다.
  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const split = (direction: "vertical" | "horizontal") => {
    const l = w && usePanes.getState().layouts[w.id];
    if (w && l) usePanes.getState().split(w.id, l.focused, direction);
  };
  const openTerm = () => {
    const l = w && usePanes.getState().layouts[w.id];
    if (w && l) usePanes.getState().openTerm(w.id, l.focused);
  };
  const revealPack = (packId: string, tabId: string) => {
    const l = w && usePanes.getState().layouts[w.id];
    if (w && l) usePanes.getState().reveal(w.id, l.focused, { kind: "pack", packId, tabId });
  };
  // 채팅 탭은 번호만으로는 구분이 어려워 첫 질문을 같이 보여 준다.
  const firstAsk = (chatId: string) => (w ? chats[chatKey(w.id, chatId)]?.messages.find((m) => m.role === "user")?.text.split("\n")[0] : undefined);

  return (
    <CommandDialog
      commandProps={{ value: selected, onValueChange: setSelected }}
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setSearch("");
      }}
    >
      <CommandInput placeholder="명령·탭·지난 세션·대화 내용 검색…" value={search} onValueChange={setSearch} />
      <CommandList>
        <CommandEmpty>결과 없음</CommandEmpty>
        <CommandGroup heading="동작">
          {attention && (
            <CommandItem value="다음으로 볼 채팅 승인 대기 안 읽은 완료" onSelect={run(() => jumpToAttention())}>
              <Inbox />다음으로 볼 채팅 (⌘J)
            </CommandItem>
          )}
          {activeWorkspace && (
            <CommandItem onSelect={run(() => newChat())}>
              <MessageSquarePlus />새 채팅
            </CommandItem>
          )}
          {activeWorkspace && (
            <CommandItem value="새 채팅 worktree 격리 git branch" onSelect={run(() => useShellUi.getState().setNewWorktree(true))}>
              <GitBranch />새 채팅 (worktree)
            </CommandItem>
          )}
          {activeWorkspace && (
            <CommandItem value="이슈 칸반 보드 issues github goal" onSelect={run(() => useStore.getState().openIssues())}>
              <KanbanSquare />이슈 칸반 열기
            </CommandItem>
          )}
          {activeWorkspace && (
            <CommandItem value="데이터베이스 db sql 쿼리 mysql mariadb postgresql" onSelect={run(() => useStore.getState().openDatabase())}>
              <Database />데이터베이스 열기
            </CommandItem>
          )}
          {ports.map((p) => (
            <CommandItem key={p} value={`브라우저 칸 localhost ${p} 포트 미리보기`} onSelect={run(() => useStore.getState().openWeb(String(p)))}>
              <Globe />브라우저 칸: localhost:{p}
            </CommandItem>
          ))}
          {activeWorkspace && quick.map((q) => (
            <CommandItem key={q.id} value={`빠른 명령 ${q.name} ${q.command}`} onSelect={run(() => useTerminals.getState().runCommand(activeWorkspace, q.command))}>
              <Zap />빠른 명령: {q.name}
            </CommandItem>
          ))}
          {activeWorkspace && (
            <CommandItem value="빠른 명령 추가 저장 터미널 quick command" onSelect={run(() => useShellUi.getState().setQuickAdd(true))}>
              <Zap />빠른 명령 추가…
            </CommandItem>
          )}
          {activeWorkspace && (
            <CommandItem value="가지 골라 새 채팅 worktree branch checkout 기존 가지" onSelect={run(() => useShellUi.getState().setBranchPicker(true))}>
              <GitBranchPlus />가지 골라 새 채팅 (worktree)
            </CommandItem>
          )}
          {activeWorkspace && (
            <CommandItem value="새 Claude 터미널 claude code terminal" onSelect={run(openTerm)}>
              <SquareTerminal />새 Claude 터미널
            </CommandItem>
          )}
          {activeWorkspace && (
            <CommandItem onSelect={run(() => split("vertical"))}>
              <Columns2 />오른쪽으로 나누기
            </CommandItem>
          )}
          {activeWorkspace && (
            <CommandItem onSelect={run(() => split("horizontal"))}>
              <Rows2 />아래로 나누기
            </CommandItem>
          )}
          {onPanel && (
            <CommandItem value="Git 변경 패널 diff commit" onSelect={run(() => onPanel("git"))}>
              <GitBranch />Git 변경 패널
            </CommandItem>
          )}
          {canFork && (
            <CommandItem value="여기서 갈라지기 fork 대화 분기" onSelect={run(() => forkChat())}>
              <GitFork />이 대화에서 갈라지기
            </CommandItem>
          )}
          {activeWorkspace && (
            <CommandItem value="모든 변경 한 화면 diff 통합" onSelect={run(openAllDiffs)}>
              <FileDiff />모든 변경 한 화면에 보기
            </CommandItem>
          )}
          {onPanel && (
            <CommandItem value="파일 패널 트리" onSelect={run(() => onPanel("files"))}>
              <FolderTree />파일 패널
            </CommandItem>
          )}
          <CommandItem value="worktree로 이동 바로 가기 branch" onSelect={run(onWorktreeJump)}>
            <GitBranch />worktree로 이동 (⇧⌘O)
          </CommandItem>
          <CommandItem value="사이드바 접기 펴기" onSelect={run(onToggleSidebar)}>
            <PanelLeft />사이드바 접기·펴기 (⌘B)
          </CommandItem>
          <CommandItem onSelect={run(onOpenFolder)}>
            <FolderOpen />폴더 열기
          </CommandItem>
          <CommandItem onSelect={run(onOpenSettings)}>
            <Settings />설정
          </CommandItem>
          <CommandItem value="단축키 보기 도움말 명령 keyboard shortcuts help" onSelect={run(onShortcuts)}>
            <Keyboard />단축키 보기 (⌘/)
          </CommandItem>
          {/* 고르면 라이트↔다크를 오간다. 시스템으로 되돌리기는 설정 > 화면에서. */}
          <CommandItem value="테마 바꾸기 다크 라이트 dark light theme" onSelect={run(() => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"))}>
            <SunMoon />테마 바꾸기 (라이트 ↔ 다크)
          </CommandItem>
        </CommandGroup>
        {w && (
          <CommandGroup heading="탭">
            {chatIds.map((id, i) => (
              <CommandItem key={id} value={`채팅 ${i + 1} ${firstAsk(id) ?? ""} ${id}`} onSelect={run(() => selectChat(id))}>
                <MessageSquare />
                채팅 {i + 1}
                {firstAsk(id) && <span className="ml-2 min-w-0 truncate text-xs text-muted-foreground">{firstAsk(id)}</span>}
              </CommandItem>
            ))}
            {packTabs.map(({ pack, tab }) => (
              <CommandItem key={`${pack.id}/${tab.id}`} value={`${pack.manifest.name} ${tab.title} ${pack.id}/${tab.id}`} onSelect={run(() => revealPack(pack.id, tab.id))}>
                <LayoutPanelTop />
                {pack.manifest.name} · {tab.title}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {w && history && history.length > 0 && (
          <CommandGroup heading="지난 세션">
            {history.map((x) => (
              <CommandItem key={x.id} value={`세션 ${x.title} ${x.id}`} onSelect={run(() => resumeSession(x.id))}>
                <History />
                <span className="min-w-0 truncate">{x.title}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{new Date(x.updatedAt).toLocaleDateString()}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {w && q && (
          <CommandGroup heading="대화 내용">
            {/* 서버가 이미 본문으로 골랐으니 팔레트 필터에 걸리지 않게 검색어를 keywords로 준다. */}
            {found?.query !== q || !found.hits ? (
              <CommandItem value="대화 내용 찾는 중" keywords={[q]} disabled>
                찾는 중…
              </CommandItem>
            ) : found.hits.length === 0 ? (
              <CommandItem value="대화 내용 없음" keywords={[q]} disabled>
                지난 대화에 "{q}"가 없습니다
              </CommandItem>
            ) : (
              found.hits.map((x) => (
                <CommandItem key={x.id} value={`내용 ${x.id}`} keywords={[q]} onSelect={run(() => resumeSession(x.id))}>
                  <TextSearch />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{x.title}</span>
                    <span className="truncate text-xs text-muted-foreground">{x.snippet}</span>
                  </span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">{new Date(x.updatedAt).toLocaleDateString()}</span>
                </CommandItem>
              ))
            )}
          </CommandGroup>
        )}
        {workspaces.length > 0 && (
          <CommandGroup heading="워크스페이스">
            {workspaces.map((x) => (
              <CommandItem key={x.id} value={x.dir} onSelect={run(() => selectWorkspace(x.id))} disabled={x.id === activeWorkspace}>
                <FolderTree />
                {x.dir.split("/").filter(Boolean).pop() ?? x.dir}
                <span className="ml-auto truncate text-xs text-muted-foreground">{x.dir}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {activeWorkspace && attachable.length > 0 && (
          <CommandGroup heading="이 워크스페이스에 팩 붙이기">
            {attachable.map((p) => (
              <CommandItem key={p.id} value={`팩 ${p.name}`} onSelect={run(() => attachPack(p.id))}>
                <Package />
                {p.name}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
