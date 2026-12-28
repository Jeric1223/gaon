import { expect, test } from "bun:test";
import { extractSeeds, hueGap } from "./extract";

type Px = [number, number, number, number?];
const image = (...parts: [Px, number][]) =>
  new Uint8ClampedArray(parts.flatMap(([[r, g, b, a = 255], n]) => Array.from({ length: n }, () => [r, g, b, a]).flat()));
const RED: Px = [220, 40, 40];
const GREEN: Px = [30, 160, 70];
const BLUE: Px = [40, 90, 220];
const YELLOW: Px = [235, 190, 20];

test("단색이면 후보 하나", () => {
  const seeds = extractSeeds(image([RED, 100]));
  expect(seeds).toHaveLength(1);
  expect(hueGap(seeds[0]!.h, 27)).toBeLessThan(10);
});

test("여러 색이면 많이 쓰인 순서로 셋까지", () => {
  const seeds = extractSeeds(image([BLUE, 50], [RED, 30], [GREEN, 20], [YELLOW, 10]));
  expect(seeds).toHaveLength(3);
  expect(hueGap(seeds[0]!.h, 264)).toBeLessThan(10);
  expect(hueGap(seeds[1]!.h, 27)).toBeLessThan(10);
});

test("투명·흰색·검정·회색 픽셀은 세지 않는다", () => {
  const seeds = extractSeeds(image([[255, 0, 0, 0], 500], [[255, 255, 255], 200], [[0, 0, 0], 200], [[128, 128, 128], 200], [BLUE, 30]));
  expect(seeds).toHaveLength(1);
  expect(hueGap(seeds[0]!.h, 264)).toBeLessThan(10);
});

test("흑백 이미지는 무채색", () => {
  expect(extractSeeds(image([[0, 0, 0], 50], [[255, 255, 255], 50], [[120, 120, 120], 50]))).toEqual([{ h: 0, c: 0 }]);
});

test("전부 투명하면 후보가 없다", () => {
  expect(extractSeeds(image([[10, 20, 30, 0], 50]))).toEqual([]);
});
