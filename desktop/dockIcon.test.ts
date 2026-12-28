import { expect, test } from "bun:test";
import { parseDockPng } from "./dockIcon";

function png(width: number, height: number) {
  const b = Buffer.alloc(40);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(b);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
const url = (b: Buffer) => `data:image/png;base64,${b.toString("base64")}`;

test("256×256 PNG만 받고 null은 원래 아이콘이다", () => {
  expect(parseDockPng(url(png(256, 256)))).toEqual(png(256, 256));
  expect(parseDockPng(null)).toBeNull();
});

test("형식·크기가 다른 값은 무시한다", () => {
  const bad = [
    undefined, 1, {}, "", "/etc/passwd",
    url(png(512, 512)),
    url(png(256, 255)),
    url(Buffer.from("not a png but long enough to pass the length check.....")),
    url(png(256, 256)).replace("image/png", "image/svg+xml"),
    `${url(png(256, 256))}<`,
    `data:image/png;base64,${"A".repeat(500_000)}`,
  ];
  for (const v of bad) expect(parseDockPng(v)).toBeUndefined();
});
