import { expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openWorkspace } from "../workspace/workspace";
import { saveFile, viewFile } from "./view";

async function file(bytes: Buffer) {
  const dir = await mkdtemp(path.join(tmpdir(), "enc-"));
  const abs = path.join(dir, "a.txt");
  await writeFile(abs, bytes);
  const ws = await openWorkspace(dir);
  return {
    view: () => viewFile(ws, "a.txt"),
    save: (text: string, base: string) => saveFile(ws, "a.txt", text, base),
    hex: async () => (await readFile(abs)).toString("hex"),
  };
}

// 브라우저 textarea는 값의 CRLF·CR을 LF로 바꿔 돌려준다.
const textarea = (s: string) => s.replace(/\r\n?/g, "\n");

const utf8 = (s: string) => Buffer.from(s, "utf8");
const bom8 = (s: string) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8(s)]);
const le = (s: string) => Buffer.from("\ufeff" + s, "utf16le");
const be = (s: string) => le(s).swap16();

const EDITABLE: [string, (s: string) => Buffer, string][] = [
  ["UTF-8", utf8, "\n"],
  ["UTF-8 BOM", bom8, "\n"],
  ["UTF-16 LE BOM", le, "\n"],
  ["UTF-16 BE BOM", be, "\n"],
  ["UTF-8 CRLF", utf8, "\r\n"],
  ["UTF-8 BOM CRLF", bom8, "\r\n"],
  ["UTF-16 LE BOM CRLF", le, "\r\n"],
];

for (const [name, encode, eol] of EDITABLE) {
  const original = encode(["첫 줄", "둘째 줄", ""].join(eol));
  const edited = encode(["첫 줄", "고친 줄", ""].join(eol));

  test(`${name}: 고치지 않고 저장하면 바이트가 그대로다`, async () => {
    const f = await file(original);
    const v = await f.view();
    if (v.kind !== "text") throw new Error(`text가 아니라 ${v.kind}`);
    // BOM은 편집기에 글자로 보이지 않는다.
    expect(v.text.startsWith("첫 줄")).toBe(true);
    await f.save(textarea(v.text), v.text);
    expect(await f.hex()).toBe(original.toString("hex"));
  });

  test(`${name}: 한 줄을 고쳐 저장하면 인코딩·BOM·줄바꿈이 유지된다`, async () => {
    const f = await file(original);
    const v = await f.view();
    if (v.kind !== "text") throw new Error(`text가 아니라 ${v.kind}`);
    await f.save(textarea(v.text).replace("둘째 줄", "고친 줄"), v.text);
    expect(await f.hex()).toBe(edited.toString("hex"));
  });
}

// "한글\n둘째 줄\n"의 CP949(EUC-KR) 바이트
const CP949 = Buffer.from("c7d1b1db0ab5d1c2b020c1d90a", "hex");

const READONLY: [string, Buffer][] = [
  ["CP949(EUC-KR)", CP949],
  ["디코딩 안 되는 바이트", Buffer.concat([utf8("정상\n"), Buffer.from([0xff, 0xfe, 0x80]), utf8("\n")])],
  ["BOM 뒤가 깨진 UTF-8", Buffer.concat([bom8("a\n"), Buffer.from([0xc0, 0x0a])])],
  ["짝 없는 서로게이트가 있는 UTF-16", Buffer.from([0xff, 0xfe, 0x00, 0xd8, 0x41, 0x00])],
  ["CRLF·LF가 섞인 파일", utf8("a\r\nb\nc\r\n")],
  ["CR만 있는 파일", utf8("a\rb\r")],
];

for (const [name, original] of READONLY) {
  test(`${name}: 읽기 전용으로 열고 저장을 거부한다`, async () => {
    const f = await file(original);
    const v = await f.view();
    if (v.kind !== "text") throw new Error(`text가 아니라 ${v.kind}`);
    expect((v as { readOnly?: string }).readOnly).toBeString();
    // 고치지 않았든 고쳤든 쓰지 않는다.
    await expect(f.save(textarea(v.text), v.text)).rejects.toThrow("읽기 전용");
    await expect(f.save("덮어씀\n", v.text)).rejects.toThrow("읽기 전용");
    expect(await f.hex()).toBe(original.toString("hex"));
  });
}

test("바이너리 파일은 저장 요청이 와도 쓰지 않는다", async () => {
  const original = Buffer.from([0x4d, 0x5a, 0x00, 0x90, 0xff]);
  const f = await file(original);
  expect((await f.view()).kind).toBe("binary");
  await expect(f.save("x", original.toString("utf8"))).rejects.toThrow("읽기 전용");
  expect(await f.hex()).toBe(original.toString("hex"));
});
