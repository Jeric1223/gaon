// 작업 보드: 할 일과 모든 프로젝트의 목표·분업, 응답 중인 채팅. 열은 실제 상태라서, 끌거나 ⋯ 메뉴로 옮기면 그 동작(시작·재개·일시정지·중단)을 한다.
import { type DragEvent, useEffect, useState } from "react";
import { CalendarClock, Circle, CircleCheck, CircleDot, CirclePause, Ellipsis, ExternalLink, LoaderCircle, X } from "lucide-react";
import type { BoardCard, BoardColumn } from "../../../shared/protocol";
import { ACTION_LABEL, arrange, beforeOf, type BoardAction, COLUMNS, dropAction, movable } from "../board";
import { GoalStartBox } from "../components/GoalStartBox";
import { ChiefCompareDialog, SquadCompareDialog } from "../components/SquadCompareDialog";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import { duration } from "../runlog";
import { useStore } from "../store";

const POLL = 2000;
const CI = { pass: "CI 통과", fail: "CI 실패", pending: "CI 진행 중" };
const ICON = { todo: Circle, scheduled: CalendarClock, running: LoaderCircle, waiting: CirclePause, review: CircleDot, done: CircleCheck };
/** 메뉴에 올릴 동작: 놓을 수 있는 열마다 하나. */
const actionsOf = (c: BoardCard) =>
  COLUMNS.flatMap(([col]) => {
    const d = dropAction(c, col);
    return d && "action" in d ? [d.action] : [];
  });
const colorOf = (name: string) => [...name].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 360, 7);

export function Board() {
  const board = useStore((s) => s.board);
  const connected = useStore((s) => s.connected);
  const goals = useStore((s) => s.goals);
  const squads = useStore((s) => s.squads);
  const workspaces = useStore((s) => s.workspaces);
  const chief = useStore((s) => s.chief);
  // 이 창의 채팅이 응답을 시작하거나 끝내면 다음 차례를 기다리지 않고 읽는다.
  const streaming = useStore((s) => Object.keys(s.chats).filter((k) => s.chats[k]!.streaming).join());
  const { readBoard, showBoard, openCard, ensureWorkspace } = useStore.getState();
  // 열려 있는 동안만 읽는다(PR 조회도 이때만 돈다). 목표가 바뀌거나 다시 붙으면 바로 다시 읽는다.
  useEffect(() => {
    if (!connected) return;
    readBoard();
    const timer = setInterval(readBoard, POLL);
    return () => clearInterval(timer);
  }, [connected, goals, squads, streaming, readBoard]);

  const [project, setProject] = useState("");
  const [review, setReview] = useState<BoardCard>();
  const [dragging, setDragging] = useState<BoardCard>();
  const [over, setOver] = useState<BoardColumn>();
  const [starting, setStarting] = useState<BoardCard>();
  const [confirm, setConfirm] = useState<{ card: BoardCard; action: "stop" | "remove" }>();
  const activeWorkspace = useStore((s) => s.activeWorkspace);
  const cards = board ?? [];
  const columns = arrange(cards, project);
  const projects = [...new Map(cards.map((c) => [c.workspaceId, c.project]))];

  const act = (c: BoardCard, action: BoardAction) => {
    if (action === "stop") return setConfirm({ card: c, action });
    if (action !== "start") return useStore.getState().moveGoal(c, action);
    // 목표 설정 상자는 보고 있는 프로젝트를 쓰므로 그 프로젝트를 먼저 앞에 둔다.
    useStore.getState().focusWorkspace(c.workspaceId);
    setStarting(c);
  };

  const endDrag = () => {
    setDragging(undefined);
    setOver(undefined);
  };
  const drop = (col: BoardColumn, target?: BoardCard) => (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const c = dragging;
    endDrag();
    if (!c) return;
    if (c.todo && col === "todo") {
      if (target?.id !== c.id) useStore.getState().todo({ type: "todo.move", id: c.id, ...(target ? { before: beforeOf(columns.todo, c.id, target.id) } : {}) });
      return;
    }
    const d = dropAction(c, col);
    if (d && "action" in d) act(c, d.action);
  };
  const accepts = (col: BoardColumn) => {
    if (!dragging) return false;
    const d = dropAction(dragging, col);
    return d ? "action" in d : !!dragging.todo;
  };
  const hint = (col: BoardColumn) => {
    const d = dragging && over === col ? dropAction(dragging, col) : null;
    if (!d) return null;
    return "action" in d ? `놓으면 ${ACTION_LABEL[d.action]}` : d.no;
  };

  const open = (c: BoardCard) => {
    if (c.todo) return act(c, "start");
    if (!c.review) return openCard(c);
    if (c.review.kind === "squad") ensureWorkspace(c.workspaceId);
    setReview(c);
  };

  const menu = (c: BoardCard) => {
    const actions = actionsOf(c);
    const at = columns.todo.findIndex((t) => t.id === c.id);
    if (!actions.length && !c.todo) return null;
    const move = (before?: string) => useStore.getState().todo({ type: "todo.move", id: c.id, ...(before ? { before } : {}) });
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost" className="board-more" aria-label={`${c.title} 동작`}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {actions.map((a) => (
            <DropdownMenuItem key={a} onSelect={() => act(c, a)}>{a === "start" && !c.todo ? "다시 시작" : ACTION_LABEL[a]}</DropdownMenuItem>
          ))}
          {c.todo && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={at <= 0} onSelect={() => move(columns.todo[at - 1]!.id)}>위로</DropdownMenuItem>
              <DropdownMenuItem disabled={at === columns.todo.length - 1} onSelect={() => move(columns.todo[at + 2]?.id)}>아래로</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirm({ card: c, action: "remove" })}>삭제</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const card = (c: BoardCard) => {
    const ended = c.column === "done" || c.column === "review";
    return (
      <li
        key={c.id}
        className={`board-card${dragging?.id === c.id ? " dragging" : ""}`}
        data-card={c.id}
        draggable={movable(c)}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", c.id);
          e.dataTransfer.effectAllowed = "move";
          setDragging(c);
        }}
        onDragEnd={endDrag}
        onDrop={c.todo && dragging?.todo ? drop("todo", c) : undefined}
      >
        <div className="board-top">
          <span className="board-project" style={{ "--chip": colorOf(c.project) } as React.CSSProperties}>{c.project}</span>
          {menu(c)}
        </div>
        <button type="button" className="board-open" disabled={c.missing} onClick={() => open(c)}>
          <b>{c.title}</b>
          {c.doing && <span className="board-doing">{c.doing}</span>}
          {!c.todo && (
            <span className="board-meta">
              {c.costUnknown && !c.costUsd ? "비용 모름" : `$${c.costUsd.toFixed(2)}`} · {duration(Math.max(0, (ended ? c.updatedAt : Date.now()) - c.createdAt))}
            </span>
          )}
        </button>
        {c.missing && <p className="board-missing">폴더가 없어 열 수 없습니다</p>}
        {c.pr && (
          <a className={`board-pr ${c.pr.ci ?? ""}`} href={c.pr.url} target="_blank" rel="noreferrer noopener">
            PR #{c.pr.number}
            {c.pr.ci && ` · ${CI[c.pr.ci]}`}
            <ExternalLink size={12} aria-hidden />
          </a>
        )}
        {c.review && !c.missing && (
          <Button size="xs" variant="outline" onClick={() => openCard(c)}>채팅 열기</Button>
        )}
      </li>
    );
  };

  // 할 일을 둘 수 있는 곳: 열린 프로젝트와 보드에 이미 보이는 프로젝트(대화 전용 공간은 뺀다).
  const targets = new Map<string, string>([
    ...cards.filter((c) => !c.missing && c.project !== "일반 채팅").map((c) => [c.workspaceId, c.project] as const),
    ...workspaces.filter((w) => !w.chat).map((w) => [w.id, w.dir.split("/").at(-1)!] as const),
  ]);

  const squadTask = (c: BoardCard) => {
    if (c.review?.kind !== "squad") return undefined;
    const { squadId, task } = c.review;
    // 합친 뒤에는 목록의 새 기록을 본다.
    return squads[c.workspaceId]?.find((s) => s.id === squadId)?.tasks.find((t) => t.id === task.id) ?? task;
  };

  return (
    <section className="board-screen" aria-label="작업 보드">
      <header className="board-head">
        <b>작업 보드</b>
        <select aria-label="프로젝트" value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">모든 프로젝트</option>
          {projects.map(([id, name]) => (
            <option key={id} value={id}>{name}</option>
          ))}
        </select>
        <span className="spacer" />
        <Button size="icon-sm" variant="ghost" aria-label="작업 보드 닫기" onClick={() => showBoard(false)}>
          <X />
        </Button>
      </header>
      {!board && <p role="status" className="board-loading">{connected ? "불러오는 중…" : "서버에 연결 중…"}</p>}
      <div className="board-columns">
        {COLUMNS.map(([id, label]) => {
          const Icon = ICON[id];
          return (
            <section
              key={id}
              data-column={id}
              aria-label={label}
              className={dragging ? (accepts(id) ? (over === id ? "can over" : "can") : "cannot") : undefined}
              onDragOver={(e) => {
                setOver(id);
                if (accepts(id)) e.preventDefault();
              }}
              onDrop={drop(id)}
            >
              <h2>
                <Icon size={14} aria-hidden />
                {label} <small>{columns[id].length}</small>
              </h2>
              {hint(id) && <p className="board-hint" role="status">{hint(id)}</p>}
              {id === "todo" && <AddTodo projects={targets} preferred={project || activeWorkspace || ""} />}
              <ul>{columns[id].map(card)}</ul>
            </section>
          );
        })}
      </div>
      {starting && activeWorkspace === starting.workspaceId && (
        <Dialog open onOpenChange={(o) => !o && setStarting(undefined)}>
          <DialogContent aria-describedby={undefined} className="board-start">
            <DialogHeader>
              <DialogTitle>{starting.project}에서 목표 시작</DialogTitle>
            </DialogHeader>
            <GoalStartBox
              keepKey={`board:${starting.id}`}
              text={starting.text ?? ""}
              busy={false}
              onStart={(start) => {
                useStore.getState().startFromBoard(start, starting.todo ? starting.id : undefined);
                setStarting(undefined);
              }}
              onSquad={(text, maxUsd) => {
                useStore.getState().planSquad(text, maxUsd);
                if (starting.todo) useStore.getState().todo({ type: "todo.remove", id: starting.id });
                setStarting(undefined);
              }}
              onCancel={() => setStarting(undefined)}
            />
          </DialogContent>
        </Dialog>
      )}
      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(undefined)}>
          <DialogContent aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{confirm.action === "stop" ? "이 목표를 중단할까요?" : "이 할 일을 삭제할까요?"}</DialogTitle>
            </DialogHeader>
            <p className="text-sm break-all">{confirm.card.title}</p>
            <p className="text-sm text-muted-foreground">{confirm.action === "stop" ? "중단한 목표는 이어서 할 수 없고, 같은 글로 새로 시작해야 합니다." : "삭제한 글은 되살릴 수 없습니다."}</p>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setConfirm(undefined)}>취소</Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  if (confirm.action === "stop") useStore.getState().moveGoal(confirm.card, "stop");
                  else useStore.getState().todo({ type: "todo.remove", id: confirm.card.id });
                  setConfirm(undefined);
                }}
              >
                {confirm.action === "stop" ? "중단" : "삭제"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {review?.review?.kind === "chief" && (
        <ChiefCompareDialog goalId={review.goalId!} target={review.review.target} status="done" merged={chief?.compares?.[review.goalId!]?.merged} onClose={() => setReview(undefined)} />
      )}
      {review?.review?.kind === "squad" && workspaces.some((w) => w.id === review.workspaceId) && (
        <SquadCompareDialog squadId={review.review.squadId} task={squadTask(review)!} status="완료" onClose={() => setReview(undefined)} />
      )}
    </section>
  );
}

/** 할 일 적기. Enter로 추가하고 Shift+Enter는 줄바꿈. */
function AddTodo({ projects, preferred }: { projects: Map<string, string>; preferred: string }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState("");
  const target = [picked, preferred].find((id) => projects.has(id)) ?? projects.keys().next().value;
  const add = () => {
    if (!target || !text.trim()) return;
    useStore.getState().todo({ type: "todo.add", workspaceId: target, text });
    setText("");
  };
  if (!target) return <p className="board-add-empty">프로젝트를 열면 할 일을 적을 수 있습니다</p>;
  return (
    <div className="board-add">
      <textarea
        aria-label="새 할 일"
        rows={2}
        placeholder="할 일을 적고 Enter"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // 한글을 조합하는 중의 Enter는 글자를 확정할 뿐이다.
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          add();
        }}
      />
      {text && (
        <div className="board-add-row">
          <select aria-label="할 일을 둘 프로젝트" value={target} onChange={(e) => setPicked(e.target.value)}>
            {[...projects].map(([id, name]) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </select>
          <Button size="xs" onClick={add}>추가</Button>
        </div>
      )}
    </div>
  );
}
