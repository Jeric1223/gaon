const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** 이 컴퓨터의 개발 서버 주소인가(http·https + localhost·127.0.0.1·[::1]). 브라우저 칸이 여는 주소의 기준. */
export function isLocalDevUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && LOCAL_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}
