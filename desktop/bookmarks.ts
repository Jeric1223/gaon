// 크롬 즐겨찾기를 읽는다(읽기 전용). 창은 경로를 고르지 못하고, http·https 주소와 이름만 받는다.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { readFavicons } from "./favicons";
import type { Bookmark, BookmarkProfile } from "../shared/bookmarks";

const NAME_MAX = 200;
const DEPTH_MAX = 20;

const isWeb = (url: string) => ["http:", "https:"].includes(URL.parse(url)?.protocol ?? "");
const text = (v: unknown) => (typeof v === "string" ? v.slice(0, NAME_MAX) : "");
const urls = (items: Bookmark[]): string[] => items.flatMap((b) => (b.url ? [b.url] : urls(b.children ?? [])));
const withIcons = (items: Bookmark[], icons: Map<string, string>): Bookmark[] =>
  items.map((b) => (b.url ? { ...b, ...(icons.has(b.url) && { icon: icons.get(b.url)! }) } : { ...b, children: withIcons(b.children ?? [], icons) }));
const json = async (file: string): Promise<any> => readFile(file, "utf8").then(JSON.parse).catch(() => null);

function parse(node: any, depth: number): Bookmark | null {
  if (node?.type === "url") return typeof node.url === "string" && isWeb(node.url) ? { name: text(node.name) || node.url.slice(0, NAME_MAX), url: node.url } : null;
  if (node?.type !== "folder" || depth >= DEPTH_MAX || !Array.isArray(node.children)) return null;
  const children = node.children.map((c: unknown) => parse(c, depth + 1)).filter(Boolean) as Bookmark[];
  return children.length ? { name: text(node.name), children } : null;
}

/** chromeDir: 크롬의 사용자 데이터 폴더. 즐겨찾기가 있는 프로필만 돌려준다. 크롬이 없으면 []. */
export async function readChromeBookmarks(chromeDir: string): Promise<BookmarkProfile[]> {
  const names = (await json(path.join(chromeDir, "Local State")))?.profile?.info_cache ?? {};
  const dirs = (await readdir(chromeDir).catch(() => [])).filter((d) => d === "Default" || /^Profile \d+$/.test(d)).sort();
  const profiles = await Promise.all(
    dirs.map(async (id) => {
      const roots = (await json(path.join(chromeDir, id, "Bookmarks")))?.roots ?? {};
      // 북마크바의 것은 바로 보이고, 기타·모바일은 폴더로 보인다.
      const bar = parse(roots.bookmark_bar, 0)?.children ?? [];
      const rest = [roots.other, roots.synced].map((r) => parse(r, 0)).filter(Boolean) as Bookmark[];
      const items = [...bar, ...rest];
      const icons = items.length ? await readFavicons(path.join(chromeDir, id, "Favicons"), urls(items)) : new Map<string, string>();
      return { id, name: text(names[id]?.name) || id, items: withIcons(items, icons) };
    }),
  );
  return profiles.filter((p) => p.items.length);
}
