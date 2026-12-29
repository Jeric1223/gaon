// 업무 앱에서 가져온 글이 든 세션의 id. 다음 실행에도 남는다. 글은 저장하지 않는다.
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** 기억할 세션의 수. 넘으면 오래된 것부터 버린다. */
export const OUTSIDE_MAX = 500;

// 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const useOutsideSessions = create<{ ids: string[] }>()(
  persist(() => ({ ids: [] as string[] }), { name: "gaon.outsideSessions", storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)) }),
);

export const isOutsideSession = (id: string): boolean => useOutsideSessions.getState().ids.includes(id);

export function rememberOutside(id: string): void {
  // 바뀐 것이 없으면 set을 부르지 않는다(persist는 부를 때마다 다시 쓴다).
  if (!isOutsideSession(id)) useOutsideSessions.setState((s) => ({ ids: [...s.ids, id].slice(-OUTSIDE_MAX) }));
}
