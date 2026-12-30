/** CSV·TSV를 행 배열로 읽는다(RFC 4180: 따옴표 안의 구분자·줄바꿈, ""는 따옴표 하나). maxRows개까지만. */
export function parseDelimited(text: string, sep: string, maxRows = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') (cell += '"'), i++;
      else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === sep) row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if ((cell !== "" || row.length > 0) && rows.length < maxRows) rows.push([...row, cell]);
  return rows;
}

/** 행들을 CSV로(RFC 4180). NULL은 빈 칸, 빈 문자열은 ""로 적어 구분한다. */
export function toCsv(columns: string[], rows: (string | null)[][]): string {
  const cell = (v: string | null) => (v === null ? "" : v === "" || /[",\r\n]|^\s|\s$/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  return [columns, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
