import type { PackManifest, PackMcp } from "../../shared/pack";
import { connectUpstream, type SecretStore, type Upstream } from "../gateway/upstream";

export type Connect = (spec: PackMcp, secrets: SecretStore) => Promise<Upstream>;

export interface PackReader {
  /** widget은 호출한 위젯의 entry. 같은 위젯이 같은 도구를 같은 인자로 부르는 건 10초에 한 번만 허용한다. */
  read(widget: string, name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

const INTERVAL_MS = 10_000;

/** 위젯용 조회기: 팩이 read로 선언한 도구만, 그 도구를 가진 업스트림을 처음 쓸 때 띄워 호출한다. */
export function createPackReader(
  mcp: NonNullable<PackManifest["mcp"]>,
  secrets: SecretStore,
  opts: { connect?: Connect; now?: () => number } = {},
): PackReader {
  const connect = opts.connect ?? connectUpstream;
  const now = opts.now ?? Date.now;
  const upstreams = new Map<string, Promise<Upstream>>();
  const lastCall = new Map<string, number>();

  return {
    async read(widget, name, args) {
      const server = Object.keys(mcp).find((k) => mcp[k]!.tools[name] === "read");
      if (!server) throw new Error(`read 등급 도구가 아닙니다: ${name}`);
      const key = `${widget}\0${name}\0${JSON.stringify(args)}`;
      const prev = lastCall.get(key);
      if (prev !== undefined && now() - prev < INTERVAL_MS) throw new Error(`${name}은 같은 조회를 위젯마다 10초에 한 번만 할 수 있습니다`);
      lastCall.set(key, now());
      let up = upstreams.get(server);
      if (!up) upstreams.set(server, (up = connect(mcp[server]!, secrets)));
      const r = await (await up).callTool(name, args);
      const text = r.content.map((c) => (c.type === "text" ? c.text : "")).join("");
      if (r.isError) throw new Error(`조회 실패(${name}): ${text}`);
      return JSON.parse(text);
    },
    async close() {
      const all = [...upstreams.values()];
      upstreams.clear();
      await Promise.all(all.map(async (p) => (await p).close()));
    },
  };
}
