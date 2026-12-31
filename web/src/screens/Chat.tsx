import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SetupCard } from "../components/SetupCard";
import { bottomLabel, nextPinned } from "../stickToBottom";
import { useZoom, zoomKey } from "../zoom";
import { AppIcon } from "../components/AppIcon";
import { useShellUi } from "../shellUi";
import { ZoomFlash } from "../components/ZoomFlash";
import { ArrowDown, ArrowUp, GitFork, ListTree, Paperclip, SendHorizontal, Square, X, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MessageList } from "../components/MessageList";
import { ChatFind } from "../components/ChatFind";
import { ChatRail } from "../components/ChatRail";
import { isFindKey } from "../panes/findShortcut";
import { RewindContext } from "../components/Rewind";
import { ToolScope } from "../components/ToolChip";
import { RunLog } from "../components/RunLog";
import { goalMoving } from "../../../shared/goalNotice";
import { rewindBlock } from "../rewind";
import { PermissionCard } from "../components/PermissionCard";
import { ContextRing, SessionControls } from "../components/SessionControls";
import { QuestionCard } from "../components/QuestionCard";
import { GoalBar } from "../components/GoalBar";
import { GoalStartBox } from "../components/GoalStartBox";
import { forget, peek } from "../kept";
import { SquadBar } from "../components/SquadBar";
import { squadOfGoal } from "../squad";
import { goalFinished, shownSquad, useDismissed } from "../dismissed";
import { RelayMap } from "../components/RelayMap";
import { GoalHistory } from "../components/GoalHistory";
import { FileMenu, SessionMenu, SlashMenu, TableMenu } from "../components/SlashMenu";
import { latestTodos, parseQuestions } from "../tools";
import { activeWorkspaceView, chatKey, relayKey, selectChat, useStore, covered } from "../store";
import { currentModel, effortKey, stepEffort } from "../effort";
import { modesOf, useWorkModes } from "../workModes";
import { draftFor, recall, saveDraft } from "../promptHistory";
import { ESC_WINDOW_MS, escStop, takeQueued } from "../chatKeys";
import { activityLabel, elapsedLabel } from "../activity";
import { usageView } from "../usage";
import { UsageDialog } from "../components/UsageDialog";
import { useTerminals } from "../terminal/store";
import { filterCommands, goalQuery, resumable, resumeQuery, slashQuery } from "../slash";
import { insertMention, mentionQuery } from "../mention";
import { quoteReply } from "../quote";
import { hashItems, hashNeeds, hashQuery, insertHash } from "../dbMention";
import { treeKey, useDb } from "../db/store";
import { rankFiles } from "../quickOpen";
import { composeMessage, readAttachment, type Attachment } from "../attach";
import { attachmentsFor, saveAttachments } from "../attachDrafts";
import type { CommandInfo } from "../../../shared/protocol";

const NOTICE_TITLE = {
  "needs-login": "로그인이 필요합니다. 터미널에서 다음을 실행한 뒤 다시 시도하세요:",
  "not-installed": "하네스가 설치돼 있지 않습니다:",
  limit: "사용 한도에 도달했습니다:",
  refused: "안전 검사에서 채팅을 열지 않았습니다:",
  failed: "문제가 생겼습니다:",
} as const;

/** 응답 중 표시. 응답이 시작될 때 마운트돼 끝나면 사라지므로 경과 시간은 이 화면에서 본 시간이다(탭을 옮겼다 오면 0부터). */
function Activity({ label }: { label: string | null }) {
  const [start] = useState(Date.now);
  const [now, setNow] = useState(start);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!label) return null;
  return (
    <div className="activity">
      <span className="status-dot working" />
      <span role="status">{label}</span>
      <span className="activity-time">{elapsedLabel(now - start)}</span>
    </div>
  );
}

const RESUME: CommandInfo = { name: "resume", kind: "gaon", description: "지난 세션 이어하기" };
const GOAL: CommandInfo = { name: "goal", kind: "gaon", description: "목표를 주면 끝날 때까지 지시" };

/**
 * ⌘F가 이 채팅의 것인지. 칸이 나뉘어 있으면 누른 곳이 있는 칸, 칸 밖(사이드바 등)이면 고른 칸의 채팅이다.
 * 하단 터미널과 오른쪽 패널(파일 편집기)의 ⌘F는 그쪽 몫이다.
 */
function findTarget(chat: HTMLElement, target: Element): boolean {
  if (chat.contains(target)) return true;
  const leaf = chat.closest(".pane-leaf");
  if (!leaf) return false;
  const from = target.closest(".pane-leaf");
  return from ? from === leaf : !target.closest(".term-panel, .git-panel") && leaf.classList.contains("on");
}

/** chatId를 주면 그 채팅을, 안 주면 활성 채팅을 그린다(패널마다 다른 채팅을 띄우기 위함). */
export function Chat({ chatId }: { chatId?: string } = {}) {
  const s = useStore();
  const { sendChat, queueChat, unqueueChat, sendQueuedNow, interrupt, answerPermission, configureChat, refreshUsage, connected } = s;
  const { messages, streaming, pendingPermissions, ready: chatReady, options, settings, context, queue, sendingNow, worktree, sessionId, cost, setup, withheld, outside } = selectChat(s, chatId);
  const [usageOpen, setUsageOpen] = useState(false);
  const [runLogOpen, setRunLogOpen] = useState(false);
  // 이미 열려 있으면 그대로 둔다(toggle은 닫아 버린다).
  const openTerminal = (workspaceId: string) => {
    const t = useTerminals.getState();
    if (!t.layouts[workspaceId] || !t.open) t.toggle(workspaceId);
  };
  const notice = selectChat(s, chatId).notice ?? s.notice;
  // 탭마다 하네스가 다를 수 있다. 예전에 연 채팅은 기본 하네스.
  const harness = selectChat(s, chatId).harness ?? s.harness;
  const modes = useWorkModes((st) => modesOf(st.byHarness, harness ?? ""));
  const w = activeWorkspaceView(s);
  const rewindChat = chatId ?? w?.activeChat ?? "";
  const rewindBlocked = w ? rewindBlock(s, w.id, rewindChat) : null;
  // 값이 그대로면 되돌리기 버튼을 다시 그리지 않는다(글을 칠 때마다 Chat이 다시 그려진다).
  const rewindContext = useMemo(() => (w ? { workspaceId: w.id, chatId: rewindChat, blocked: rewindBlocked } : null), [w?.id, rewindChat, rewindBlocked]);
  const draftKey = w ? chatKey(w.id, chatId ?? w.activeChat) : "";
  const [text, setText] = useState(() => draftFor(draftKey));
  // chatId 없이 쓰는 팩 chat 위젯은 활성 채팅이 바뀌어도 다시 마운트되지 않으므로 그 채팅의 초안으로 갈아 끼운다.
  useEffect(() => setText(draftFor(draftKey)), [draftKey]);
  useEffect(() => saveDraft(draftKey, text), [text]);
  // ↑/↓로 보낸 프롬프트를 고르는 중이면 그 위치와 고르기 전에 쓰던 글.
  const [hist, setHist] = useState<{ index: number; draft: string } | null>(null);
  const sent = messages.filter((m) => m.role === "user").map((m) => m.text);
  const browse = (dir: -1 | 1) => {
    const draft = hist?.draft ?? text;
    const r = recall(sent, hist?.index ?? null, dir, draft);
    if (!r) return false;
    setHist(r.index === null ? null : { index: r.index, draft });
    setText(r.text);
    return true;
  };
  // / 메뉴: Claude 채팅에서 "/이름"만 쳤을 때 뜬다. Esc로 닫으면 글을 고칠 때까지 다시 뜨지 않는다.
  const [menuClosed, setMenuClosed] = useState(false);
  const [picked, setPicked] = useState(0);
  const query = harness === "claude" ? slashQuery(text) : null;
  const allCommands = s.activeWorkspace ? s.commands[s.activeWorkspace] : undefined;
  // /resume은 CLI가 아니라 gaon이 처리한다: 이 폴더의 지난 세션을 골라 새 탭으로 이어 연다.
  const resume = harness === "claude" ? resumeQuery(text) : null;
  const menu = query !== null && resume === null && !menuClosed ? filterCommands([RESUME, ...(w?.chat ? [] : [GOAL]), ...(allCommands ?? []).filter((c) => c.name !== RESUME.name && c.name !== GOAL.name)], query) : [];
  const history = w ? s.history[w.id] : undefined;
  const openSessions = new Set((w?.chats ?? []).flatMap((id) => s.chats[chatKey(w!.id, id)]?.sessionId ?? []));
  const sessions = resume !== null && !menuClosed && history ? resumable(history, resume, openSessions) : [];
  useEffect(() => {
    if (resume !== null) s.loadHistory();
  }, [resume !== null, s.activeWorkspace]);
  // 메뉴가 열릴 때마다 다시 받는다(그사이 만든 스킬도 보이게).
  useEffect(() => {
    if (query !== null) s.loadCommands();
  }, [query !== null, s.activeWorkspace]);
  const edit = (t: string) => {
    setText(t);
    setHist(null);
    setMenuClosed(false);
    setPicked(0);
  };
  const pick = (c: CommandInfo) => edit(`/${c.name} `);
  const textarea = useRef<HTMLTextAreaElement>(null);
  // @ 메뉴: 커서 앞이 @단어면 ⌘P와 같은 순위로 파일을 보여 준다. 고르면 "@경로"가 글에 들어간다.
  const [caret, setCaret] = useState(0);
  const mention = query === null && resume === null && !menuClosed ? mentionQuery(text, caret) : null;
  const fileHits = mention && w ? rankFiles(s.allFiles[w.id]?.paths ?? [], mention.query, 8) : [];
  useEffect(() => {
    if (mention) s.loadAllFiles();
  }, [mention !== null, s.activeWorkspace]);
  const pickFile = (path: string) => {
    const r = insertMention(text, mention!, path);
    edit(r.text);
    setCaret(r.caret);
    requestAnimationFrame(() => textarea.current?.setSelectionRange(r.caret, r.caret));
  };
  // # 메뉴: DB 도구를 실은 채팅에서 커서 앞이 #단어면 허용한 접속의 테이블을 보여 준다.
  const hash = w && selectChat(s, chatId).db && query === null && resume === null && !menuClosed ? hashQuery(text, caret) : null;
  const allowed = useDb((d) => (w ? d.access[w.id] : undefined));
  const connections = useDb((d) => d.connections);
  const tree = useDb((d) => d.tree);
  const hashSource = { connections: (connections ?? []).filter((c) => allowed?.includes(c.id)), tree };
  const tableHits = hash ? hashItems(hash.query, hashSource) : [];
  useEffect(() => {
    if (!hash || !w) return;
    useDb.getState().loadAccess(w.id);
    useDb.getState().loadConnections();
  }, [hash !== null, s.activeWorkspace]);
  // 받지 못한 것은 메뉴를 다시 열 때 한 번씩만 더 묻는다.
  const needs = hash ? hashNeeds(hash.query, hashSource).filter((n) => !tree[treeKey(n.connId, n.schema)]) : [];
  useEffect(() => {
    for (const n of needs) useDb.getState().loadTree(n.connId, n.schema);
  }, [JSON.stringify(needs)]);
  useEffect(() => {
    if (!hash) return;
    for (const n of hashNeeds(hash.query, hashSource)) if (tree[treeKey(n.connId, n.schema)]?.error) useDb.getState().loadTree(n.connId, n.schema);
  }, [hash !== null]);
  const pickTable = (label: string) => {
    const r = insertHash(text, hash!, label);
    edit(r.text);
    setCaret(r.caret);
    requestAnimationFrame(() => textarea.current?.setSelectionRange(r.caret, r.caret));
  };
  const pickSession = (id: string) => {
    // 새 탭으로 옮겨 가기 전에 이 탭의 초안을 비운다.
    saveDraft(draftKey, "");
    edit("");
    s.resumeSession(id);
  };
  const menuCount = menu.length || sessions.length || fileHits.length || tableHits.length;
  const choose = (i: number) => (menu.length ? pick(menu[i]!) : sessions.length ? pickSession(sessions[i]!.id) : fileHits.length ? pickFile(fileHits[i]!) : pickTable(tableHits[i]!.label));
  // Git 패널의 "채팅에 넣기": 쓰던 글 뒤에 붙이고 입력칸으로 옮긴다. 보내는 건 사용자가 한다.
  const fill = s.composerFill?.key === draftKey ? s.composerFill : null;
  useEffect(() => {
    if (!fill) return;
    setText((t) => (t.trim() ? `${t}\n\n${fill.text}` : fill.text));
    textarea.current?.focus();
    s.takeComposerFill();
  }, [fill?.n, draftKey]);
  // 대상이 정해진 채우기(브라우저 칸에서 고른 요소)는 그 채팅의 컴포저만 받는다.
  const mine = draftKey ? s.composerFor[draftKey] : undefined;
  useEffect(() => {
    if (!mine) return;
    setText((t) => (t.trim() ? `${t}\n\n${mine}` : mine));
    textarea.current?.focus();
    s.takeComposerFor(draftKey);
  }, [mine, draftKey]);
  // 첨부도 글 초안처럼 채팅별로 둔다. 다른 탭을 보고 와도 남고 다른 채팅에 따라가지 않는다.
  const [attachments, setAttachments] = useState<Attachment[]>(() => attachmentsFor(draftKey));
  useEffect(() => setAttachments(attachmentsFor(draftKey)), [draftKey]);
  useEffect(() => saveAttachments(draftKey, attachments), [attachments]);
  const images = draftKey ? s.composerImages[draftKey] : undefined;
  useEffect(() => {
    if (!images) return;
    setAttachments((a) => [...a, ...images]);
    s.takeComposerImages(draftKey);
  }, [images, draftKey]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const attach = async (files: File[]) => {
    const read = await Promise.all(files.map(readAttachment));
    const ok: Attachment[] = [];
    const errors: string[] = [];
    for (const [i, r] of read.entries()) {
      if (typeof r === "string") errors.push(r);
      else if (r.kind === "image" && harness !== "claude") errors.push(`${files[i]!.name}: 이미지는 Claude 채팅에만 붙일 수 있습니다`);
      else ok.push(r);
    }
    setAttachments((a) => [...a, ...ok]);
    setAttachError(errors.length ? errors.join("\n") : null);
  };
  // 이어달리기: 단계 카드를 누르면 대화 자리에 그 회차를 읽기 전용으로 보인다.
  const goal = s.goals[draftKey];
  const goalClosed = useDismissed((d) => !!goal && goal.id in d.goals);
  const relayGoal = goal?.relay && !(goalClosed && goalFinished(goal)) ? goal : undefined;
  const view = relayGoal && s.relayView[draftKey]?.goalId === relayGoal.id ? s.relayView[draftKey] : undefined;
  const viewLog = view ? s.relayLogs[relayKey(view.goalId, view.run)] : undefined;
  const viewRun = view ? relayGoal!.relay!.runs[view.run] : undefined;
  const shown = view ? (viewLog?.messages ?? []) : messages;
  const toolScope = useMemo(() => (w ? { workspaceId: w.id, chatId: rewindChat, ...(view ? { goalId: view.goalId, run: view.run } : {}) } : null), [w?.id, rewindChat, view?.goalId, view?.run]);
  // 맨 아래를 보고 있을 때만 새 글을 따라간다. 위로 올려 읽는 중이면 그대로 두고 "맨 아래로" 버튼을 보인다.
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const lastTop = useRef(0);
  const [away, setAway] = useState(false);
  const toBottom = () => {
    pinned.current = true;
    setAway(false);
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  const onScroll = () => {
    const el = list.current!;
    pinned.current = nextPinned(pinned.current, lastTop.current, { top: el.scrollTop, height: el.scrollHeight, client: el.clientHeight });
    lastTop.current = el.scrollTop;
    setAway(!pinned.current);
  };
  // 보낸 말 눈금으로 옮긴 뒤에는 읽는 중으로 본다. ChatRail이 memo라 같은 함수를 넘긴다.
  const onRailMove = useCallback(() => {
    pinned.current = false;
    setAway(true);
  }, []);
  // 답을 기다리는 첫 질문·권한 카드가 화면 안에 있는지. 읽던 위치는 옮기지 않고 아래 버튼의 글만 바꾼다.
  const [requestSeen, setRequestSeen] = useState(true);
  const firstRequest = pendingPermissions[0]?.id;
  useEffect(() => {
    const root = list.current;
    const card = root?.querySelector("[data-request]");
    if (!root || !card) return setRequestSeen(true);
    const observer = new IntersectionObserver((entries) => setRequestSeen(entries.at(-1)!.isIntersecting), { root });
    observer.observe(card);
    return () => observer.disconnect();
  }, [firstRequest]);
  const unseenRequests = requestSeen ? 0 : pendingPermissions.length;
  const toRequest = () => {
    const el = list.current;
    const card = el?.querySelector("[data-request]");
    if (!el || !card) return;
    const box = el.getBoundingClientRect();
    // 확대한 채팅은 화면 좌표와 스크롤 좌표의 배율이 다르다. 8px는 카드 위에 남기는 틈.
    el.scrollTop += (card.getBoundingClientRect().top - box.top) / (box.height / el.offsetHeight || 1) - 8;
  };
  // ⌘F: 이 채팅에서 찾기. 0이면 닫힘, 다시 누를 때마다 커져 입력칸에 초점을 준다.
  const [find, setFind] = useState(0);
  const section = useRef<HTMLElement>(null);
  useEffect(() => setFind(0), [draftKey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isFindKey(e) || covered(useStore.getState()) || document.querySelector('[role="dialog"]')) return;
      if (!section.current || !findTarget(section.current, e.target as Element)) return;
      e.preventDefault();
      setFind((n) => n + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const closeFind = () => {
    setFind(0);
    textarea.current?.focus();
  };
  // 터미널처럼 대화에서 끌어서(두 번·세 번 눌러서) 선택하면 바로 복사한다. 누르는 것(버튼·링크·답 입력칸)에서 시작한 것은 뺀다.
  const [copied, setCopied] = useState(false);
  // 대화에서 고른 부분을 되묻는다. 읽기 전용인 단계 대화(view)에는 없다.
  const [asking, setAsking] = useState(false);
  const selectedText = () => {
    const picked = window.getSelection();
    const root = list.current;
    return picked && !picked.isCollapsed && root?.contains(picked.anchorNode) && root.contains(picked.focusNode) ? picked.toString() : "";
  };
  const askSelection = () => {
    const picked = selectedText();
    if (!w || view || !picked.trim()) return false;
    window.getSelection()!.removeAllRanges();
    setAsking(false);
    s.fillChat(w.id, rewindChat, quoteReply(picked));
    return true;
  };
  const askRef = useRef(askSelection);
  askRef.current = askSelection;
  useEffect(() => {
    const onChange = () => {
      if (!selectedText().trim()) setAsking(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.code !== "KeyL" || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      if (askRef.current()) e.preventDefault();
    };
    document.addEventListener("selectionchange", onChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("selectionchange", onChange);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  const copySelection = (e: React.MouseEvent) => {
    if (e.button !== 0 || (e.target as Element).closest("button, a, input, textarea, select")) return;
    // 선택한 곳을 그냥 누르면 mouseup 뒤에야 선택이 풀리므로 한 박자 늦게 읽는다.
    const onUp = () =>
      setTimeout(() => {
        const picked = window.getSelection();
        if (!picked?.toString() || !list.current?.contains(picked.anchorNode)) return;
        setAsking(!!selectedText().trim());
        void navigator.clipboard?.writeText(picked.toString()).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }, () => {});
      });
    window.addEventListener("mouseup", onUp, { once: true });
  };
  // 탭별 확대: 대화와 입력창만 키운다. 맨 아래를 보고 있었으면 계속 맨 아래를 본다.
  const zoomed = zoomKey("chat", draftKey);
  const zoom = useZoom((st) => st.values[zoomed]);
  const scale = zoom ? { zoom: zoom / 100 } : undefined;
  useLayoutEffect(() => {
    if (pinned.current) toBottom();
  }, [zoom]);
  // 다른 채팅으로 바뀌면(팩 chat 위젯은 다시 마운트되지 않는다) 맨 아래부터 본다.
  useEffect(toBottom, [draftKey]);
  useEffect(() => {
    if (pinned.current) toBottom();
  }, [shown, pendingPermissions.length, notice]);
  const viewKey = view ? relayKey(view.goalId, view.run) : "";
  useEffect(() => {
    toBottom();
    if (!view) return;
    list.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      if (!section.current || !findTarget(section.current, e.target as Element)) return;
      e.preventDefault();
      s.closeRelayRun(draftKey);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewKey]);
  // 접속하면 한 번, 이후에는 창으로 돌아왔을 때 5분 넘게 묵은 값만 다시 묻는다(턴이 끝날 때는 스토어가 묻는다).
  useEffect(() => {
    if (!connected) return;
    refreshUsage();
    const onFocus = () => {
      const at = useStore.getState().usage?.at ?? 0;
      if (Date.now() - at > 5 * 60_000) refreshUsage();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [connected, refreshUsage]);
  const chatIcon = useShellUi((st) => st.chatIcon);
  const chatIconSize = useShellUi((st) => st.chatIconSize);
  const chatIconStyle = { opacity: useShellUi((st) => st.chatIconOpacity) / 100 };
  const usage = s.usage && usageView(s.usage.claude);
  const todos = latestTodos(messages);
  // /goal 뒤에 뜨는 설정 상자에 담아 둔 목표. 채팅을 옮기면 버린다.
  const [goalDraft, setGoalDraft] = useState<string | null>(null);
  // 상한 설정을 열러 갔다 돌아온 것이면 상자를 다시 연다.
  useEffect(() => {
    setGoalDraft(peek<string>(`goal:${draftKey}`) ?? null);
    forget(`goal:${draftKey}`);
  }, [draftKey]);
  // 업무 앱의 "목표로 맡기기": 이 채팅 앞으로 온 글을 목표 상자에 담는다. 시작은 사용자가 누른다.
  const goalGiven = draftKey ? s.goalFor[draftKey] : undefined;
  useEffect(() => {
    if (!goalGiven) return;
    setGoalDraft(goalGiven);
    s.takeGoalFor(draftKey);
  }, [goalGiven, draftKey]);
  // 분업은 워크스페이스 단위라 그 워크스페이스의 어느 채팅에서도 보인다.
  const openedSquad = useDismissed((d) => d.opened[w?.id ?? ""]);
  const closedSquads = useDismissed((d) => d.squads);
  const squad = shownSquad(s.squads[w?.id ?? ""], openedSquad, closedSquads);
  /** 입력창에 쓰던 글을 들고 목표 상자를 연다. */
  const openGoal = () => {
    setGoalDraft(text.trim());
    setAttachError(null);
    edit("");
  };
  // 응답 중 Esc 두 번이면 중단 단추와 같다. 값은 첫 번째를 누른 때(안내를 보이는 동안만).
  const [escAt, setEscAt] = useState(0);
  useEffect(() => setEscAt(0), [draftKey, streaming]);
  useEffect(() => {
    if (!escAt) return;
    const t = setTimeout(() => setEscAt(0), ESC_WINDOW_MS);
    return () => clearTimeout(t);
  }, [escAt]);
  const onEsc = (e: React.KeyboardEvent) => {
    const target = e.target as Element;
    // 초점이 이 채팅의 입력창이나 대화일 때만. 단계 보기의 Esc는 원래 채팅으로 돌아가는 것이다.
    if (!streaming || view || (target !== textarea.current && !list.current?.contains(target)) || document.querySelector('[role="dialog"]')) return;
    const now = Date.now();
    const act = escStop({ key: e.key, isComposing: e.nativeEvent.isComposing, defaultPrevented: e.defaultPrevented, repeat: e.repeat }, escAt, now);
    if (!act) return;
    e.preventDefault();
    setEscAt(act === "arm" ? now : 0);
    if (act === "stop") interrupt(chatId);
  };
  const submit = () => {
    const g = harness === "claude" ? goalQuery(text.trim()) : null;
    if (g !== null) {
      if (w?.chat) return setAttachError("일반 채팅에서는 /goal을 쓸 수 없습니다");
      setGoalDraft(g);
      setAttachError(null);
      edit("");
      return;
    }
    const m = composeMessage(text.trim(), attachments);
    if (resume !== null || (!m.text && !m.images.length) || !chatReady) return;
    // 내가 보낸 글은 읽던 위치와 상관없이 바로 보여 준다.
    toBottom();
    if (streaming) queueChat(m.text, m.images, chatId);
    else sendChat(m.text, m.images, chatId);
    edit("");
    setAttachments([]);
    setAttachError(null);
  };
  return (
    <section
      ref={section}
      className={`chat${dragging ? " dragging" : ""}${relayGoal ? " relay" : ""}`}
      onKeyDown={onEsc}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        if (chatReady) void attach([...e.dataTransfer.files]);
      }}
    >
      {squad && <SquadBar key={`${squad.id}-${squad.status === "awaiting-approval"}`} squad={squad} goals={s.goalHistory[squad.workspaceId] ?? []} onApprove={s.approveSquad} onAction={s.squadAction} />}
      {goal && <GoalBar key={goal.id} goal={goal} onAction={s.goalAction} onReply={s.replyGoal} onRule={s.answerRuleOffer} onAdd={s.addToGoal} history={s.goalHistory[goal.workspaceId]} squad={squadOfGoal(s.squads[goal.workspaceId], goal.id)} />}
      {relayGoal && <RelayMap key={`relay-${relayGoal.id}`} goal={relayGoal} models={options?.models ?? []} viewing={view?.run} onView={(run) => s.openRelayRun(draftKey, relayGoal.workspaceId, relayGoal.id, run)} />}
      {find > 0 && (
        <div className="relative z-20 h-0">
          <ChatFind
            list={list}
            messages={shown}
            focusKey={find}
            onMove={() => {
              pinned.current = false;
              setAway(true);
            }}
            onClose={closeFind}
          />
        </div>
      )}
      {/* 높이 0인 자리에 둬 목표 카드·입력창에 가리지 않고 배치도 밀지 않는다. */}
      {chatIcon === "top-left" && <div className="chat-icon top-left" style={chatIconStyle}><AppIcon size={chatIconSize} /></div>}
      {/* 대화를 눌러도 초점이 여기 머물러야 ⌘+가 이 채팅에 간다. */}
      <div className="messages-wrap">
        <div className="messages outline-none" ref={list} onScroll={onScroll} onMouseDown={copySelection} tabIndex={-1} data-zoom-chat={draftKey} style={scale}>
          {/* 빈 채팅: 어느 폴더에서 일하는지와 입력창에서 쓸 수 있는 것을 알려 준다. */}
          {!view && messages.length === 0 && !streaming && (
            <div className="chat-empty">
              <p className="title">무엇을 할까요?</p>
              {w && <p className="dir" title={w.dir}>{w.chat ? "파일을 건드리지 않는 대화 전용 채팅" : w.dir}</p>}
              {worktree && <p className="dir">worktree · {worktree.branch ?? "준비 중"} (다른 채팅의 변경과 섞이지 않습니다)</p>}
              <ul>
                <li><kbd>/</kbd> 명령·스킬</li>
                {harness === "claude" && <li><kbd>/resume</kbd> 지난 세션 이어하기</li>}
                {!w?.chat && <li><kbd>@</kbd> 파일 붙이기</li>}
                {selectChat(s, chatId).db && <li><kbd>#</kbd> DB 테이블 구조 함께 보내기</li>}
                <li><kbd>↑</kbd> 보낸 프롬프트 다시</li>
                <li>이미지는 끌어다 놓기</li>
                <li><kbd>⌘/</kbd> 단축키 모두 보기</li>
              </ul>
            </div>
          )}
          {setup && <SetupCard key={setup.ask?.id} setup={setup} onRetry={() => s.retrySetup(chatId)} onAnswer={(id, allow) => s.answerSetup(id, allow, chatId)} />}
          <ToolScope value={toolScope}>
            {view ? (
              <>
                <MessageList key={viewKey} messages={shown} />
                {!viewLog && <p role="status" className="text-xs text-muted-foreground">단계 대화를 읽는 중…</p>}
                {viewLog?.notice && <div className={`notice ${viewLog.notice.kind}`}><pre>{viewLog.notice.message}</pre></div>}
              </>
            ) : (
              <RewindContext value={rewindContext}>
                <MessageList messages={messages} />
              </RewindContext>
            )}
          </ToolScope>
          {pendingPermissions.map((p) => {
            const questions = p.tool === "AskUserQuestion" ? parseQuestions(p.input) : null;
            return questions ? (
              <QuestionCard key={p.id} questions={questions} stage={p.stage} why={p.why} onAnswer={(a) => answerPermission(p.id, a !== null, a ?? undefined)} />
            ) : (
              <PermissionCard key={p.id} p={p} onAnswer={(allow) => answerPermission(p.id, allow)} />
            );
          })}
          {notice && (
            <div className={`notice ${notice.kind}`}>
              <Button variant="ghost" size="icon-xs" className="notice-close" aria-label="안내 닫기" onClick={() => s.dismissNotice(chatId)}><X /></Button>
              <b>{NOTICE_TITLE[notice.kind]}</b>
              <pre>{notice.message}</pre>
              {/* 다음에 할 일 하나: 한도는 사용량을, 나머지(로그인·설치·실패)는 명령을 칠 터미널을 연다. 안전 검사 거절은 고칠 행동이 없다. */}
              {notice.kind === "limit" ? (
                <Button size="sm" variant="outline" className="notice-action" onClick={() => setUsageOpen(true)}>사용량 보기</Button>
              ) : notice.kind !== "refused" && w ? (
                <Button size="sm" variant="outline" className="notice-action" onClick={() => openTerminal(w.id)}>터미널 열기</Button>
              ) : null}
            </div>
          )}
          {streaming && <Activity label={activityLabel(messages, pendingPermissions.length)} />}
        </div>
        <ChatRail key={draftKey + viewKey} list={list} messages={shown} onMove={onRailMove} />
      </div>
      {copied && (
        <div className="relative z-10 h-0">
          <span className="term-toast">복사됨</span>
        </div>
      )}
      {asking && !view && (
        <div className="relative z-20 h-0">
          {/* 누를 때 선택이 풀리지 않게 mousedown을 막는다. */}
          <Button variant="outline" size="sm" className="absolute bottom-2 right-3 rounded-full bg-background shadow-panel" onMouseDown={(e) => e.preventDefault()} onClick={askSelection}>
            이 부분 묻기 <kbd>⌘L</kbd>
          </Button>
        </div>
      )}
      {escAt > 0 && (
        <div className="relative z-10 h-0">
          <span className="term-toast" role="status">Esc를 한 번 더 누르면 중단</span>
        </div>
      )}
      {away && (
        // 높이 0인 자리에 띄워 목록과 입력창의 배치를 밀지 않는다.
        <div className="relative z-10 h-0">
          <Button variant="outline" size="sm" className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-background shadow-panel" onClick={unseenRequests ? toRequest : toBottom}>
            <ArrowDown />{bottomLabel(unseenRequests)}
          </Button>
        </div>
      )}
      <div className="relative z-10 h-0">
        <ZoomFlash id={zoomed} />
      </div>
      {chatIcon === "bottom-right" && <div className="chat-icon bottom-right" style={chatIconStyle}><AppIcon size={chatIconSize} /></div>}
      {view && viewRun && (
        <div className="relay-viewbar">
          <span>'{relayGoal!.relay!.stages[viewRun.stage]!.name}' 단계 {viewRun.round}회차 · 읽기 전용</span>
          <Button size="sm" variant="outline" onClick={() => s.closeRelayRun(draftKey)}>원래 채팅으로 <kbd>Esc</kbd></Button>
        </div>
      )}
      {/* 쓰던 글과 첨부를 잃지 않게 숨기기만 한다. */}
      <div className={settings.permissionMode === "bypassPermissions" ? "composer bypass" : "composer"} data-zoom-chat={draftKey} style={view ? { display: "none" } : scale}>
        {todos && (
          <ol className="todos" aria-label="할 일">
            {todos.map((t, i) => (
              <li key={i} className={t.status}>{t.status === "in_progress" && t.activeForm ? t.activeForm : t.content}</li>
            ))}
          </ol>
        )}
        {queue.length > 0 && (
          <ol className="queue" aria-label="대기 중인 메시지">
            {queue.map((q, i) => (
              <li key={i}>
                <span>{q.images ? `[이미지 ${q.images.length}장] ` : ""}{q.text}</span>
                <Button variant="ghost" size="icon-xs" aria-label="바로 보내기" tooltip={streaming ? "지금 응답을 멈추고 보냅니다" : "지금 보냅니다"} disabled={!chatReady || !!sendingNow} onClick={() => sendQueuedNow(i, chatId)}><SendHorizontal /></Button>
                <Button variant="ghost" size="icon-xs" aria-label="대기열에서 빼기" onClick={() => unqueueChat(i, chatId)}><X /></Button>
              </li>
            ))}
          </ol>
        )}
        {attachments.length > 0 && (
          <ul className="attachments" aria-label="첨부">
            {attachments.map((a, i) => (
              <li key={i}>
                {a.kind === "image" && <img src={`data:${a.mediaType};base64,${a.data}`} alt="" />}
                <span>{a.name}</span>
                <Button variant="ghost" size="icon-xs" aria-label={`${a.name} 빼기`} onClick={() => setAttachments((l) => l.filter((_, j) => j !== i))}><X /></Button>
              </li>
            ))}
          </ul>
        )}
        {goalDraft !== null && w && <GoalHistory workspaceId={w.id} goals={s.goalHistory[w.id] ?? []} />}
        {goalDraft !== null && (
          <GoalStartBox
            key={`${draftKey}:${goalDraft}`}
            text={goalDraft}
            busy={streaming}
            keepKey={draftKey}
            relay={harness === "claude" ? { modes, models: options?.models ?? [], permissionMode: settings.permissionMode ?? "default" } : undefined}
            onCancel={() => setGoalDraft(null)}
            onStart={(start) => {
              s.startGoal(start, chatId);
              setGoalDraft(null);
            }}
            onSquad={(text, maxUsd) => {
              s.planSquad(text, maxUsd);
              setGoalDraft(null);
            }}
          />
        )}
        {withheld && <p className="text-xs text-muted-foreground" role="note">{outside ? "가져온 글이 있어" : "직접 고른 가지라"} 기본 권한으로 시작했습니다</p>}
        {attachError && <p className="attach-error" role="alert">{attachError}</p>}
        {menu.length > 0 && <SlashMenu items={menu} selected={Math.min(picked, menu.length - 1)} onPick={pick} />}
        {resume !== null && !menuClosed && <SessionMenu list={history && sessions} selected={Math.min(picked, sessions.length - 1)} onPick={pickSession} />}
        {menu.length === 0 && fileHits.length > 0 && <FileMenu paths={fileHits} selected={Math.min(picked, fileHits.length - 1)} onPick={pickFile} />}
        {menu.length === 0 && tableHits.length > 0 && <TableMenu items={tableHits} selected={Math.min(picked, tableHits.length - 1)} onPick={pickTable} />}
        <textarea
          ref={textarea}
          value={text}
          placeholder={!chatReady ? (setup?.state === "failed" ? "worktree 준비에 실패했습니다" : setup?.state === "ask" ? "준비를 실행할지 먼저 정해 주세요" : setup ? "worktree를 준비하는 중…" : "채팅을 여는 중…") : streaming ? "응답이 끝나면 보낼 메시지를 입력하세요" : "메시지를 입력하세요"}
          disabled={!chatReady}
          onChange={(e) => {
            edit(e.target.value);
            setCaret(e.target.selectionStart);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            void attach([...e.clipboardData.files]);
          }}
          onKeyDown={(e) => {
            if (menuCount > 0 && !e.nativeEvent.isComposing) {
              const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
              if (step) {
                e.preventDefault();
                setPicked((p) => (Math.min(p, menuCount - 1) + step + menuCount) % menuCount);
                return;
              }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                e.preventDefault();
                choose(Math.min(picked, menuCount - 1));
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMenuClosed(true);
                return;
              }
            }
            const dir = effortKey({ key: e.key, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, isComposing: e.nativeEvent.isComposing }, e.currentTarget.value);
            if (dir) {
              e.preventDefault();
              const effort = stepEffort(currentModel(options?.models ?? [], settings).model, settings.effort, dir);
              if (effort) configureChat({ ...settings, effort }, chatId);
              return;
            }
            // 입력창과 첨부가 비었으면 ↑는 지난 프롬프트보다 대기 메시지를 먼저 꺼낸다.
            if (e.key === "ArrowUp" && !e.nativeEvent.isComposing && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !e.currentTarget.value && !attachments.length) {
              const queued = takeQueued(queue);
              if (queued) {
                e.preventDefault();
                unqueueChat(queued.index, chatId);
                edit(queued.text);
                setAttachments(queued.attachments);
                return;
              }
            }
            // 커서가 첫 줄이면 ↑, 고르는 중이고 마지막 줄이면 ↓로 보낸 프롬프트를 오간다.
            if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.nativeEvent.isComposing && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
              const el = e.currentTarget;
              const up = e.key === "ArrowUp";
              const edge = up ? !el.value.slice(0, el.selectionStart).includes("\n") : !el.value.slice(el.selectionEnd).includes("\n");
              if (edge && browse(up ? -1 : 1)) e.preventDefault();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="composer-bar">
          <Button variant="ghost-muted" size="icon-xs" aria-label="파일 붙이기" tooltip="파일 붙이기 (끌어다 놓기·붙여넣기도 됩니다)" disabled={!chatReady} onClick={() => fileInput.current?.click()}>
            <Paperclip />
          </Button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void attach([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          {harness === "claude" && !w?.chat && (
            <Button variant="ghost-muted" size="icon-xs" aria-label="목표 모드" tooltip="목표 모드: 끝날 때까지 맡기기 (쓰던 글을 가져갑니다)" disabled={!chatReady || goalDraft !== null} onClick={openGoal}>
              <Target />
            </Button>
          )}
          {options && <SessionControls options={options} settings={settings} modes={modes} onChange={(v) => configureChat(v, chatId)} />}
          <span className="spacer" />
          {harness === "claude" && sessionId && !streaming && (
            <Button variant="ghost" size="icon-sm" aria-label="여기서 갈라지기" tooltip="여기서 갈라지기: 지금까지의 대화를 이어받은 새 탭 (원래 채팅은 그대로)" onClick={() => s.forkChat(chatId)}>
              <GitFork />
            </Button>
          )}
          {(usage || cost || harness === "claude") && (
            <button data-slot="usage-chip" className={`usage-chip ${usage?.level ?? ""}`} title={usage ? `${usage.title}\n눌러서 자세히` : "눌러서 자세히"} aria-label={`사용량 ${usage?.title.replaceAll("\n", ", ") ?? ""}`} onClick={() => setUsageOpen(true)}>
              {usage?.label ?? (cost ? `$${cost.toFixed(2)}` : "사용량")}
            </button>
          )}
          {harness === "claude" && (messages.length > 0 || goal?.relay) && (
            <Button variant="ghost-muted" size="icon-xs" aria-label="실행 기록" tooltip="실행 기록: 단계별 시간과 결과" disabled={!chatReady} onClick={() => setRunLogOpen(true)}>
              <ListTree />
            </Button>
          )}
          {runLogOpen && w && <RunLog workspaceId={w.id} chatId={rewindChat} goalId={goal?.relay ? goal.id : undefined} running={streaming || goalMoving(goal)} onClose={() => setRunLogOpen(false)} />}
          <UsageDialog open={usageOpen} onOpenChange={setUsageOpen} limits={s.usage?.claude} cost={cost} />
          {context && <ContextRing tokens={context.tokens} window={context.window} />}
          {streaming
            ? <Button size="icon-round" aria-label="중단" tooltip="중단" onClick={() => interrupt(chatId)}><Square className="fill-current" /></Button>
            : <Button size="icon-round" className="bg-gaon text-gaon-foreground hover:bg-gaon/90" aria-label="보내기" tooltip="보내기 (Enter)" onClick={submit} disabled={!chatReady}><ArrowUp /></Button>}
        </div>
      </div>
    </section>
  );
}
