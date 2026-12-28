import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * 탭별 확대·축소. 채팅은 비율(%), 터미널은 글자 크기(px)를 저장한다. 값이 없으면 기본 크기다.
 * 키는 `chat:<채팅 키>`와 `term:<터미널 id 또는 채팅 키>`라 같은 세션의 채팅 보기와 터미널 보기가 따로 기억된다.
 */
export type ZoomDir = "in" | "out" | "reset";
export type ZoomKind = "chat" | "term";

export const CHAT_ZOOM = { base: 100, step: 10, min: 70, max: 200 };
export const TERM_ZOOM = { step: 1, min: 8, max: 32 };

export const zoomKey = (kind: ZoomKind, id: string) => `${kind}:${id}`;

/** 한 번 누른 뒤의 값. 기본 크기가 범위 밖이어도(큰 iTerm 글꼴) 누른 반대쪽으로는 가지 않는다. */
export function stepZoom(current: number, dir: "in" | "out", r: { step: number; min: number; max: number }): number {
  return dir === "in" ? Math.max(current, Math.min(r.max, current + r.step)) : Math.min(current, Math.max(r.min, current - r.step));
}

interface ZoomState {
  values: Record<string, number>;
  /** 방금 바꾼 곳과 그 비율. 칸 위에 잠깐 보인다. 저장하지 않는다. */
  flash: { key: string; percent: number; n: number } | null;
  /** base: 지금의 기본 크기(채팅 100%, 터미널은 iTerm 프로필 크기나 12px). */
  zoom(kind: ZoomKind, id: string, dir: ZoomDir, base: number): void;
  drop(...keys: string[]): void;
  move(from: string, to: string): void;
}

const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const useZoom = create<ZoomState>()(persist((set) => ({
  values: {},
  flash: null,
  zoom: (kind, id, dir, base) =>
    set((s) => {
      const key = zoomKey(kind, id);
      const { [key]: saved, ...rest } = s.values;
      const next = dir === "reset" ? base : stepZoom(saved ?? base, dir, kind === "chat" ? CHAT_ZOOM : TERM_ZOOM);
      return { values: next === base ? rest : { ...rest, [key]: next }, flash: { key, percent: Math.round((next / base) * 100), n: (s.flash?.n ?? 0) + 1 } };
    }),
  drop: (...keys) =>
    set((s) => (keys.some((k) => k in s.values) ? { values: Object.fromEntries(Object.entries(s.values).filter(([k]) => !keys.includes(k))) } : s)),
  move: (from, to) =>
    set((s) => {
      const { [from]: value, ...rest } = s.values;
      return value === undefined ? s : { values: { ...rest, [to]: value } };
    }),
}), {
  name: "gaon.zoom",
  // 테스트(bun)에는 localStorage가 없다.
  storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
  partialize: (s) => ({ values: s.values }),
}));
