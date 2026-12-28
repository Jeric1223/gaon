// 설정 화면은 앱 화면을 통째로 바꾼다. 설정을 열러 가는 동안 적던 것을 한 번만 맡긴다.
const kept = new Map<string, unknown>();

export const keep = (key: string, value: unknown) => void kept.set(key, value);
export const peek = <T>(key: string) => kept.get(key) as T | undefined;
export const forget = (key: string) => void kept.delete(key);
