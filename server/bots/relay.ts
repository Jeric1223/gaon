import type { Hub } from "../phone/hub";
import type { BotAdapter } from "./adapters";

const MAX_REPLY = 3500;
const NO_CHAT = "가온에 쉬고 있는 채팅이 없습니다. 맥에서 채팅을 열어 두세요.";
const TIMED_OUT = "응답 시간이 지났습니다. 맥에서 채팅을 확인하세요.";

/**
 * 봇 채널 ↔ 가온 채팅. 허락한 사용자 한 명의 글만 폰과 같은 길(Hub, origin phone)로 첫 워크스페이스의 쉬는 채팅에 보내고,
 * 그 채팅의 답을 모아 채널에 돌려준다. 다른 사람 글은 무시한다. 도구 권한 요청은 넘기지 않는다(맥에서 답한다).
 */
export class BotRelay {
  constructor(
    private hub: Pick<Hub, "snapshot" | "subscribe" | "route">,
    private adapter: BotAdapter,
    private allowUser: string,
    /** isStopped: 멈춘 뒤에는 남은 글을 보내지 않고, 기다리던 답도 채널로 보내지 않는다. */
    private opts: { timeoutMs?: number; isStopped?: () => boolean } = {},
  ) {}

  /** 한 번 폴링해 받은 글을 차례로 처리한다. 플랫폼 오류는 던진다(서비스가 상태로 보인다). */
  async tick(): Promise<void> {
    const stopped = () => this.opts.isStopped?.() ?? false;
    for (const m of await this.adapter.poll()) {
      if (stopped()) return;
      if (m.user !== this.allowUser) continue;
      const reply = await this.ask(m.text);
      if (stopped()) return;
      await this.adapter.send(reply);
    }
  }

  private async ask(text: string): Promise<string> {
    const target = this.hub
      .snapshot()
      .flatMap(({ connId, workspaces }) => workspaces.slice(0, 1).map((w) => ({ connId, w })))
      .at(0);
    const chat = target?.w.chats.find((c) => !c.busy);
    if (!target || !chat) return NO_CHAT;
    const { workspaceId } = target.w;
    // 채팅이 그새 바빠지면 보낸 글은 거부되고(handle이 error로 바꿔 route로는 모른다) 다른 턴의 답이 흐른다.
    // 그래서 이 요청의 글(chat.user, from phone, 같은 글)이 보인 뒤의 이벤트만, 같은 연결에서 온 것만 모은다.
    let started = false;
    let reply = "";
    let unsubscribe = () => {};
    const done = new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve(TIMED_OUT), this.opts.timeoutMs ?? 10 * 60_000);
      unsubscribe = this.hub.subscribe(({ connId, msg }) => {
        if (connId !== target.connId || !("workspaceId" in msg) || msg.workspaceId !== workspaceId || !("chatId" in msg) || msg.chatId !== chat.chatId) return;
        if (msg.type === "chat.user") {
          if (msg.from === "phone" && msg.text === text) started = true;
          return;
        }
        if (msg.type !== "chat.event" || !started) return;
        const e = msg.event;
        if (e.type === "text") reply += e.text;
        else if (e.type === "done" || e.type === "error") {
          clearTimeout(timer);
          resolve(e.type === "error" ? `⚠️ ${e.message}` : reply.trim() || "(빈 답)");
        }
      });
    });
    try {
      await this.hub.route(target.connId, { type: "chat.send", workspaceId, chatId: chat.chatId, text });
      const out = await done;
      const max = Math.min(MAX_REPLY, (this.adapter.maxLength ?? Infinity) - 1);
      return out.length > max ? `${out.slice(0, max)}…` : out;
    } finally {
      unsubscribe();
    }
  }
}
