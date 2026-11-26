import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { BRAND } from "../shared/brand";

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** 헤더(BRAND.tokenHeader) 또는 WS 쿼리 ?token= 로 전달된 로컬 토큰 검증 */
export function verifyLocalToken(req: IncomingMessage, token: string): boolean {
  const header = req.headers[BRAND.tokenHeader];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const fromQuery = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("token");
  const given = fromHeader ?? fromQuery;
  return typeof given === "string" && safeEqual(given, token);
}
