import { expect, test } from "bun:test";
import { FRAME_CSP, frameDoc, readReply } from "./mermaidFrame";

test("그리는 칸 문서: 맨 앞에 네트워크를 모두 막는 CSP(이미지·글꼴은 data:만), 라이브러리 안의 </script는 깨지지 않게 바꾼다", () => {
  const doc = frameDoc('var x="</script><img src=https://evil>";');
  expect(FRAME_CSP).toContain("default-src 'none'");
  expect(FRAME_CSP).toContain("img-src data:");
  expect(FRAME_CSP).not.toMatch(/https?:|connect-src [^']/);
  expect(doc.indexOf(`content="${FRAME_CSP}"`)).toBeGreaterThan(-1);
  expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<script>"));
  expect(doc).not.toContain('"</script><img');
  expect(doc).toContain('"<\\/script><img');
});

test("readReply: 이 칸에서 온 모양이 맞는 답만 받는다", () => {
  expect(readReply({ id: 3, svg: "<svg/>", width: 120 })).toEqual({ id: 3, svg: "<svg/>", width: 120 });
  expect(readReply({ id: 3, svg: "<svg/>" })).toEqual({ id: 3, svg: "<svg/>" });
  expect(readReply({ id: 4, error: "문법 오류" })).toEqual({ id: 4, error: "문법 오류" });
  expect(readReply({ ready: true })).toEqual({ ready: true });
  expect(readReply({ id: "3", svg: 1 })).toBeNull();
  expect(readReply("문자열")).toBeNull();
  expect(readReply(null)).toBeNull();
});
