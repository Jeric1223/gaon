import { useSyncExternalStore } from "react";
import type { Seed } from "./extract";
import { dockImage } from "./image";
import { STRENGTHS, themeCss, type Strength } from "./tokens";

/** image는 가운데를 잘라 256px로 줄인 PNG data URL. 이 맥의 localStorage에만 둔다. */
export type MyTheme = { id: string; name: string; image: string; seed: Seed; strength: Strength; hue2?: number };
export type MyThemes = { active: string | null; themes: MyTheme[] };

export const MAX_THEMES = 10;
export const MAX_NAME = 30;
const KEY = "gaon.mytheme";
/** 첫 화면 전에 index.html이 읽는 CSS. */
export const CSS_KEY = "gaon.mytheme.css";
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const EMPTY: MyThemes = { active: null, themes: [] };

function isTheme(v: unknown): v is MyTheme {
  const t = v as MyTheme;
  return !!t && typeof t === "object"
    && typeof t.id === "string" && /^[\w-]{1,40}$/.test(t.id)
    && typeof t.name === "string" && t.name.trim().length > 0 && t.name.length <= MAX_NAME
    && typeof t.image === "string" && t.image.length <= 400_000 && PNG.test(t.image)
    && !!t.seed && Number.isInteger(t.seed.h) && t.seed.h >= 0 && t.seed.h < 360
    && typeof t.seed.c === "number" && t.seed.c >= 0 && t.seed.c <= 0.5
    && (t.hue2 === undefined || (Number.isInteger(t.hue2) && t.hue2 >= 0 && t.hue2 < 360))
    && STRENGTHS.includes(t.strength);
}

/** 깨진 값은 버린다. 켜 둔 테마가 깨졌으면 가온 기본(active: null)이 된다. */
export function parseMyThemes(raw: string | null): MyThemes {
  try {
    const v = JSON.parse(raw ?? "") as MyThemes;
    const themes = (Array.isArray(v.themes) ? v.themes : []).filter(isTheme).slice(0, MAX_THEMES);
    return { themes, active: themes.some((t) => t.id === v.active) ? v.active : null };
  } catch {
    return EMPTY;
  }
}

export const activeTheme = (s: MyThemes) => s.themes.find((t) => t.id === s.active) ?? null;

let state: MyThemes | null = null;
const listeners = new Set<() => void>();

function load(): MyThemes {
  if (!state) {
    try {
      state = parseMyThemes(localStorage.getItem(KEY));
    } catch {
      state = EMPTY;
    }
  }
  return state;
}

export const currentTheme = () => activeTheme(load());

/** 화면·첫 화면 CSS·Dock 아이콘을 지금 상태에 맞춘다. */
function apply() {
  const t = currentTheme();
  const css = t ? themeCss(t.seed, t.strength, t.hue2) : "";
  let style = document.getElementById("gaon-my-theme");
  if (!style) {
    style = document.createElement("style");
    style.id = "gaon-my-theme";
    document.head.appendChild(style);
  }
  style.textContent = css;
  // 열린 터미널이 이 속성을 보고 색을 다시 읽는다.
  if (t) document.documentElement.dataset.myTheme = `${t.seed.h}-${t.seed.c}-${t.strength}`;
  else delete document.documentElement.dataset.myTheme;
  try {
    if (t) localStorage.setItem(CSS_KEY, css);
    else localStorage.removeItem(CSS_KEY);
  } catch {
    // 저장하지 못하면 다음에 켤 때 기본색이 잠깐 보인다.
  }
  const dock = window.gaon?.setDockIcon;
  if (!dock) return;
  if (!t) dock(null);
  else {
    void dockImage(t.image).then(
      // 그리는 사이에 다른 테마를 골랐으면 버린다.
      (png) => currentTheme()?.id === t.id && dock(png),
      () => dock(null),
    );
  }
}

/** 저장에 성공해야 바뀐다. 실패하면 이유를 돌려준다. */
function commit(next: MyThemes): string | null {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    return "저장 공간이 부족해 저장하지 못했습니다. 쓰지 않는 테마를 지우고 다시 해 주세요.";
  }
  state = next;
  apply();
  for (const f of listeners) f();
  return null;
}

export function addTheme(t: Omit<MyTheme, "id" | "name"> & { name: string }): string | null {
  const s = load();
  if (s.themes.length >= MAX_THEMES) return `테마는 ${MAX_THEMES}개까지 저장합니다. 하나를 지우고 다시 해 주세요.`;
  const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const name = t.name.trim().slice(0, MAX_NAME) || "내 테마";
  return commit({ active: id, themes: [...s.themes, { ...t, id, name }] });
}

/** null이면 가온 기본. */
export const selectTheme = (id: string | null) => commit({ ...load(), active: id });

export function updateTheme(id: string, patch: Partial<Pick<MyTheme, "name" | "strength">>): string | null {
  if (patch.name !== undefined && !patch.name.trim()) return "이름을 적어 주세요.";
  const s = load();
  const name = patch.name?.trim().slice(0, MAX_NAME);
  return commit({ ...s, themes: s.themes.map((t) => (t.id === id ? { ...t, ...patch, ...(name ? { name } : {}) } : t)) });
}

export function removeTheme(id: string): string | null {
  const s = load();
  return commit({ active: s.active === id ? null : s.active, themes: s.themes.filter((t) => t.id !== id) });
}

/** 앱 시작 때 한 번. 저장값을 다시 검증해 입힌다. */
export function startMyTheme() {
  state = null;
  apply();
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => listeners.delete(f);
}

export const useMyThemes = () => useSyncExternalStore(subscribe, load);
