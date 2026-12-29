/**
 * 팩이 가져오는 SKILL.md가 승인 없이 권한을 넓히거나 명령을 돌릴 수 있는지 본다.
 * 실제 claude CLI에서 확인한 것: 머리말의 allowed-tools·hooks는 `/이름`으로 부르면 묻지 않고 적용되고,
 * 본문의 !`명령`은 읽기 전용이면 allowed-tools 없이도 묻지 않고 돈다.
 */

/** 설명에만 쓰이는 키. 여기 없는 키는 모두 거부한다(새로 생길 키까지). */
const SAFE_KEYS = new Set(["name", "description", "schedule", "argument-hint", "arguments", "disable-model-invocation", "user-invocable", "when_to_use", "license", "version", "metadata"]);

/** 안전하면 undefined, 아니면 이유. YAML을 해석하지 않고 줄 단위로 더 좁게 받는다. */
export function skillRisk(text: string): string | undefined {
  const t = text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  if (/[\r\u0085\u2028\u2029]/.test(t)) return "알 수 없는 줄바꿈";
  if (/!`|(```|~~~)\s*!/.test(t)) return "본문의 명령 실행(!`…`)";
  if (!t.trimStart().startsWith("---")) return undefined;
  const front = /^---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(t)?.[1];
  if (front === undefined) return "읽을 수 없는 머리말";
  let keyed = false;
  for (const line of front.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    // 앞의 키에 딸린 값
    if (keyed && /^([ \t]|-(\s|$))/.test(line)) continue;
    const key = /^([a-z_-]+):(\s|$)/.exec(line)?.[1];
    if (!key || !SAFE_KEYS.has(key)) return `머리말 ${key ?? line.trim().slice(0, 40)}`;
    keyed = true;
  }
  return undefined;
}
