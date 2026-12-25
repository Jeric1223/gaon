import type { MenuItemConstructorOptions } from "electron";
import { BRAND } from "../shared/brand";
import { TRAY_MAX, type TrayItem } from "../shared/tray";

const SECTIONS: [TrayItem["kind"], string][] = [
  ["waiting", "확인 필요"],
  ["working", "진행 중"],
  ["unread", "새 답"],
];
const PER_SECTION = 10;
const TITLE_MAX = 60;

const id = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const label = (v: string) => {
  const line = v.replace(/\s+/g, " ").trim();
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX)}…` : line;
};

/** 렌더러가 보낸 값을 확인한다. 배열이 아니면 null, 모양이 틀린 항목은 버리고 개수·길이를 자른다. */
export function parseTrayItems(raw: unknown): TrayItem[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, TRAY_MAX).flatMap((x: unknown): TrayItem[] => {
    if (typeof x !== "object" || x === null) return [];
    const { kind, workspaceId, chatId, title, detail } = x as Record<string, unknown>;
    if (!SECTIONS.some(([k]) => k === kind) || !id(workspaceId, 4096) || !id(chatId, 200) || typeof title !== "string") return [];
    return [{ kind: kind as TrayItem["kind"], workspaceId, chatId, title: label(title) || "채팅", ...(typeof detail === "string" && detail.trim() ? { detail: label(detail) } : {}) }];
  });
}

const count = (items: TrayItem[], kind: TrayItem["kind"]) => items.filter((i) => i.kind === kind).length;

/** 아이콘 옆 글자. 도는 것은 "2", 기다리는 것은 "!1", 둘 다면 "!1 · 2". 새 답만 있으면 아이콘만 둔다. */
export function trayTitle(items: TrayItem[]): string {
  const waiting = count(items, "waiting");
  const working = count(items, "working");
  return [waiting ? `!${waiting}` : "", working ? `${working}` : ""].filter(Boolean).join(" · ");
}

export function trayTooltip(items: TrayItem[]): string {
  const parts = SECTIONS.flatMap(([kind, name]) => (count(items, kind) ? [`${name} ${count(items, kind)}`] : []));
  return [BRAND.name, ...parts].join(" · ");
}

/** 항목은 채팅을 열기만 한다. 승인·거절은 앱의 화면에서만 한다. */
export function trayMenu(items: TrayItem[], on: { reveal(i: TrayItem): void; open(): void; quit(): void }): MenuItemConstructorOptions[] {
  // Electron 메뉴는 &를 단축 글자 표시로 읽어 지운다.
  const text = (i: TrayItem) => (i.detail ? `${i.title} — ${i.detail}` : i.title).replaceAll("&", "&&");
  const sections = SECTIONS.flatMap(([kind, name]): MenuItemConstructorOptions[] => {
    const list = items.filter((i) => i.kind === kind);
    if (!list.length) return [];
    return [
      { label: `${name} ${list.length}`, enabled: false },
      ...list.slice(0, PER_SECTION).map((i) => ({ label: text(i), click: () => on.reveal(i) })),
      ...(list.length > PER_SECTION ? [{ label: `외 ${list.length - PER_SECTION}개`, enabled: false }] : []),
      { type: "separator" },
    ];
  });
  return [
    ...(sections.length ? sections : [{ label: "진행 중인 작업 없음", enabled: false }, { type: "separator" as const }]),
    { label: `${BRAND.name} 열기`, click: () => on.open() },
    { label: "종료", click: () => on.quit() },
  ];
}
