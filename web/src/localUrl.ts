import { isLocalDevUrl } from "../../shared/localUrl";

/**
 * 브라우저 칸에 열 주소. 이 컴퓨터의 개발 서버(localhost·127.0.0.1·[::1])만 받는다. 포트만 적으면 http://localhost:<포트>.
 * 가온 자신의 포트(blockedPorts: 서버·화면)는 막는다. 못 받으면 null.
 */
export function localUrl(input: string, blockedPorts: string[] = []): string | null {
  const text = input.trim();
  if (!text) return null;
  const withScheme = /^\d+$/.test(text) ? `http://localhost:${text}` : /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  if (!isLocalDevUrl(withScheme)) return null;
  const u = new URL(withScheme);
  return blockedPorts.includes(u.port) ? null : u.href;
}

/** 가온 자신의 포트(서버·화면). 브라우저 칸이 가온을 다시 띄우지 않게 막는다. */
export function ownPorts(): string[] {
  const server = new URLSearchParams(location.hash.slice(1)).get("port");
  return [server, location.port].filter((p): p is string => !!p);
}
