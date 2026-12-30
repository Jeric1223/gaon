import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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

test("크롬이 없으면 빈 목록", async () => {
  expect(await readChromeBookmarks(path.join(dir, "없음"))).toEqual([]);
});
