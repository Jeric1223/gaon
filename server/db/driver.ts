// DB 드라이버의 공통 모양. 화면·웹소켓을 모른다(나중에 다른 곳에서도 쓴다).
import { readFile } from "node:fs/promises";
import type { DbCell, DbConfig } from "../../shared/protocol";

export interface Page {
  rows: DbCell[][];
  /** 아직 받지 않은 행이 있다. fetch로 이어 받거나 discard로 버린다. */
  more: boolean;
}

export interface Executed extends Page {
  /** 결과 표가 없는 문장이면 null. */
  columns: string[] | null;
  /** 쓰기가 바꾼 행 수. 알 수 없으면 없다. */
  affected?: number;
  /** 결과 표를 여러 개 준 문장(CALL)에서 보여 주지 않은 표의 수. */
  hiddenSets?: number;
}

/** DB 연결 하나. 한 번에 문장 하나만 돈다. 순서는 부르는 쪽이 지킨다. */
export interface DbSession {
  /** 행을 limit개까지 받고 멈춘다. Infinity면 끝까지 받는다. SQL은 고치지 않는다. */
  execute(sql: string, limit: number, params?: string[]): Promise<Executed>;
  /** 멈춰 둔 결과를 이어 받는다. 다시 실행하지 않는다. */
  fetch(limit: number): Promise<Page>;
  /** 멈춰 둔 결과를 버린다. 없으면 아무것도 하지 않는다. */
  discard(): Promise<void>;
  /** 도는 문장을 DB에서 중단한다. 문장의 결과는 execute·fetch가 알린다. */
  cancel(): Promise<void>;
  close(): void;
  /** 우리가 닫지 않았는데 끊겼다. 끊긴 뒤에는 쓰지 않는다. */
  readonly lost: Promise<Error>;
  readonly isLost: boolean;
}

export type OpenDb = (config: DbConfig, password: string) => Promise<DbSession>;

export const CONNECT_TIMEOUT_MS = 10_000;
/** 화면이 버티지 못할 만큼 긴 값은 자르고 표시한다. */
const MAX_CELL = 100_000;
const MAX_BINARY = 256;

export const textCell = (s: string): string => (s.length > MAX_CELL ? `${s.slice(0, MAX_CELL)}… (전체 ${s.length}자)` : s);
export const binaryCell = (b: Buffer): string => `0x${b.subarray(0, MAX_BINARY).toString("hex")}${b.length > MAX_BINARY ? `… (전체 ${b.length}바이트)` : ""}`;

export const isLoopback = (host: string): boolean => host === "localhost" || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);

/** TLS 옵션. 끄면 undefined. */
export async function tlsOptions(config: DbConfig): Promise<{ rejectUnauthorized: boolean; ca?: string } | undefined> {
  if (config.ssl === "off") return undefined;
  if (config.ssl === "require") return { rejectUnauthorized: false };
  if (!config.caFile) return { rejectUnauthorized: true };
  const ca = await readFile(config.caFile, "utf8").catch((e: NodeJS.ErrnoException) => {
    throw new Error(`CA 파일을 읽지 못했습니다: ${config.caFile} (${e.code ?? "알 수 없음"})`);
  });
  return { rejectUnauthorized: true, ca };
}

/** 밖에서 한 번 푸는 약속. */
export function deferred<T>(): { promise: Promise<T>; resolve(v: T): void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** p가 끝나거나 연결이 끊길 때까지. 끊긴 드라이버는 답을 주지 않을 수 있다. */
export const orLost = <T>(p: Promise<T>, lost: Promise<Error>): Promise<T> => Promise.race([p, lost.then((e) => Promise.reject(e))]);
