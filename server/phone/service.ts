import { createHash } from "node:crypto";
import { networkInterfaces } from "node:os";
import type { PhoneDevice, PhonePaired } from "../../shared/protocol";
import type { DeviceFlag, DeviceStore } from "../devices/store";
import type { Hub } from "./hub";
import { Pairing } from "./pairing";
import type { Push } from "./push";
import { startPhoneServer, type PhoneServer } from "./server";

export interface PhoneService {
  /** 일회용 페어링 링크를 만든다. 폰 리스너가 닫혀 있으면 연다. */
  pair(opts?: { terminal?: boolean }): Promise<{ link: string; expiresAt: number; pairId: string }>;
  /** 연결된 폰(다른 용도의 기기 키는 빼고). */
  devices(): PhoneDevice[];
  /** 폰 연결을 해제한다: 키를 지우고, 열린 소켓을 끊고, 알림 토큰을 지운다. 폰이 아닌 기기 id면 throw. */
  revoke(id: string): Promise<void>;
  /** 그 폰이 바뀐 파일과 diff를 볼 수 있는지 바꾼다. 열린 접속에도 바로 먹는다. 폰이 아닌 기기 id면 throw. */
  allowChanges(id: string, allow: boolean): Promise<void>;
  /** 그 폰이 권한 모드를 바꾸고 목표를 시작할 수 있는지 바꾼다. allowChanges와 같이 바로 먹는다. */
  allowControl(id: string, allow: boolean): Promise<void>;
  /** 목록이나 접속 상태가 바뀔 때마다 부른다. paired는 방금 링크를 쓴 폰. */
  subscribe(fn: (paired?: PhonePaired) => void): () => void;
  /** 이미 페어링된 폰이 있으면 리스너를 연다(재시작 후에도 붙을 수 있게). */
  start(): Promise<void>;
  /** 리스너가 열려 있으면 포트, 아니면 null. */
  port(): number | null;
  close(): Promise<void>;
}

/** 폰이 닿을 수 있는 이 컴퓨터의 IPv4 주소(같은 Wi-Fi, Tailscale 등). */
export const localAddresses = (): string[] =>
  Object.values(networkInterfaces())
    .flat()
    .filter((a): a is NonNullable<typeof a> => !!a && a.family === "IPv4" && !a.internal)
    .map((a) => a.address);

const isPhone = (scope: string) => scope === "phone" || scope === "phone-term";
/** 티켓에서 되돌릴 수 없는 짧은 이름을 만든다. 어느 링크가 쓰였는지 화면에 알릴 때 티켓을 다시 싣지 않으려고 쓴다. */
const pairIdOf = (ticket: string) => createHash("sha256").update(ticket).digest("hex").slice(0, 16);

export function createPhoneService(opts: {
  hub: Hub;
  devices: DeviceStore;
  port: number;
  /** 기본 0.0.0.0: 같은 망의 폰이 붙어야 하므로 열어 둔다. 인증은 기기 키로 한다. */
  host?: string;
  addresses?: () => string[];
  push?: Push;
}): PhoneService {
  const pairing = new Pairing();
  let server: Promise<PhoneServer> | null = null;
  let running: PhoneServer | null = null;
  const listeners = new Set<(paired?: PhonePaired) => void>();
  const changed = (paired?: PhonePaired) => {
    for (const fn of [...listeners]) fn(paired);
  };
  let port: number | null = null;

  const listen = () =>
    (server ??= startPhoneServer({ port: opts.port, host: opts.host ?? "0.0.0.0", hub: opts.hub, devices: opts.devices, pairing, push: opts.push, onPaired: (ticket, name) => changed({ pairId: pairIdOf(ticket), name }), onPresence: () => changed() }).then(
      (s) => {
        port = s.port;
        running = s;
        return s;
      },
      (e) => {
        // 실패한 시도를 붙잡아 두지 않는다. 포트가 비면 다음 pair·start가 다시 연다.
        server = null;
        throw e;
      },
    ));

  const setAllow = async (id: string, flag: DeviceFlag, allow: boolean, label: string) => {
    if (!opts.devices.list().some((d) => d.id === id && isPhone(d.scope))) throw new Error("연결된 폰을 찾을 수 없습니다");
    opts.devices.setAllow(id, flag, allow);
    running?.setAllow(id, flag, allow);
    changed();
    await opts.devices.flush().catch(() => {
      throw new Error(`${label} 설정을 저장하지 못했습니다. 앱을 다시 켜면 되돌아갈 수 있습니다`);
    });
  };

  return {
    async pair(o) {
      const { port: p } = await listen();
      const { ticket, expiresAt } = pairing.issue({ terminal: o?.terminal });
      const hosts = (opts.addresses ?? localAddresses)().join(",");
      return { link: `gaon://pair?host=${hosts}&port=${p}&ticket=${ticket}`, expiresAt, pairId: pairIdOf(ticket) };
    },
    devices: () =>
      opts.devices
        .list()
        .filter((d) => isPhone(d.scope))
        .map((d) => ({ id: d.id, name: d.name, terminal: d.scope === "phone-term", ...(d.changes && { changes: true as const }), ...(d.control && { control: true as const }), online: running?.online(d.id) ?? false })),
    async revoke(id) {
      if (!opts.devices.list().some((d) => d.id === id && isPhone(d.scope))) throw new Error("연결된 폰을 찾을 수 없습니다");
      opts.devices.revoke(id);
      running?.disconnect(id);
      changed();
      // 파일에 못 남기면 앱을 다시 켤 때 되살아나므로 실패를 알린다.
      const [saved] = await Promise.allSettled([opts.devices.flush(), opts.push?.forget(id)]);
      if (saved.status === "rejected") throw new Error("연결은 끊었지만 저장하지 못했습니다. 앱을 다시 켜면 되살아날 수 있습니다");
    },
    allowChanges: (id, allow) => setAllow(id, "changes", allow, "변경 보기"),
    allowControl: (id, allow) => setAllow(id, "control", allow, "원격 제어"),
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    async start() {
      if (opts.devices.list().some((d) => isPhone(d.scope))) await listen();
    },
    port: () => port,
    async close() {
      const s = await server?.catch(() => null);
      server = null;
      running = null;
      port = null;
      await s?.close();
    },
  };
}
