import { beforeEach, expect, test } from "bun:test";
import { useZoom } from "./zoom";

beforeEach(() => useZoom.setState({ values: {}, flash: null }));
const values = () => useZoom.getState().values;
const zoom = useZoom.getState().zoom;

test("채팅은 10%씩 70~200%이고 다른 채팅은 그대로, 되돌리면 값을 지운다", () => {
  zoom("chat", "a", "in", 100);
  expect(values()).toEqual({ "chat:a": 110 });
  expect(useZoom.getState().flash).toMatchObject({ key: "chat:a", percent: 110 });
  for (let i = 0; i < 20; i++) zoom("chat", "a", "in", 100);
  expect(values()["chat:a"]).toBe(200);
  for (let i = 0; i < 20; i++) zoom("chat", "a", "out", 100);
  expect(values()["chat:a"]).toBe(70);
  zoom("chat", "a", "reset", 100);
  expect(values()).toEqual({});
});

test("터미널은 1px씩 8~32px이고, 기본이 범위 밖이어도 반대로 가지 않는다", () => {
  for (let i = 0; i < 30; i++) zoom("term", "t", "in", 12);
  expect(values()["term:t"]).toBe(32);
  for (let i = 0; i < 30; i++) zoom("term", "t", "out", 12);
  expect(values()["term:t"]).toBe(8);
  zoom("term", "big", "in", 36);
  expect(values()["term:big"]).toBeUndefined();
  zoom("term", "big", "out", 36);
  expect(values()["term:big"]).toBe(35);
});

test("닫은 탭의 값은 지우고, 터미널 탭을 채팅으로 바꾸면 터미널 크기를 옮긴다", () => {
  zoom("term", "t", "in", 12);
  zoom("chat", "a", "in", 100);
  useZoom.getState().move("term:t", "term:a");
  expect(values()).toEqual({ "chat:a": 110, "term:a": 13 });
  useZoom.getState().drop("chat:a", "term:a");
  expect(values()).toEqual({});
});
