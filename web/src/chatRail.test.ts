import { expect, test } from "bun:test";
import { railLabels } from "./chatRail";

test("보낸 메시지만 한 줄로 줄여 순서대로 눈금이 된다", () => {
  const labels = railLabels([
    { role: "user", text: "첫  줄\n둘째 줄" },
    { role: "assistant", text: "답" },
    { role: "user", text: "", images: [{ data: "a", mediaType: "image/png" }, { data: "b", mediaType: "image/png" }] },
    { role: "user", text: "가".repeat(100) },
  ]);
  expect(labels).toEqual(["첫 줄 둘째 줄", "[이미지 2장]", `${"가".repeat(80)}…`]);
});
