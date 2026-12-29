// 업무 앱 화면의 상태. 주소와 배치만 저장하고, 페이지의 내용은 저장하지 않는다(아이콘 주소는 appList.ts).
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { isHttps } from "../../shared/webApps";

/** 정해진 앱은 jira·bitbucket·confluence·chat·music·web, 추가한 앱은 u-로 시작한다. */
export type AppId = string;
export interface AppDef {
  id: AppId;
  name: string;
  /** 정해진 시작 주소. */
  home?: string;
  /** 처음 열 때 주소를 묻고 기억한다. */
  ask?: true;
}

export const APPS: readonly AppDef[] = [
  { id: "jira", name: "지라", ask: true },
  { id: "bitbucket", name: "빗버킷", ask: true },
  { id: "confluence", name: "컨플루언스", ask: true },
  // chat.google.com은 로그인 전이면 소개 페이지로 가고 거기의 "로그인"은 새 창이다. 로그인돼 있으면 바로 챗이 열리는 주소로 시작한다.
  { id: "chat", name: "구글 챗", home: "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fchat.google.com%2F" },
  { id: "music", name: "유튜브 뮤직", home: "https://music.youtube.com/" },
  { id: "web", name: "웹" },
];

/** 적은 주소를 https 주소로. https가 아니거나 user:pass@가 들었으면 null. */
export function appUrl(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!isHttps(full)) return null;
  const url = new URL(full);
  return url.username || url.password ? null : url.href;
}

export const RATIO = { min: 0.25, max: 0.75, default: 0.55 };

/** 기억할 페이지-프로젝트 짝의 수. 넘으면 오래된 것부터 버린다. */
export const PROJECTS_MAX = 200;

interface WebApps {
  /** "앱:pageKey" → 지난번에 고른 워크스페이스 폴더. 고른 글은 저장하지 않는다. */
  projects: Record<string, string>;
  rememberProject(key: string, dir: string): void;
  /** 주소를 묻는 앱의 주소. 다음 실행에도 유지한다. */
  urls: Partial<Record<AppId, string>>;
  /** full은 작업 칸을 덮고, beside는 채팅 오른쪽에 나란히 둔다. */
  layout: "full" | "beside";
  /** 나란히 볼 때 앱 화면의 폭 비율. */
  ratio: number;
  /** 지금 보는 앱. 저장하지 않는다. */
  active: AppId | null;
  /** 한 번이라도 연 앱. 이 앱들만 화면을 만들어 두고, 닫아도 남긴다. */
  opened: AppId[];
  /** 앱 화면에 가라고 한 주소. n은 같은 주소를 다시 청해도 가게 하는 번호. */
  nav: Partial<Record<AppId, { url: string; n: number }>>;
  /** 작업 칸의 앱 화면 자리. 없으면(설정 화면 등) 숨긴다. */
  slot: HTMLElement | null;
  dragging: boolean;
  open(id: AppId): void;
  close(): void;
  go(id: AppId, url: string): void;
  setLayout(layout: "full" | "beside"): void;
  setRatio(ratio: number): void;
  setSlot(slot: HTMLElement | null): void;
  setDragging(dragging: boolean): void;
}

// 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const useWebApps = create<WebApps>()(
  persist(
    (set) => ({
      urls: {},
      projects: {},
      rememberProject: (key, dir) =>
        set((s) => {
          const { [key]: _, ...rest } = s.projects;
          return { projects: Object.fromEntries([...Object.entries(rest), [key, dir]].slice(-PROJECTS_MAX)) };
        }),
      layout: "full",
      ratio: RATIO.default,
      active: null,
      opened: [],
      nav: {},
      slot: null,
      dragging: false,
      open: (id) => set((s) => ({ active: id, opened: s.opened.includes(id) ? s.opened : [...s.opened, id] })),
      close: () => set({ active: null }),
      go: (id, url) =>
        set((s) => ({
          nav: { ...s.nav, [id]: { url, n: (s.nav[id]?.n ?? 0) + 1 } },
          ...(APPS.find((a) => a.id === id)?.ask ? { urls: { ...s.urls, [id]: url } } : {}),
        })),
      setLayout: (layout) => set({ layout }),
      setRatio: (ratio) => set({ ratio: Math.min(RATIO.max, Math.max(RATIO.min, ratio)) }),
      setSlot: (slot) => set({ slot }),
      setDragging: (dragging) => set({ dragging }),
    }),
    {
      name: "gaon.webapps",
      storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
      partialize: (s) => ({ urls: s.urls, layout: s.layout, ratio: s.ratio, projects: s.projects }),
    },
  ),
);

/** 다른 앱 화면이 새 창으로 열려던 주소는 "웹"에서 연다. */
export function openInWeb(url: string): void {
  if (!isHttps(url)) return;
  useWebApps.getState().go("web", url);
  useWebApps.getState().open("web");
}
