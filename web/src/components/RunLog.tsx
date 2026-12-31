// 실행 기록 창: 턴별 글·도구 단계, 도구/나머지 시간 막대, 고른 단계의 입력과 결과.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "../lib/class-names";
import { analyze, copyText, duration, filterRows, groupRows, type Kind, type Row, rowsOf, type Segment, stepLine, stepTitle } from "../runlog";
import { chatKey, useStore } from "../store";
import { nextPinned } from "../stickToBottom";
import { ToolInput } from "./ToolChip";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";

const KINDS: [Kind, string][] = [["all", "전체"], ["tool", "도구"], ["text", "글"], ["failed", "실패"]];
const POLL = 2000;

interface Props {
  workspaceId: string;
  chatId: string;
  /** 이어달리기 목표면 회차마다 보인다. */
  goalId?: string;
  running: boolean;
  onClose(): void;
}

export function RunLog({ workspaceId, chatId, goalId, running, onClose }: Props) {
  const key = chatKey(workspaceId, chatId);
  const sections = useStore((s) => s.runLogs[key]);
  const connected = useStore((s) => s.connected);
  const readRunLog = useStore((s) => s.readRunLog);
  // running이 바뀌면 바로 한 번 읽는다(끝난 뒤의 마지막 상태).
  useEffect(() => {
    if (!connected) return;
    readRunLog(workspaceId, chatId, goalId);
    if (!running) return;
    const timer = setInterval(() => readRunLog(workspaceId, chatId, goalId), POLL);
    return () => clearInterval(timer);
  }, [workspaceId, chatId, goalId, running, connected, readRunLog]);

  const rows = useMemo(() => rowsOf(sections ?? []), [sections]);
  const stats = useMemo(() => analyze(rows, running ? Date.now() : undefined), [rows, running]);
  const [kind, setKind] = useState<Kind>("all");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string>();
  const [opened, setOpened] = useState<string[]>([]);
  const shown = useMemo(() => filterRows(rows, kind, query), [rows, kind, query]);
  const groups = useMemo(() => groupRows(shown), [shown]);
  const visible = groups.flatMap((g) => (g.length === 1 || opened.includes(g[0]!.key) ? g : []));
  const selected = rows.find((r) => r.key === picked);

  // 맨 아래를 보고 있을 때만 따라간다. 끝난 기록은 처음부터 본다.
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(running);
  const lastTop = useRef(0);
  useLayoutEffect(() => {
    if (pinned.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [rows.length]);

  const select = (k: string) => {
    setPicked(k);
    requestAnimationFrame(() => list.current?.querySelector(`[data-key="${k}"]`)?.scrollIntoView({ block: "nearest" }));
  };
  /** 막대에서 고른 단계는 거르기·묶음에 가려 있어도 보인다. */
  const jump = (k: string) => {
    pinned.current = false;
    setKind("all");
    setQuery("");
    const group = groupRows(rows).find((g) => g.some((r) => r.key === k));
    if (group && group.length > 1) setOpened((o) => [...o, group[0]!.key]);
    select(k);
  };
  const move = (step: 1 | -1) => {
    const i = visible.findIndex((r) => r.key === picked);
    const next = visible[i < 0 ? 0 : Math.min(visible.length - 1, Math.max(0, i + step))];
    if (next) select(next.key);
  };

  const bar = (label: string, segments: Segment[], className: string, over: Segment[] = []) => (
    <div className="runlog-bar">
      <span>{label}</span>
      <div>
        {/* 긴 것부터 그려, 겹친 짧은 단계도 누를 수 있게 한다. */}
        {[...[...segments].sort((a, b) => b.to - b.from - (a.to - a.from)).map((s) => [s, className] as const), ...over.map((s) => [s, "wait"] as const)].map(([s, c], i) => (
          <button key={i} type="button" className={c} style={{ left: `${(s.from / stats.total) * 100}%`, width: `${((s.to - s.from) / stats.total) * 100}%` }} title={`${c === "wait" ? "승인·답 대기 " : ""}${duration(s.to - s.from)}`} aria-label={`${label} ${c === "wait" ? "대기 " : ""}${duration(s.to - s.from)}`} onClick={() => jump(s.key)} />
        ))}
      </div>
    </div>
  );

  const line = (r: Row) => (
    <button key={r.key} type="button" data-key={r.key} className={cn("runlog-row", r.step.kind, r.step.failed && "failed", r.key === picked && "on")} aria-pressed={r.key === picked} onClick={() => setPicked(r.key)}>
      <time>{r.step.at === undefined ? "시간 모름" : new Date(r.step.at).toLocaleTimeString("ko-KR")}</time>
      <b>{stepTitle(r.step)}</b>
      <span>{stepLine(r.step)}</span>
      {r.step.kind === "tool" && <em>{stats.took.has(r.key) ? duration(stats.took.get(r.key)!) : running && !r.step.done ? "실행 중" : "시간 모름"}{r.step.failed ? " · 실패" : ""}</em>}
    </button>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="runlog flex h-[85vh] flex-col sm:max-w-[1040px]">
        <DialogHeader>
          <DialogTitle>실행 기록</DialogTitle>
          <DialogDescription>
            걸린 시간 {duration(stats.total)} · 도구 {duration(stats.toolMs)} · 승인·답 대기 {duration(stats.waitMs)} · 나머지 {duration(stats.restMs)} · 파일 {stats.files}개 +{stats.added} −{stats.removed} · 명령 {stats.commands}개 · 실패 {stats.failed}개
            {stats.slowest && (
              <>
                {" · "}
                <button type="button" className="runlog-link" onClick={() => jump(stats.slowest!.key)}>가장 오래 걸린 도구: {stats.slowest.name} {duration(stats.slowest.ms)}</button>
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {stats.unknownWait && <p className="runlog-note">지난 기록의 일부는 승인 대기를 알 수 없습니다. 도구 시간에 승인 대기가 섞였을 수 있음</p>}
        {stats.total > 0 && (
          <div>
            {bar("도구", stats.tools, "tool", stats.waits)}
            {bar("나머지", stats.rest, "rest")}
          </div>
        )}
        <div className="runlog-tools">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="검색" aria-label="실행 기록 검색" />
          {KINDS.map(([k, label]) => (
            <Button key={k} size="sm" variant={kind === k ? "secondary" : "ghost"} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</Button>
          ))}
          <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(copyText(selected ? [selected] : shown, stats.took))}>{selected ? "고른 단계 복사" : "보이는 것 복사"}</Button>
          {selected && <Button size="sm" variant="ghost" onClick={() => setPicked(undefined)}>선택 해제</Button>}
        </div>
        <div className="runlog-body">
          <div
            ref={list}
            className="runlog-list"
            onScroll={(e) => {
              const el = e.currentTarget;
              pinned.current = nextPinned(pinned.current, lastTop.current, { top: el.scrollTop, height: el.scrollHeight, client: el.clientHeight });
              lastTop.current = el.scrollTop;
            }}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              move(e.key === "ArrowUp" ? -1 : 1);
            }}
          >
            {!sections && <p role="status" className="runlog-note">기록을 읽는 중…</p>}
            {sections?.map((section, s) => (
              <section key={s}>
                {section.label && <h3>{section.label}</h3>}
                {section.missing && <p className="runlog-note">{section.label ? "이 회차의 기록 파일이 없습니다" : "기록 파일이 없습니다"}</p>}
                {groups.filter((g) => g[0]!.section === s).map((g) => {
                  if (g.length === 1) return line(g[0]!);
                  const id = g[0]!.key;
                  const open = opened.includes(id);
                  return (
                    <div key={id}>
                      <button type="button" className="runlog-row group" aria-expanded={open} onClick={() => setOpened((o) => (open ? o.filter((x) => x !== id) : [...o, id]))}>
                        <b>{stepTitle(g[0]!.step)}</b>
                        <span>{g.length}번 {open ? "접기" : "펼치기"}</span>
                      </button>
                      {open && g.map(line)}
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
          <div className="runlog-detail">
            {selected ? <Detail key={selected.key} row={selected} workspaceId={workspaceId} chatId={chatId} goalId={goalId} /> : <p className="runlog-note">단계를 고르면 입력과 결과가 보입니다</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Detail({ row, workspaceId, chatId, goalId }: { row: Row; workspaceId: string; chatId: string; goalId?: string }) {
  const s = row.step;
  const run = goalId ? row.section : undefined;
  const result = useStore((st) => st.runResults[`${chatKey(workspaceId, chatId)}\n${run ?? 0}\n${s.id}`]);
  const connected = useStore((st) => st.connected);
  const readRunResult = useStore((st) => st.readRunResult);
  const wanted = s.kind === "tool" && !!s.done && !result;
  useEffect(() => {
    if (wanted && connected) readRunResult(workspaceId, chatId, s.id!, goalId, run);
  }, [wanted, connected, workspaceId, chatId, s.id, goalId, run, readRunResult]);
  if (s.kind !== "tool") return <pre className="tool-input">{s.text}</pre>;
  const note = !s.done ? "결과가 아직 없습니다" : !result ? "결과를 읽는 중…" : result.missing ? "호출 기록이 없어 결과를 보이지 않습니다" : result.hidden ? "팩·DB 도구의 결과는 숨깁니다" : !result.output ? "결과 없음" : null;
  return (
    <>
      {s.wait && <p className="runlog-note">승인·답 대기 {s.wait.end === undefined ? "중" : duration(s.wait.end - s.wait.at)}</p>}
      {!s.waitKnown && <p className="runlog-note">승인 대기가 섞였을 수 있음</p>}
      {s.input !== undefined && <ToolInput name={s.name ?? ""} input={s.input} />}
      {note ? <p className="tool-note">{note}</p> : <pre className={cn("tool-input tool-output", s.failed && "failed")} aria-label="결과">{result!.output}</pre>}
    </>
  );
}
