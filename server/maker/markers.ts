import type { PackManifest } from "../../shared/pack";
import type { SkillDraft } from "../../shared/maker";
import { packSchema } from "../packs/schema";
import { NAME_RE } from "../skills/store";

export interface Marker {
  skillSuggest?: SkillDraft;
  packDraft?: PackManifest;
}

const OPEN = /<<(skill-suggest|pack-draft) (?=\{)/g;
const CLOSE = "}>>";

function asSkillDraft(v: unknown): SkillDraft | null {
  const d = v as Record<string, unknown> | null;
  if (!d || typeof d.name !== "string" || !NAME_RE.test(d.name)) return null;
  if (typeof d.description !== "string" || typeof d.body !== "string") return null;
  if (d.schedule !== undefined && typeof d.schedule !== "string") return null;
  return { name: d.name, description: d.description, body: d.body, ...(d.schedule ? { schedule: d.schedule } : {}) };
}

/**
 * 에이전트 응답에서 `<<skill-suggest {json}>>`, `<<pack-draft {json}>>`을 찾는다.
 * 깨진 JSON이나 형식이 틀린 초안은 건너뛴다. JSON 문자열 안의 `}>>`는 파싱이 되는 첫 끝점을 택해 처리한다.
 */
export function parseMarkers(text: string): Marker[] {
  const out: Marker[] = [];
  OPEN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = OPEN.exec(text))) {
    const start = m.index + m[0].length;
    let json: unknown;
    let end = -1;
    for (let i = text.indexOf(CLOSE, start); i >= 0; i = text.indexOf(CLOSE, i + 1)) {
      try {
        json = JSON.parse(text.slice(start, i + 1));
        end = i + CLOSE.length;
        break;
      } catch {
        // 더 뒤의 끝점을 시도
      }
    }
    if (end < 0) continue;
    OPEN.lastIndex = end;
    if (m[1] === "skill-suggest") {
      const skill = asSkillDraft(json);
      if (skill) out.push({ skillSuggest: skill });
    } else {
      const pack = packSchema.safeParse(json);
      if (pack.success) out.push({ packDraft: pack.data });
    }
  }
  return out;
}
