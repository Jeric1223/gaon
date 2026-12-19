import { networkInterfaces } from "node:os";
import type { DeviceStore } from "../devices/store";
import type { Hub } from "./hub";
import { Pairing } from "./pairing";
import type { Push } from "./push";
import { startPhoneServer } from "./server";

export interface PhoneService {
  /** 일회용 페어링 링크를 만든다. 폰 리스너가 닫혀 있으면 연다. */
  pair(opts?: { terminal?: boolean }): Promise<{ link: string; expiresAt: number }>;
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
  let server: Promise<{ port: number; close(): Promise<void> }> | null = null;
  let port: number | null = null;

  const listen = () =>
    (server ??= startPhoneServer({ port: opts.port, host: opts.host ?? "0.0.0.0", hub: opts.hub, devices: opts.devices, pairing, push: opts.push }).then(
      (s) => {
        port = s.port;
        return s;
      },
      (e) => {
        // 실패한 시도를 붙잡아 두지 않는다. 포트가 비면 다음 pair·start가 다시 연다.
        server = null;
        throw e;
      },
    ));

  return {
    async pair(o) {
      const { port: p } = await listen();
      const { ticket, expiresAt } = pairing.issue({ terminal: o?.terminal });
      const hosts = (opts.addresses ?? localAddresses)().join(",");
      return { link: `gaon://pair?host=${hosts}&port=${p}&ticket=${ticket}`, expiresAt };
    },
    async start() {
      if (opts.devices.list().some((d) => d.scope === "phone" || d.scope === "phone-term")) await listen();
    },
    port: () => port,
    async close() {
      const s = await server?.catch(() => null);
      server = null;
      port = null;
      await s?.close();
    },
  };
}
