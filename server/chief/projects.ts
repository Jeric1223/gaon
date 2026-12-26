import { randomUUID } from "node:crypto";
import { lstat, open, realpath, rename, stat } from "node:fs/promises";
import path from "node:path";
import { maskText } from "../../shared/inspect";
import type { Project } from "../../shared/protocol";
import { looksSecret } from "../../shared/secretText";
import { redact } from "../git/ship";
import { readJson, serial, writeJson } from "./jsonFile";

export const MAX_DESCRIPTION = 120;
const READMES = ["README.md", "readme.md", "Readme.md", "README"];
const HEAD_BYTES = 4096;

/** 한 줄로 만들고 비밀을 가린 뒤 자른다(먼저 자르면 잘린 비밀이 남을 수 있다). */
export function oneLine(text: string, max = MAX_DESCRIPTION): string {
  const line = text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  const safe = looksSecret(line) ? "(비밀로 보여 뺌)" : redact(maskText(line));
  return [...safe].slice(0, max).join("");
}

/** README의 첫 줄. 프로젝트 폴더 밖을 가리키는 링크와 파일이 아닌 것은 읽지 않는다. dir은 realpath. */
export async function readmeLine(dir: string): Promise<string> {
  for (const name of READMES) {
    const file = path.join(dir, name);
    if (!(await lstat(file).catch(() => null))) continue;
    const real = await realpath(file).catch(() => null);
    if (!real || !real.startsWith(dir + path.sep) || !(await stat(real)).isFile()) return "";
    const handle = await open(real, "r");
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
      // 배지·HTML·그림만 있는 줄은 설명이 아니다.
      const line = buffer
        .subarray(0, bytesRead)
        .toString("utf8")
        .split("\n")
        .map((l) => l.replace(/^[#>\s]+/, "").trim())
        .find((l) => l && !/^(<|!\[|\[!|---|===|```)/.test(l));
      return line ? oneLine(line) : "";
    } finally {
      await handle.close();
    }
  }
  return "";
}

type Saved = Project & { edited?: true };

/** 서버가 연 적 있는 폴더. 비서는 여기에 있는 id로만 프로젝트를 가리킨다(경로를 받지 않는다). */
export class ProjectStore {
  private cache?: Saved[];
  private turn = serial();

  /** file이 없으면 메모리에만 둔다(테스트용). */
  constructor(private file?: string, private now: () => number = Date.now) {}

  private async load(): Promise<Saved[]> {
    if (this.cache) return this.cache;
    const file = this.file;
    let saved: unknown;
    try {
      saved = file ? await readJson(file) : undefined;
      if (saved !== undefined && !Array.isArray(saved)) throw new Error("목록이 아닙니다");
    } catch (e) {
      console.error("프로젝트 목록을 읽지 못해 .bad로 옮깁니다:", e);
      await rename(file!, `${file}.bad`);
      saved = undefined;
    }
    const ok = (p: Saved) => typeof p?.id === "string" && typeof p.path === "string" && path.isAbsolute(p.path) && typeof p.name === "string" && typeof p.description === "string" && typeof p.lastUsedAt === "number";
    return (this.cache ??= ((saved ?? []) as Saved[]).filter(ok));
  }

  /** 바꾸는 일은 하나씩 하고 저장까지 끝낸다. */
  private change<T>(job: (all: Saved[]) => Promise<T>): Promise<T> {
    return this.turn(async () => {
      const all = await this.load();
      const out = await job(all);
      if (this.file) await writeJson(this.file, all);
      return out;
    });
  }

  /** 최근에 쓴 것부터. */
  async list(): Promise<Project[]> {
    return [...(await this.load())].sort((a, b) => b.lastUsedAt - a.lastUsedAt).map(({ edited: _, ...p }) => p);
  }

  /** 폴더를 열었다. 링크로 열어도 실제 폴더 하나로 기억한다. */
  async touch(dir: string): Promise<void> {
    const real = await realpath(dir);
    await this.change(async (all) => {
      let p = all.find((x) => x.path === real);
      if (!p) all.push((p = { id: randomUUID(), name: path.basename(real), path: real, description: "", lastUsedAt: 0 }));
      p.lastUsedAt = this.now();
      if (!p.edited) p.description = await readmeLine(real).catch(() => "");
    });
  }

  private find(all: Saved[], id: unknown): Saved {
    const p = all.find((x) => x.id === id);
    if (!p) throw new Error("목록에 없는 프로젝트입니다");
    return p;
  }

  async describe(id: unknown, description: unknown): Promise<void> {
    if (typeof description !== "string" || description.length > 1000) throw new Error("설명은 1000자까지의 글이어야 합니다");
    await this.change(async (all) => {
      const p = this.find(all, id);
      p.description = oneLine(description);
      p.edited = true;
    });
  }

  /** 뺀다. 그 폴더를 다시 열면 다시 기억한다. */
  async remove(id: unknown): Promise<void> {
    await this.change(async (all) => void all.splice(all.indexOf(this.find(all, id)), 1));
  }

  /** 프로젝트에 손대기 전에 부른다. 목록에 없거나, 폴더가 없어졌거나 링크로 바뀌었으면 던진다. */
  async resolve(id: unknown): Promise<Project> {
    const { edited: _, ...p } = this.find(await this.load(), id);
    const real = await realpath(p.path).catch(() => null);
    if (real !== p.path || !(await stat(real)).isDirectory()) throw new Error(`폴더가 옮겨졌거나 바뀌었습니다: ${p.name}`);
    return p;
  }
}
