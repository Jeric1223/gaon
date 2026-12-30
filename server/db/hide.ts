// AI에게 가는 DB 오류 글에서 접속 비밀(비밀번호·호스트·IP·사용자)을 가린다.
import type { DbConfig } from "../../shared/protocol";

const HIDDEN = "(가림)";
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 낱말로 있는 것만. root가 rootless까지 지우지 않게. */
const word = (s: string) => new RegExp(`(?<![A-Za-z0-9_])${escape(s)}(?![A-Za-z0-9_])`, "gi");

export function hide(text: string, config: Pick<DbConfig, "host" | "user">, password: string): string {
  let out = text;
  if (password) out = password.length >= 4 ? out.replaceAll(password, HIDDEN) : out.replace(word(password), HIDDEN);
  if (config.host) out = out.replace(word(config.host), HIDDEN);
  out = out.replace(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g, HIDDEN).replace(/(?<![\w:])(?=[\da-f:]*\d)(?:[\da-f]{0,4}:){2,7}[\da-f]{0,4}(?![\w:])/gi, HIDDEN);
  if (config.user) out = out.replace(word(config.user), HIDDEN);
  return out;
}
