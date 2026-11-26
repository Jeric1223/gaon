import { expect, test } from "bun:test";
import { parseMarkers } from "./markers";

const pack = { id: "p", name: "P", description: "", onboarding: [], tabs: [], summary: [] };

test("skill-suggest 마커를 파싱한다", () => {
  const text = `제안드려요.\n<<skill-suggest {"name":"weekly","description":"주간 점검","body":"## 절차"}>>\n끝`;
  expect(parseMarkers(text)).toEqual([{ skillSuggest: { name: "weekly", description: "주간 점검", body: "## 절차" } }]);
});

test("pack-draft 마커를 파싱한다", () => {
  expect(parseMarkers(`<<pack-draft ${JSON.stringify(pack)}>>`)).toEqual([{ packDraft: pack }]);
});

test("여러 개는 등장 순서대로", () => {
  const text = `<<skill-suggest {"name":"a","description":"","body":"x"}>> 중간 <<skill-suggest {"name":"b","description":"","body":"y"}>>`;
  expect(parseMarkers(text).map((m) => m.skillSuggest?.name)).toEqual(["a", "b"]);
});

test("깨진 JSON은 무시하고 뒤의 정상 마커는 살린다", () => {
  const text = `<<skill-suggest {"name":"a",}>> <<skill-suggest {"name":"ok","description":"d","body":"b"}>>`;
  expect(parseMarkers(text).map((m) => m.skillSuggest?.name)).toEqual(["ok"]);
});

test("모양이 틀린 초안(스킬 이름 형식·팩 스키마 위반)은 무시한다", () => {
  expect(parseMarkers(`<<skill-suggest {"name":"Bad Name","description":"","body":"b"}>>`)).toEqual([]);
  expect(parseMarkers(`<<pack-draft {"id":"p"}>>`)).toEqual([]);
});

test("JSON 문자열 안의 >> 는 마커 끝으로 오인하지 않는다", () => {
  const text = `<<skill-suggest {"name":"a","description":"x >> y","body":"b"}>>`;
  expect(parseMarkers(text)[0]?.skillSuggest?.description).toBe("x >> y");
});

test("마커가 없으면 빈 배열", () => {
  expect(parseMarkers("그냥 답변")).toEqual([]);
});
