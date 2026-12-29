import { expect, test } from "bun:test";
import { buildHandoff, LINKS_MAX, TEXT_MAX } from "./handoff";

const at = new Date("2026-12-29T01:02:03Z");

test("주소와 글에 섞인 주소의 비밀일 수 있는 부분을 가린다", () => {
  const got = buildHandoff("https://user:CANARY1@a.example/p?token=CANARY2#CANARY3", "k", at, {
    text: "보기 https://a.example/x?sig=CANARY4 끝",
    links: ["https://a.example/y?key=CANARY5"],
    cut: false,
    canWiden: true,
  });
  expect(JSON.stringify(got)).not.toContain("CANARY");
  expect(got).toMatchObject({ pageKey: "k", at: "2026-12-29T01:02:03.000Z", canWiden: true, cut: false });
  expect(got.text.startsWith("보기 https://a.example/x?sig=")).toBe(true);
});

test("가린 뒤에 자르고 잘렸음을 알린다", () => {
  const head = "가".repeat(TEXT_MAX - 30);
  const got = buildHandoff("https://a.example/", "k", at, { text: `${head} https://a.example/?k=${"CANARY".repeat(10)}`, links: Array(LINKS_MAX + 5).fill("https://a.example/"), cut: false, canWiden: false });
  expect(got.text.length).toBeLessThanOrEqual(TEXT_MAX);
  expect(got.text).not.toContain("CANARY");
  expect(got.links).toHaveLength(LINKS_MAX);
  expect(buildHandoff("https://a.example/", "k", at, { text: "가".repeat(TEXT_MAX + 1), links: [], cut: false, canWiden: false }).cut).toBe(true);
});
