// 채팅용 작은 마크다운 파서. HTML은 해석하지 않고 링크는 http(s)만 허용한다.
export type Block =
  | { t: "heading"; level: number; text: string }
  | { t: "code"; lang: string; text: string }
  | { t: "ul" | "ol"; items: string[] }
  | { t: "quote"; text: string }
  /** rows의 칸 수는 head와 같게 맞춘다. */
  | { t: "table"; head: string[]; align: Align[]; rows: string[][] }
  | { t: "p"; text: string };

export type Align = "left" | "center" | "right" | null;

export type Inline =
  | { k: "text"; text: string }
  | { k: "code"; text: string }
  | { k: "bold"; text: string }
  | { k: "link"; text: string; href: string };

/** 표 한 줄을 칸으로 나눈다. 양끝의 |는 없어도 되고, \|는 글자 |다. 칸 안의 <br>은 줄바꿈으로 본다. */
function splitRow(line: string): string[] {
  const cells = line.trim().replace(/^\|/, "").split(/(?<!\\)\|/);
  if (cells.length > 1 && !cells.at(-1)!.trim()) cells.pop();
  return cells.map((c) => c.trim().replaceAll("\\|", "|").replace(/<br ?\/?>/gi, "\n"));
}

/** 표 머리 바로 아래의 |---|:-:| 줄이면 칸별 정렬, 아니면 null. */
function tableAlign(line: string | undefined): Align[] | null {
  if (!line?.includes("|")) return null;
  const cells = splitRow(line);
  if (!cells.every((c) => /^:?-+:?$/.test(c))) return null;
  return cells.map((c) => (c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : c.startsWith(":") ? "left" : null));
}

export function parseBlocks(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.split(/\r?\n/);
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: "p", text: para.join("\n") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^```(\S*)\s*$/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      // 스트리밍 중에는 닫는 펜스가 없을 수 있다. 끝까지를 코드로 본다.
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i]!); i++) body.push(lines[i]!);
      blocks.push({ t: "code", lang: fence[1]!, text: body.join("\n") });
      continue;
    }
    // 스트리밍 중 머리 줄만 온 동안은 문단이었다가, 구분 줄이 오면 표가 된다.
    const align = line.includes("|") ? tableAlign(lines[i + 1]) : null;
    const head = align ? splitRow(line) : [];
    if (align && head.length === align.length) {
      flush();
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes("|"); i++) {
        const cells = splitRow(lines[i]!);
        rows.push(head.map((_, j) => cells[j] ?? ""));
      }
      i--;
      blocks.push({ t: "table", head, align, rows });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({ t: "heading", level: h[1]!.length, text: h[2]! });
      continue;
    }
    const li = /^\s*(?:([-*])|(\d+)\.)\s+(.*)$/.exec(line);
    if (li) {
      flush();
      const t = li[1] ? "ul" : "ol";
      const last = blocks.at(-1);
      if (last && last.t === t) last.items.push(li[3]!);
      else blocks.push({ t, items: [li[3]!] });
      continue;
    }
    const q = /^>\s?(.*)$/.exec(line);
    if (q) {
      flush();
      const last = blocks.at(-1);
      if (last && last.t === "quote") last.text += `\n${q[1]}`;
      else blocks.push({ t: "quote", text: q[1]! });
      continue;
    }
    if (!line.trim()) flush();
    else para.push(line);
  }
  flush();
  return blocks;
}

const INLINE = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of src.matchAll(INLINE)) {
    if (m.index! > at) out.push({ k: "text", text: src.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ k: "code", text: m[1] });
    else if (m[2] !== undefined) out.push({ k: "bold", text: m[2] });
    else out.push({ k: "link", text: m[3]!, href: m[4]! });
    at = m.index! + m[0].length;
  }
  if (at < src.length) out.push({ k: "text", text: src.slice(at) });
  return out;
}
