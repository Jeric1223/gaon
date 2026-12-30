// 크롬이 저장해 둔 파비콘을 읽는다. 사이트에 묻지 않는다. 크롬이 파일을 잠그므로 임시 폴더에 베껴서 연다.
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const ICON_MAX = 30_000;

/** 주소 → data URL. 같은 주소의 아이콘이 없으면 같은 사이트의 것을 쓴다. 읽지 못하면 빈 Map. */
export async function readFavicons(file: string, urls: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const dir = await mkdtemp(path.join(tmpdir(), "gaon-favicons-"));
  try {
    const copy = path.join(dir, "Favicons");
    await copyFile(file, copy);
    const db = new DatabaseSync(copy);
    try {
      const exact = db.prepare("SELECT icon_id FROM icon_mapping WHERE page_url = ? LIMIT 1");
      // '0'은 '/' 바로 다음 글자라, 이 범위가 그 사이트의 모든 주소다.
      const site = db.prepare("SELECT icon_id FROM icon_mapping WHERE page_url >= ? AND page_url < ? LIMIT 1");
      const image = db.prepare("SELECT image_data FROM favicon_bitmaps WHERE icon_id = ? AND length(image_data) BETWEEN 1 AND ? ORDER BY abs(width - 32) LIMIT 1");
      for (const url of urls) {
        const origin = URL.parse(url)?.origin;
        const row = exact.get(url) ?? (origin ? site.get(`${origin}/`, `${origin}0`) : undefined);
        const data = row && image.get(row.icon_id as number, ICON_MAX)?.image_data;
        if (data) found.set(url, `data:image/png;base64,${Buffer.from(data as Uint8Array).toString("base64")}`);
      }
    } finally {
      db.close();
    }
  } catch {
    // 아이콘은 없어도 된다.
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return found;
}
