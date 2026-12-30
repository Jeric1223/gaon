// DB 도구 결과의 첫 줄(접속 이름·행 수·시간). 화면은 도구 결과 원문 대신 이 줄만 받는다.
import type { DbToolInfo } from "../../shared/protocol";

export const asText = (info: DbToolInfo): string => JSON.stringify({ gaon_db: info });

/** 결과의 첫 줄이 그 모양이면 읽는다. 다른 도구도 흉내 낼 수 있으니 화면은 도구 이름이 DB 도구일 때만 믿는다. */
export function toolInfo(output: string): DbToolInfo | undefined {
  if (!output.startsWith('{"gaon_db":')) return;
  try {
    const i = (JSON.parse(output.slice(0, (output + "\n").indexOf("\n"))) as { gaon_db?: Partial<DbToolInfo> }).gaon_db;
    if (typeof i?.connId !== "string" || typeof i.name !== "string") return;
    return { connId: i.connId, name: i.name, ...(typeof i.rows === "number" ? { rows: i.rows } : {}), ...(typeof i.ms === "number" ? { ms: i.ms } : {}), ...(i.cut ? { cut: true } : {}) };
  } catch {
    return;
  }
}
