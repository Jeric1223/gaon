// 사용량 분석: 기간별 날짜·프로젝트·모델·목표의 비용과 토큰. 창을 열어 둔 동안에만 서버가 기록을 읽는다.
import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { UsageRow, UsageStats as Stats, UsageTokens } from "../../../shared/protocol";
import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

const RANGES = [7, 30, 90] as const;
const money = (v: number) => `$${v.toFixed(2)}`;
const count = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 });
const all = (t: UsageTokens) => t.input + t.output + t.cacheRead + t.cacheWrite;
const folder = (dir: string) => dir.split("/").pop() || dir;

/** 날짜별 비용 막대. 값은 아래 표에도 있다. */
function DailyChart({ daily }: { daily: UsageRow[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<UsageRow>();
  useEffect(() => {
    const el = box.current!;
    const css = getComputedStyle(el);
    const ink = css.getPropertyValue("--muted-foreground").trim();
    const grid = css.getPropertyValue("--border").trim();
    const bar = css.getPropertyValue("--primary").trim();
    const axis = { stroke: ink, grid: { stroke: grid, width: 1 }, ticks: { show: false } };
    const plot = new uPlot(
      {
        width: el.clientWidth || 600,
        height: 180,
        legend: { show: false },
        cursor: { y: false, drag: { x: false, y: false } },
        scales: { x: { time: false, range: [-0.5, daily.length - 0.5] }, y: { range: (_u, _min, max) => [0, max > 0 ? max * 1.1 : 1] } },
        axes: [
          { ...axis, grid: { show: false }, incrs: [1, 2, 7, 14], values: (_u, at) => at.map((i) => daily[i]?.name.slice(5).replace("-", "/") ?? "") },
          { ...axis, size: 56, values: (_u, at) => at.map((v) => `$${v}`) },
        ],
        series: [{}, { fill: bar, stroke: bar, width: 0, points: { show: false }, paths: uPlot.paths.bars!({ size: [0.7, 24], radius: 0.15 }) }],
        hooks: { setCursor: [(u) => setHover(u.cursor.idx == null ? undefined : daily[u.cursor.idx])] },
      },
      [daily.map((_, i) => i), daily.map((d) => d.costUsd)],
      el,
    );
    return () => plot.destroy();
  }, [daily]);
  return (
    <figure className="usage-chart">
      <figcaption>
        <b>날짜별 비용</b>
        <span role="status">{hover ? `${hover.name} · ${money(hover.costUsd)} · 토큰 ${count.format(all(hover.tokens))}` : ""}</span>
      </figcaption>
      <div ref={box} />
    </figure>
  );
}

function Table({ title, rows, name = (r) => r.name }: { title: string; rows: UsageRow[]; name?: (r: UsageRow) => string }) {
  return (
    <table className="usage-table" aria-label={title}>
      <thead>
        <tr>
          <th>{title}</th>
          <th>비용</th>
          <th>입력</th>
          <th>출력</th>
          <th>캐시 읽기</th>
          <th>캐시 쓰기</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <td title={r.name}>{name(r)}</td>
            <td>{money(r.costUsd)}</td>
            <td>{count.format(r.tokens.input)}</td>
            <td>{count.format(r.tokens.output)}</td>
            <td>{count.format(r.tokens.cacheRead)}</td>
            <td>{count.format(r.tokens.cacheWrite)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Report({ stats }: { stats: Stats }) {
  const used = stats.daily.filter((d) => d.costUsd > 0 || all(d.tokens) > 0).reverse();
  return (
    <>
      <p className="usage-total">
        <b>{money(stats.costUsd)}</b>
        <span>토큰 {count.format(all(stats.tokens))} · 세션 {stats.sessions}개{stats.unknown > 0 && ` · 비용 모름 ${stats.unknown}개`}</span>
      </p>
      <DailyChart daily={stats.daily} />
      {used.length === 0 && <p className="usage-reset">이 기간에 쓴 기록이 없습니다.</p>}
      <Table title="프로젝트" rows={stats.projects} name={(r) => folder(r.name)} />
      <Table title="모델" rows={stats.models} />
      {stats.goals.length > 0 && (
        <table className="usage-table" aria-label="비용이 큰 목표">
          <thead>
            <tr>
              <th>비용이 큰 목표</th>
              <th>프로젝트</th>
              <th title="목표에 저장된 Claude Code의 비용. 다른 표의 세션 기록과 따로 셉니다.">비용(목표 기록)</th>
            </tr>
          </thead>
          <tbody>
            {stats.goals.map((g) => (
              <tr key={g.id}>
                <td>{g.title}</td>
                <td>{folder(g.project)}</td>
                <td>{money(g.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {used.length > 0 && (
        <details>
          <summary>날짜별 표</summary>
          <Table title="날짜" rows={used} />
        </details>
      )}
    </>
  );
}

export function UsageStats({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const answer = useStore((s) => s.usageStats);
  const connected = useStore((s) => s.connected);
  const { readUsageStats, stopUsageStats } = useStore.getState();
  useEffect(() => {
    if (!open || !connected) return;
    readUsageStats(days);
    return stopUsageStats;
  }, [open, days, connected, readUsageStats, stopUsageStats]);
  const mine = answer?.days === days ? answer : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="usage-stats sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle>사용량 분석</DialogTitle>
          <DialogDescription>실제 청구액이 아니라 Claude Code가 대화 기록에 적은 계산값입니다. 비용은 세션이 끝날 때 적히므로 열려 있는 채팅의 몫은 아직 빠져 있습니다.</DialogDescription>
        </DialogHeader>
        <div className="usage-range" role="group" aria-label="기간">
          {RANGES.map((n) => (
            <Button key={n} size="sm" variant={n === days ? "default" : "ghost"} aria-pressed={n === days} onClick={() => setDays(n)}>
              {n}일
            </Button>
          ))}
        </div>
        {mine?.error && <p role="alert">{mine.error}</p>}
        {!mine?.stats && !mine?.error && (
          <p role="status" className="usage-reset">
            {mine?.progress ? `기록을 읽는 중… ${mine.progress.done}/${mine.progress.total}` : "기록을 읽는 중…"}
          </p>
        )}
        {mine?.stats && <Report stats={mine.stats} />}
      </DialogContent>
    </Dialog>
  );
}
