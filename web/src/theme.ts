import { useState } from "react";

export type ThemePref = "light" | "dark" | "system";

const KEY = "gaon.theme";
const GRADIENT_KEY = "gaon.gradient";
const AMOUNT_KEY = "gaon.gradient.amount";
/** 배경 그라데이션 진하기(%). styles.css의 --frame-glow를 --frame과 섞는 비율이다. */
export const GRADIENT_AMOUNT = { min: 10, max: 100, step: 5, initial: 80 };

export function parseGradientAmount(raw: string | null): number {
  const n = Number(raw ?? NaN);
  return Number.isFinite(n) ? Math.min(GRADIENT_AMOUNT.max, Math.max(GRADIENT_AMOUNT.min, Math.round(n))) : GRADIENT_AMOUNT.initial;
}
const DARK = "(prefers-color-scheme: dark)";

export function resolveTheme(pref: ThemePref, systemDark: boolean): "light" | "dark" {
  return pref === "system" ? (systemDark ? "dark" : "light") : pref;
}

export function parseThemePref(raw: string | null): ThemePref {
  return raw === "light" || raw === "dark" ? raw : "system";
}

function loadThemePref(): ThemePref {
  try {
    return parseThemePref(localStorage.getItem(KEY));
  } catch {
    return "system";
  }
}

/** 루트의 data-theme을 정한다. styles.css의 다크 토큰과 Tailwind dark: 변형이 이 속성을 본다. */
function apply(pref: ThemePref) {
  document.documentElement.dataset.theme = resolveTheme(pref, matchMedia(DARK).matches);
}

function loadGradient(): boolean {
  try {
    return localStorage.getItem(GRADIENT_KEY) === "on";
  } catch {
    return false;
  }
}

/** styles.css의 --frame-fill이 이 속성을 본다. */
function applyGradient(on: boolean) {
  if (on) document.documentElement.dataset.gradient = "on";
  else delete document.documentElement.dataset.gradient;
}

function loadAmount(): number {
  try {
    return parseGradientAmount(localStorage.getItem(AMOUNT_KEY));
  } catch {
    return GRADIENT_AMOUNT.initial;
  }
}

function applyAmount(n: number) {
  document.documentElement.style.setProperty("--glow-mix", `${n}%`);
}

/** 앱 시작 때 한 번. 저장된 선택을 적용하고, "시스템"이면 운영체제 설정이 바뀔 때 따라간다. */
export function startTheme() {
  apply(loadThemePref());
  applyGradient(loadGradient());
  applyAmount(loadAmount());
  matchMedia(DARK).addEventListener("change", () => apply(loadThemePref()));
}

export function useThemePref(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState(loadThemePref);
  const set = (p: ThemePref) => {
    try {
      localStorage.setItem(KEY, p);
    } catch {
      // 저장하지 못하면 이번 실행 동안만 적용된다.
    }
    apply(p);
    setPref(p);
  };
  return [pref, set];
}

export function useGradientPref(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(loadGradient);
  const set = (next: boolean) => {
    try {
      localStorage.setItem(GRADIENT_KEY, next ? "on" : "off");
    } catch {
      // 저장하지 못하면 이번 실행 동안만 적용된다.
    }
    applyGradient(next);
    setOn(next);
  };
  return [on, set];
}

export function useGradientAmount(): [number, (n: number) => void] {
  const [amount, setAmount] = useState(loadAmount);
  const set = (n: number) => {
    try {
      localStorage.setItem(AMOUNT_KEY, String(n));
    } catch {
      // 저장하지 못하면 이번 실행 동안만 적용된다.
    }
    applyAmount(n);
    setAmount(n);
  };
  return [amount, set];
}
