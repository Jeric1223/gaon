import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { Accounts } from "../shared/protocol";

/** 계정끼리 나눠 쓰는 것. 로그인 정보(.credentials.json, .claude.json)는 계정마다 따로다. */
const SHARED = ["projects", "settings.json", "CLAUDE.md", "skills", "agents", "commands", "plugins", "hooks"];

interface Saved {
  active: string | null;
  names: string[];
}

/**
 * Claude 계정 전환. 계정마다 설정 폴더를 만들고 CLAUDE_CONFIG_DIR만 바꾼다.
 * 로그인은 사용자가 터미널에서 직접 하며, 가온은 자격 증명을 읽거나 옮기지 않는다.
 */
export class AccountStore {
  private readonly original: string | undefined;

  /** dir: 가온 설정 폴더(~/.gaon). shared: 기본 Claude 설정 폴더. */
  constructor(
    private dir: string,
    private env: NodeJS.ProcessEnv = process.env,
    private shared = env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude"),
  ) {
    this.original = env.CLAUDE_CONFIG_DIR;
    this.apply(this.read().active);
  }

  private read(): Saved {
    try {
      const saved = JSON.parse(readFileSync(path.join(this.dir, "accounts.json"), "utf8")) as Saved;
      return { active: saved.active ?? null, names: saved.names ?? [] };
    } catch {
      return { active: null, names: [] };
    }
  }

  private write(saved: Saved): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(path.join(this.dir, "accounts.json"), JSON.stringify(saved, null, 2) + "\n");
  }

  private folder(name: string): string {
    return path.join(this.dir, "accounts", name);
  }

  private apply(name: string | null): void {
    if (name) this.env.CLAUDE_CONFIG_DIR = this.folder(name);
    else if (this.original === undefined) delete this.env.CLAUDE_CONFIG_DIR;
    else this.env.CLAUDE_CONFIG_DIR = this.original;
  }

  state(): Accounts {
    const { active, names } = this.read();
    return { active, list: names.map((name) => ({ name, dir: this.folder(name) })) };
  }

  add(name: string): void {
    if (!/^[\p{L}\p{N}_-]{1,30}$/u.test(name)) throw new Error("계정 이름은 글자·숫자·-·_ 30자까지입니다");
    const made = this.folder(name);
    mkdirSync(made, { recursive: true });
    for (const entry of SHARED) {
      const from = path.join(this.shared, entry);
      const to = path.join(made, entry);
      if (existsSync(from) && !existsSync(to)) symlinkSync(from, to);
    }
    const saved = this.read();
    if (!saved.names.includes(name)) this.write({ ...saved, names: [...saved.names, name] });
  }

  use(name: string | null): void {
    const saved = this.read();
    if (name !== null && !saved.names.includes(name)) throw new Error("없는 계정입니다");
    this.write({ ...saved, active: name });
    this.apply(name);
  }

  /** 목록에서만 뺀다. 폴더와 그 안의 로그인 정보는 남는다. */
  remove(name: string): void {
    const saved = this.read();
    const active = saved.active === name ? null : saved.active;
    this.write({ active, names: saved.names.filter((n) => n !== name) });
    this.apply(active);
  }
}
