/** 봇 채널에서 받은 글. user는 플랫폼 사용자 id(허락한 사람인지 가르는 데 쓴다). */
export interface BotMessage {
  user: string;
  text: string;
}

/** 플랫폼 하나의 채널 하나. 셋 다 HTTP 폴링이라 웹소켓 없이 토큰만으로 되고, base를 바꿔 가짜 서버로 시험한다. */
export interface BotAdapter {
  /** 지난 폴링 뒤로 온 글(오래된 것부터). 첫 폴링은 커서만 잡고 빈 목록. 플랫폼 오류면 던진다. */
  poll(): Promise<BotMessage[]>;
  send(text: string): Promise<void>;
  /** 한 메시지 최대 글자 수(플랫폼 한도). 없으면 받는 쪽 기본값. */
  maxLength?: number;
}

export interface AdapterOptions {
  token: string;
  /** Telegram chat id, Slack·Discord 채널 id. */
  channel: string;
  base?: string;
}

const TIMEOUT = 10_000;

async function call(url: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  // Telegram·Slack은 ok:false로, Discord는 HTTP 상태로 오류를 알린다.
  if (!res.ok || body.ok === false) throw new Error(String(body.description ?? body.error ?? body.message ?? `HTTP ${res.status}`));
  return body;
}

const post = (url: string, headers: Record<string, string>, body: unknown) =>
  call(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

type TgUpdate = { update_id: number; message?: { from?: { id: number }; chat: { id: number }; text?: string } };

export function telegramAdapter({ token, channel, base = "https://api.telegram.org" }: AdapterOptions): BotAdapter {
  const root = `${base}/bot${token}`;
  let offset: number | undefined;
  return {
    async poll() {
      const first = offset === undefined;
      const { result } = (await call(`${root}/getUpdates?timeout=0${first ? "" : `&offset=${offset}`}`)) as { result: TgUpdate[] };
      if (result.length) offset = Math.max(...result.map((u) => u.update_id)) + 1;
      else offset ??= 0;
      if (first) return [];
      return result.flatMap((u) => (u.message?.text && u.message.from && String(u.message.chat.id) === channel ? [{ user: String(u.message.from.id), text: u.message.text }] : []));
    },
    async send(text) {
      await post(`${root}/sendMessage`, {}, { chat_id: channel, text });
    },
  };
}

type SlackMsg = { user?: string; bot_id?: string; subtype?: string; text?: string; ts: string };

export function slackAdapter({ token, channel, base = "https://slack.com/api", now = Date.now }: AdapterOptions & { now?: () => number }): BotAdapter {
  const auth = { authorization: `Bearer ${token}` };
  // 켠 뒤에 온 글만 받는다.
  let oldest = String(Math.floor(now() / 1000));
  return {
    async poll() {
      const { messages } = (await call(`${base}/conversations.history?channel=${encodeURIComponent(channel)}&oldest=${oldest}`, { headers: auth })) as { messages: SlackMsg[] };
      const sorted = [...messages].sort((a, b) => Number(a.ts) - Number(b.ts));
      if (sorted.length) oldest = sorted.at(-1)!.ts;
      return sorted.flatMap((m) => (m.user && !m.bot_id && !m.subtype && m.text ? [{ user: m.user, text: m.text }] : []));
    },
    async send(text) {
      await post(`${base}/chat.postMessage`, auth, { channel, text });
    },
  };
}

type DiscordMsg = { id: string; author: { id: string; bot?: boolean }; content: string };

export function discordAdapter({ token, channel, base = "https://discord.com/api/v10" }: AdapterOptions): BotAdapter {
  const auth = { authorization: `Bot ${token}` };
  const url = `${base}/channels/${encodeURIComponent(channel)}/messages`;
  let after: string | undefined;
  return {
    maxLength: 2000,
    async poll() {
      const first = after === undefined;
      const list = (await call(first ? `${url}?limit=1` : `${url}?after=${after}`, { headers: auth })) as DiscordMsg[];
      // id는 시간순 snowflake라 크기로 정렬한다.
      const sorted = [...list].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
      if (sorted.length) after = sorted.at(-1)!.id;
      else after ??= "0";
      if (first) return [];
      return sorted.flatMap((m) => (!m.author.bot && m.content ? [{ user: m.author.id, text: m.content }] : []));
    },
    async send(text) {
      await post(url, auth, { content: text });
    },
  };
}
