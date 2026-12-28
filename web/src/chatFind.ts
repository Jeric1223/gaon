/** 글 조각 안의 자리: [몇 번째 조각, 그 안의 위치]. */
export type Spot = [part: number, offset: number];

/**
 * 이어진 글 조각(한 문단이 굵은 글·코드로 나뉜 것)에서 query를 대소문자 없이 찾는다.
 * 조각 경계에 걸친 것도 찾는다. 겹치는 것은 앞의 것만 센다.
 */
export function matchesIn(parts: string[], query: string): { start: Spot; end: Spot }[] {
  if (!query) return [];
  // 소문자로 바꾸며 길이가 달라지는 글자가 있으면 위치가 어긋나므로 그 글은 그대로 비교한다.
  const lower = (s: string) => (s.toLowerCase().length === s.length ? s.toLowerCase() : s);
  const text = lower(parts.join(""));
  const needle = lower(query);
  const starts: number[] = [];
  parts.reduce((at, p) => (starts.push(at), at + p.length), 0);
  // end는 마지막 글자 다음 자리라, 조각 끝에 딱 맞으면 다음 조각으로 넘기지 않는다.
  const spot = (at: number, end: boolean): Spot => {
    let i = parts.length - 1;
    while (i > 0 && (end ? starts[i]! >= at : starts[i]! > at)) i--;
    return [i, at - starts[i]!];
  };
  const out: { start: Spot; end: Spot }[] = [];
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) out.push({ start: spot(at, false), end: spot(at + needle.length, true) });
  return out;
}
