import type { BotPlatform, BotStatus } from "../../shared/protocol";
import type { SecretStore } from "../gateway/upstream";
import type { Hub } from "../phone/hub";
import { type AdapterOptions, type BotAdapter, discordAdapter, slackAdapter, telegramAdapter } from "./adapters";
import { BotRelay } from "./relay";

export const BOT_PLATFORMS: BotPlatform[] = ["telegram", "slack", "discord"];
const ADAPTERS: Record<BotPlatform, (o: AdapterOptions) => BotAdapter> = { telegram: telegramAdapter, slack: slackAdapter, discord: discordAdapter };
const tokenKey = (p: BotPlatform) => `bot.${p}.token`;
type Run = { channel: string; allowUser: string; error?: string; timer?: ReturnType<typeof setTimeout>; stopped: boolean };

export interface BotService {
  setToken(platform: BotPlatform, value: string): Promise<void>;
  start(platform: BotPlatform, o: { channel: string; allowUser: string }): Promise<void>;
  stop(platform: BotPlatform): void;
  status(): Promise<BotStatus[]>;
  close(): void;
}

/** 서버 하나에 하나. 플랫폼마다 폴링 고리 하나를 돌린다. 설정(채널·사용자)은 메모리에만 둔다. */
export function createBotService(opts: { hub: Pick<Hub, "snapshot" | "subscribe" | "route">; secrets: SecretStore; bases?: Partial<Record<BotPlatform, string>>; intervalMs?: number }): BotService {
  const running = new Map<BotPlatform, Run>();
  const stop = (p: BotPlatform) => {
    const r = running.get(p);
    if (!r) return;
    r.stopped = true;
    clearTimeout(r.timer);
    running.delete(p);
  };
  return {
    async setToken(p, value) {
      const v = value.trim();
      if (!v) throw new Error("토큰이 비었습니다");
      await opts.secrets.set(tokenKey(p), v);
    },
    async start(p, o) {
      const token = await opts.secrets.get(tokenKey(p));
      if (!token) throw new Error("토큰을 먼저 저장하세요");
      const channel = o.channel.trim();
      const allowUser = o.allowUser.trim();
      if (!channel || !allowUser) throw new Error("채널 id와 허락할 사용자 id를 적으세요");
      stop(p);
      const r: Run = { channel, allowUser, stopped: false };
      const relay = new BotRelay(opts.hub, ADAPTERS[p]({ token, channel, ...(opts.bases?.[p] ? { base: opts.bases[p] } : {}) }), allowUser, { isStopped: () => r.stopped });
      running.set(p, r);
      const loop = async () => {
        try {
          await relay.tick();
          delete r.error;
        } catch (e) {
          r.error = e instanceof Error ? e.message : String(e);
        }
        if (!r.stopped) r.timer = setTimeout(loop, opts.intervalMs ?? 3000);
      };
      void loop();
    },
    stop,
    async status() {
      return Promise.all(
        BOT_PLATFORMS.map(async (platform) => {
          const r = running.get(platform);
          const hasToken = !!(await opts.secrets.get(tokenKey(platform)));
          return r
            ? { platform, running: true, hasToken, channel: r.channel, allowUser: r.allowUser, ...(r.error ? { error: r.error } : {}) }
            : { platform, running: false, hasToken };
        }),
      );
    },
    close() {
      for (const p of BOT_PLATFORMS) stop(p);
    },
  };
}
