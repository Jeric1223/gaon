import { create } from "zustand";
import { leaves } from "../terminal/layout";
import { type PaneLayout, type PaneTab, tabKey } from "./model";

/** key를 맨 앞으로 옮긴다(최근에 본 순서). max개까지만 남긴다. */
export function touch(list: string[], key: string, max = 30): string[] {
  return [key, ...list.filter((k) => k !== key)].slice(0, max);
}

export interface RecentEntry {
  paneId: string;
  tab: PaneTab;
}

/** ⌃Tab 목록: 지금 탭, 최근에 본 순서, 나머지(칸·탭 순) 순. 모든 칸의 탭을 모은다. */
export function recentTabs(l: PaneLayout, mru: string[]): RecentEntry[] {
  const all = leaves(l.root).flatMap((paneId) => (l.panes[paneId]?.tabs ?? []).map((tab) => ({ paneId, tab, key: tabKey(tab) })));
  const focused = l.panes[l.focused];
  const current = focused?.tabs[focused.active];
  const order = [...(current ? [tabKey(current)] : []), ...mru];
  const rank = (k: string) => {
    const i = order.indexOf(k);
    return i === -1 ? order.length : i;
  };
  return all
    .map((e, i) => ({ ...e, i }))
    .sort((a, b) => rank(a.key) - rank(b.key) || a.i - b.i)
    .map(({ paneId, tab }) => ({ paneId, tab }));
}

/** n개 목록에서 dir만큼 옮긴 위치. 양쪽 끝에서 돌아간다. */
export function stepIndex(i: number, n: number, dir: 1 | -1): number {
  return n === 0 ? 0 : (i + dir + n) % n;
}

/** 워크스페이스별 최근에 본 탭 키(이번 실행 동안만). */
export const useRecent = create<{ mru: Record<string, string[]>; touch(workspaceId: string, key: string): void }>()((set) => ({
  mru: {},
  touch: (w, key) => set((s) => (s.mru[w]?.[0] === key ? s : { mru: { ...s.mru, [w]: touch(s.mru[w] ?? [], key) } })),
}));
