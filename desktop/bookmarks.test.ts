import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readChromeBookmarks } from "./bookmarks";

const dir = await mkdtemp(path.join(tmpdir(), "gaon-bookmarks-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

const url = (name: string, u: string) => ({ type: "url", name, url: u });
const folder = (name: string, ...children: unknown[]) => ({ type: "folder", name, children });
async function profile(id: string, roots: unknown) {
  await mkdir(path.join(dir, id), { recursive: true });
  await writeFile(path.join(dir, id, "Bookmarks"), typeof roots === "string" ? roots : JSON.stringify({ roots }));
}

test("프로필별로 북마크바는 바로, 기타는 폴더로 읽고 http·https만 남긴다", async () => {
  await writeFile(path.join(dir, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { name: "업무" } } } }));
  await profile("Default", {
    bookmark_bar: folder("북마크바", url("문서", "https://a.example/"), url("스크립트", "javascript:alert(1)"), url("설정", "chrome://settings"), folder("빈 폴더"), folder("사내", url("", "http://b.example/"))),
    other: folder("기타", url("기타 것", "https://c.example/")),
    synced: folder("모바일"),
  });
  await profile("Profile 2", "깨진 파일");
  await profile("System Profile", { bookmark_bar: folder("x", url("y", "https://y.example/")) });
  expect(await readChromeBookmarks(dir)).toEqual([
    {
      id: "Default",
      name: "업무",
      items: [
        { name: "문서", url: "https://a.example/" },
        { name: "사내", children: [{ name: "http://b.example/", url: "http://b.example/" }] },
        { name: "기타", children: [{ name: "기타 것", url: "https://c.example/" }] },
      ],
    },
  ]);
});

test("크롬에 저장된 파비콘을 붙인다. 같은 주소가 없으면 같은 사이트의 것을 쓴다", async () => {
  await profile("Profile 3", { bookmark_bar: folder("북마크바", url("a", "https://icon.example/a"), url("b", "https://icon.example/b"), url("c", "https://icon.example.org/")) });
  const db = new DatabaseSync(path.join(dir, "Profile 3", "Favicons"));
  db.exec("CREATE TABLE icon_mapping(page_url TEXT, icon_id INTEGER); CREATE TABLE favicon_bitmaps(icon_id INTEGER, image_data BLOB, width INTEGER)");
  db.exec("INSERT INTO icon_mapping VALUES ('https://icon.example/a', 1); INSERT INTO favicon_bitmaps VALUES (1, x'01', 16), (1, x'02', 32)");
  db.close();
  const items = (await readChromeBookmarks(dir)).find((p) => p.id === "Profile 3")!.items;
  expect(items.map((b) => b.icon)).toEqual(["data:image/png;base64,Ag==", "data:image/png;base64,Ag==", undefined]);
});

test("크롬이 없으면 빈 목록", async () => {
  expect(await readChromeBookmarks(path.join(dir, "없음"))).toEqual([]);
});
