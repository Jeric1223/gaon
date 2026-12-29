// 업무 앱 목록을 사용자가 고친 것(추가·이름·고정·숨김)과 사이트 아이콘 주소.
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { isHttps } from "../../shared/webApps";
import { usePanes } from "./panes/store";
import { APPS, useWebApps, type AppDef, type AppId } from "./webApps";

export interface CustomApp {
  id: AppId;
  name: string;
  url: string;
}

interface AppList {
  custom: CustomApp[];
  /** 정해진 앱의 바꾼 이름. */
  names: Record<AppId, string>;
  /** 레일에서 뺀 앱. 새 앱은 적지 않으면 고정이다. */
  unpinned: AppId[];
  hidden: AppId[];
  /** 페이지가 알려 준 아이콘의 https 주소. */
  icons: Record<AppId, string>;
  /** 가온을 켤 때 뒤에서 미리 열어 알림을 받는 앱. */
  preload: AppId[];
  /** 사용자가 바꾼 순서. 여기 없는 앱은 원래 순서대로 뒤에 온다. */
  order: AppId[];
  /** id를 target 자리로 옮긴다. 아래로 옮기면 target 뒤, 위로 옮기면 target 앞에 놓인다. */
  move(id: AppId, target: AppId): void;
  add(name: string, url: string): AppId;
  edit(id: AppId, name: string, url?: string): void;
  remove(id: AppId): void;
  togglePin(id: AppId): void;
  setHidden(id: AppId, hidden: boolean): void;
  setIcon(id: AppId, urls: readonly string[]): void;
  togglePreload(id: AppId): void;
}

export const NAME_MAX = 30;
const ICON_MAX = 2000;
const toggle = (list: AppId[], id: AppId) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
const without = <T>(map: Record<string, T>, key: string) => Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

/** 숨기거나 지운 앱의 화면은 닫고 만든 페이지도 버린다. */
const drop = (id: AppId) => {
  usePanes.getState().closeApp(id);
  useWebApps.setState((s) => ({ request: s.request === id ? null : s.request, opened: s.opened.filter((x) => x !== id), nav: without(s.nav, id) }));
};

export const useAppList = create<AppList>()(
  persist(
    (set, get) => ({
      custom: [],
      names: {},
      unpinned: [],
      hidden: [],
      icons: {},
      preload: [],
      order: [],
      move: (id, target) => {
        const ids = allApps(get()).map((a) => a.id);
        const from = ids.indexOf(id);
        const to = ids.indexOf(target);
        if (from === -1 || to === -1 || from === to) return;
        ids.splice(from, 1);
        ids.splice(to, 0, id);
        set({ order: ids });
      },
      add: (name, url) => {
        const id = `u-${crypto.randomUUID().slice(0, 8)}`;
        set((s) => ({ custom: [...s.custom, { id, name: name.trim().slice(0, NAME_MAX), url }] }));
        return id;
      },
      edit: (id, name, url) => {
        const title = name.trim().slice(0, NAME_MAX);
        const mine = get().custom.find((c) => c.id === id);
        const before = mine?.url ?? useWebApps.getState().urls[id];
        set((s) =>
          mine
            ? { custom: s.custom.map((c) => (c.id === id ? { ...c, name: title || c.name, url: url ?? c.url } : c)) }
            : { names: title ? { ...s.names, [id]: title } : without(s.names, id) },
        );
        if (!url || url === before) return;
        set((s) => ({ icons: without(s.icons, id) }));
        useWebApps.getState().go(id, url);
      },
      remove: (id) => {
        if (!get().custom.some((c) => c.id === id)) return;
        drop(id);
        set((s) => ({ custom: s.custom.filter((c) => c.id !== id), icons: without(s.icons, id), unpinned: s.unpinned.filter((x) => x !== id), hidden: s.hidden.filter((x) => x !== id), preload: s.preload.filter((x) => x !== id) }));
      },
      togglePin: (id) => set((s) => ({ unpinned: toggle(s.unpinned, id) })),
      setHidden: (id, hidden) => {
        if (hidden) drop(id);
        set((s) => ({ hidden: hidden ? [...s.hidden.filter((x) => x !== id), id] : s.hidden.filter((x) => x !== id) }));
      },
      setIcon: (id, urls) => {
        const icon = urls.find((u) => u.length <= ICON_MAX && isHttps(u));
        if (icon && get().icons[id] !== icon) set((s) => ({ icons: { ...s.icons, [id]: icon } }));
      },
      togglePreload: (id) => set((s) => ({ preload: toggle(s.preload, id) })),
    }),
    { name: "gaon.applist", storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)) },
  ),
);

/** 정해진 앱(바꾼 이름)과 추가한 앱을 사용자가 정한 순서로. 숨긴 것도 든다. */
export function allApps({ custom, names, order }: Pick<AppList, "custom" | "names" | "order">): AppDef[] {
  const at = (a: AppDef) => (order.includes(a.id) ? order.indexOf(a.id) : order.length);
  return [...APPS.map((a) => (names[a.id] ? { ...a, name: names[a.id]! } : a)), ...custom.map((c) => ({ id: c.id, name: c.name, home: c.url }))].sort((a, b) => at(a) - at(b));
}

/** 미리 열기로 한 앱의 화면을 만든다. 보여 주지는 않는다. */
export function openPreloads(): void {
  const { preload, hidden } = useAppList.getState();
  useWebApps.setState((s) => ({ opened: [...new Set([...s.opened, ...preload.filter((id) => !hidden.includes(id))])] }));
}
