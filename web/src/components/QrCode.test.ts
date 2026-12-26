import { expect, test } from "bun:test";
import { encode } from "uqr";
import { qrPath } from "./QrCode";

const LINK = `gaon://pair?host=192.168.0.5,100.64.0.9&port=7778&ticket=${"aB3_-".repeat(6)}xy`;

test("QR의 검은 칸을 빠짐없이 그리고, 둘레에 4칸을 비운다", () => {
  const { size, d } = qrPath(LINK);
  const cells = new Set([...d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map((m) => `${m[1]},${m[2]}`));
  const { data } = encode(LINK, { ecc: "M", border: 4 });
  expect(data).toHaveLength(size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) expect(cells.has(`${x},${y}`)).toBe(data[y]![x]!);
  for (const c of cells) for (const n of c.split(",").map(Number)) expect(n >= 4 && n < size - 4).toBe(true);
});

test("글이 다르면 QR도 다르다", () => {
  expect(qrPath(LINK).d).not.toBe(qrPath(`${LINK}z`).d);
});
