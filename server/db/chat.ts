// 채팅 하나의 DB 조회 상태: 지금 도는 턴이 조회해도 되는 턴인지, 도는 조회.
import type { OpenDb } from "./driver";
import { mentionBlock } from "./mentions";
import { DbReader } from "./reader";
import { callDbTool, DB_SERVER, DB_TOOLS, type DbToolHost, type DbToolName, dbToolServer } from "./tools";

export class DbChat {
  readonly reader: DbReader;
  private turns: { remote: boolean }[] = [];
  private host: DbToolHost;

  constructor(host: Omit<DbToolHost, "refuse" | "reader">, open?: OpenDb) {
    this.reader = new DbReader(open);
    this.host = { ...host, open, reader: this.reader, refuse: () => this.refuse() };
  }

  /** 턴을 연다. remote는 폰·봇에서 온 말로 시작한 턴. 돌려주는 함수로 닫는다. */
  begin(remote: boolean): () => void {
    const turn = { remote };
    this.turns.push(turn);
    return () => void (this.turns = this.turns.filter((t) => t !== turn));
  }

  private refuse(): string | undefined {
    if (!this.turns.length) return "지금은 DB를 조회할 수 없습니다";
    if (this.turns.some((t) => t.remote)) return "폰·봇에서 온 말로 시작한 응답에서는 DB를 조회할 수 없습니다. 맥에서 다시 물어 주세요";
  }

  /** 글에서 `#접속.테이블`을 찾아 AI에게 함께 줄 구조. 없으면 빈 글. */
  async mention(text: string): Promise<string> {
    if (!/(?<!\S)#\S/.test(text)) return "";
    return mentionBlock(text, await this.host.allowed(), this.host.password, this.reader);
  }

  /** 세션에 싣는 것. */
  session() {
    return {
      tools: () => dbToolServer(this.host),
      allowed: DB_TOOLS.map((t) => `mcp__${DB_SERVER}__${t}`),
      /** 가짜 하네스와 테스트가 도구를 부른다. */
      call: (name: DbToolName, args: Parameters<typeof callDbTool>[2], signal?: AbortSignal) => callDbTool(this.host, name, args, signal),
    };
  }
}
export type DbSessionTools = ReturnType<DbChat["session"]>;
