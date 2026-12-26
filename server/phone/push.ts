import { createSign } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { connect } from "node:http2";
import path from "node:path";
import type { GoalStatus } from "../../shared/protocol";
import type { Hub } from "./hub";

export interface Notice {
  title: string;
  body: string;
}
/** 토큰 하나로 알림을 보낸다. 실패하면 throw. */
export type PushSend = (token: string, n: Notice) => Promise<void>;

export interface Push {
  /** 전송 설정(APNs 키)이 있어 실제로 보낼 수 있는지. */
  readonly enabled: boolean;
  register(deviceId: string, token: string): Promise<void>;
  /** 연결을 해제한 폰의 토큰을 지운다. 지우지 않으면 해제한 뒤에도 알림이 간다. */
  forget(deviceId: string): Promise<void>;
  /** 폰 WS가 열렸음을 알린다. 돌려받은 함수로 닫힘을 알린다. 열려 있는 동안은 푸시하지 않는다(앱이 이미 화면에 있다). */
  opened(): () => void;
}

/** APNs 토큰 인증용 JWT(ES256). 유효 1시간 이내로 재사용해야 하므로 호출 쪽에서 캐시한다. */
export function apnsJwt(o: { keyPem: string; keyId: string; teamId: string; now: number }): string {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const input = `${enc({ alg: "ES256", kid: o.keyId })}.${enc({ iss: o.teamId, iat: o.now })}`;
  const sig = createSign("SHA256").update(input).sign({ key: o.keyPem, dsaEncoding: "ieee-p1363" });
  return `${input}.${sig.toString("base64url")}`;
}

/**
 * 환경변수로 APNs 전송 함수를 만든다. 하나라도 비면 null(푸시 꺼짐).
 * GAON_APNS_KEY_PATH(.p8), GAON_APNS_KEY_ID, GAON_APNS_TEAM_ID, GAON_APNS_TOPIC(번들 ID), GAON_APNS_SANDBOX=1(개발 빌드).
 */
export function apnsSendFromEnv(env: Record<string, string | undefined> = process.env): PushSend | null {
  const { GAON_APNS_KEY_PATH: keyPath, GAON_APNS_KEY_ID: keyId, GAON_APNS_TEAM_ID: teamId, GAON_APNS_TOPIC: topic } = env;
  if (!keyPath || !keyId || !teamId || !topic) return null;
  let keyPem: string;
  try {
    keyPem = readFileSync(keyPath, "utf8");
  } catch (e) {
    console.error("APNs 키를 읽지 못해 푸시를 끕니다:", e);
    return null;
  }
  const host = env.GAON_APNS_SANDBOX === "1" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  let jwt = { at: 0, value: "" };
  const token = () => {
    const now = Math.floor(Date.now() / 1000);
    if (now - jwt.at > 40 * 60) jwt = { at: now, value: apnsJwt({ keyPem, keyId, teamId, now }) };
    return jwt.value;
  };
  return (deviceToken, n) =>
    new Promise<void>((resolve, reject) => {
      const client = connect(host);
      client.on("error", reject);
      const req = client.request({
        ":method": "POST",
        ":path": `/3/device/${deviceToken}`,
        authorization: `bearer ${token()}`,
        "apns-topic": topic,
        "apns-push-type": "alert",
      });
      let status = 0;
      let body = "";
      req.on("response", (h) => (status = Number(h[":status"])));
      req.on("data", (c: Buffer) => (body += c));
      req.on("end", () => {
        client.close();
        status === 200 ? resolve() : reject(new Error(`APNs ${status} ${body}`));
      });
      req.on("error", reject);
      req.end(JSON.stringify({ aps: { alert: { title: n.title, body: n.body }, sound: "default" } }));
    });
}

/**
 * 폰이 연결돼 있지 않을 때 응답 완료·권한 요청을 푸시로 알린다.
 * 앱은 백그라운드에서 WS가 끊기므로, 연결이 없다는 것을 "앱이 화면에 없다"로 본다.
 * send가 null이면 아무것도 하지 않는다.
 */
export function createPush(opts: { dir: string; hub: Hub; send: PushSend | null }): Push {
  const file = path.join(opts.dir, "push-tokens.json");
  let tokens: Record<string, string> = {};
  try {
    tokens = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.error("push-tokens.json을 읽지 못했습니다:", e);
  }
  let open = 0;
  let pending: Promise<void> = Promise.resolve();
  /** 등록과 삭제가 겹쳐도 마지막 상태가 파일에 남게 차례로 쓴다. */
  const save = () => {
    const run = async () => {
      mkdirSync(opts.dir, { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(tokens), { mode: 0o600 });
      await rename(tmp, file);
    };
    return (pending = pending.then(run, run));
  };

  const notify = (n: Notice) => {
    if (!opts.send || open > 0) return;
    for (const token of Object.values(tokens)) opts.send(token, n).catch((e) => console.error("푸시 전송 실패:", e));
  };

  if (opts.send) {
    // 목표 id → 마지막으로 본 상태. 도는 동안의 채팅은 턴마다 알리지 않고 목표 상태만 알린다.
    const goals = new Map<string, string>();
    const moving = new Map<string, string>(); // 워크스페이스+채팅 → 도는 목표 id
    const GOAL_TITLE: Partial<Record<GoalStatus, string>> = { "waiting-user": "목표 확인 필요", done: "목표 완료", paused: "목표 일시정지", failed: "목표 실패" };
    opts.hub.subscribe(({ msg }) => {
      if (msg.type === "goal.update") {
        const g = msg.goal;
        const chat = `${g.workspaceId}\n${g.chatId}`;
        if (g.status === "running" || g.status === "deciding" || g.status === "waiting-user") moving.set(chat, g.id);
        else if (moving.get(chat) === g.id) moving.delete(chat);
        // 권한 대기(질문 없음)는 permission.request 알림이 따로 간다.
        const seen = g.status === "waiting-user" && !g.question ? "permission" : g.status;
        if (goals.get(g.id) === seen) return;
        goals.set(g.id, seen);
        const title = seen === "permission" ? undefined : GOAL_TITLE[g.status];
        if (title) notify({ title, body: g.text.slice(0, 100) });
      } else if (msg.type === "chat.event" && msg.event.type === "done") {
        if (!moving.has(`${msg.workspaceId}\n${msg.chatId}`)) notify({ title: "응답 완료", body: "에이전트가 응답을 마쳤습니다." });
      } else if (msg.type === "permission.request") notify({ title: "권한 요청", body: `${msg.tool} 실행 허용이 필요합니다.` });
    });
  }

  return {
    enabled: !!opts.send,
    async register(deviceId, token) {
      if (!opts.send) return;
      tokens[deviceId] = token;
      await save();
    },
    // 전송이 꺼져 있어도 지운다. 예전에 저장한 토큰이 나중에 켰을 때 살아나지 않게.
    async forget(deviceId) {
      if (!Object.hasOwn(tokens, deviceId)) return;
      delete tokens[deviceId];
      await save();
    },
    opened() {
      open++;
      let closed = false;
      return () => {
        if (!closed) open--;
        closed = true;
      };
    },
  };
}
