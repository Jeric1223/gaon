import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { Command } from "./terminals";

/** ~/.ssh/config의 Host 이름(순서대로, 중복 없이). 와일드카드(* ?)·부정(!) 패턴은 접속할 이름이 아니라 뺀다. Include는 따라가지 않는다. */
export function sshHosts(config: string): string[] {
  const hosts: string[] = [];
  for (const line of config.split("\n")) {
    const m = /^\s*host\s+(.+)$/i.exec(line);
    if (!m) continue;
    for (const name of m[1]!.trim().split(/\s+/)) {
      if (!/[*?!]/.test(name) && !hosts.includes(name)) hosts.push(name);
    }
  }
  return hosts;
}

/** 원격 터미널 명령. 웹소켓으로 받은 이름이 옵션으로 읽히지 않게 config에 있는 Host만 받고 `--` 뒤에 둔다. */
export function sshCommand(host: string, hosts: string[]): Command {
  if (host.startsWith("-") || !hosts.includes(host)) throw new Error(`~/.ssh/config에 없는 Host입니다: ${host}`);
  return { file: "ssh", args: ["--", host] };
}

/** ~/.ssh/config 내용. 없으면 빈 글. */
export const readSshConfig = (): Promise<string> => readFile(path.join(homedir(), ".ssh", "config"), "utf8").catch(() => "");
