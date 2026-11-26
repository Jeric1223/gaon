import { expect, test } from "bun:test";
import { composeMessage, readAttachment } from "./attach";

test("이미지 파일은 base64 이미지 첨부가 된다", async () => {
  const a = await readAttachment(new File([new Uint8Array([104, 105])], "a.png", { type: "image/png" }));
  expect(a).toEqual({ kind: "image", name: "a.png", mediaType: "image/png", data: "aGk=" });
});

test("텍스트 파일은 내용을 읽는다", async () => {
  const a = await readAttachment(new File(["const x = 1;\n"], "x.ts", { type: "" }));
  expect(a).toEqual({ kind: "text", name: "x.ts", text: "const x = 1;\n" });
});

test("너무 크거나 바이너리인 파일은 이유를 돌려준다", async () => {
  expect(await readAttachment(new File([new Uint8Array(6 * 1024 * 1024)], "big.png", { type: "image/png" }))).toBeTypeOf("string");
  expect(await readAttachment(new File([new Uint8Array([0, 1, 2])], "a.bin", { type: "application/octet-stream" }))).toBeTypeOf("string");
  expect(await readAttachment(new File([new Uint8Array([1])], "a.gif", { type: "image/tiff" }))).toBeTypeOf("string");
});

test("composeMessage는 텍스트 파일을 코드 블록으로 붙이고 이미지는 따로 모은다", () => {
  const m = composeMessage("봐 줘", [
    { kind: "text", name: "x.ts", text: "const x = 1;" },
    { kind: "image", name: "a.png", mediaType: "image/png", data: "aGk=" },
  ]);
  expect(m.text).toBe("봐 줘\n\n`x.ts`\n```\nconst x = 1;\n```");
  expect(m.images).toEqual([{ data: "aGk=", mediaType: "image/png" }]);
});

test("composeMessage는 첨부가 없으면 글을 그대로 둔다", () => {
  expect(composeMessage("hi", [])).toEqual({ text: "hi", images: [] });
});
