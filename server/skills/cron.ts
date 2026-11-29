/** 5칸 cron(분 시 일 월 요일)의 한 칸: 허용 범위 안의 숫자 집합. 쓸 수 없는 칸이면 null. */
function field(text: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const m = part.match(/^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/);
    if (!m) return null;
    const lo = m[1] === "*" ? min : Number(m[2]);
    const hi = m[1] === "*" ? max : m[3] !== undefined ? Number(m[3]) : m[4] !== undefined ? max : lo;
    const step = m[4] !== undefined ? Number(m[4]) : 1;
    if (lo < min || hi > max || lo > hi || step < 1) return null;
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

/** 표준 cron 식이 그 시각(분 단위, 로컬 시간)에 맞는지. 요일 0과 7은 일요일. 잘못된 식은 false. */
export function cronMatches(expr: string, at: Date): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [min, hour, dom, mon, dow] = [field(parts[0], 0, 59), field(parts[1], 0, 23), field(parts[2], 1, 31), field(parts[3], 1, 12), field(parts[4], 0, 7)];
  if (!min || !hour || !dom || !mon || !dow) return false;
  if (!min.has(at.getMinutes()) || !hour.has(at.getHours()) || !mon.has(at.getMonth() + 1)) return false;
  const day = at.getDay();
  const domOk = dom.has(at.getDate());
  const dowOk = dow.has(day) || (day === 0 && dow.has(7));
  // 표준 cron: 일과 요일이 둘 다 제한돼 있으면 둘 중 하나만 맞아도 된다.
  return parts[2] !== "*" && parts[4] !== "*" ? domOk || dowOk : domOk && dowOk;
}
