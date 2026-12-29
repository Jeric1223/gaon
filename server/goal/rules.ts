// "나를 배우는 비서": 사용자가 확인한 규칙만 저장한다. 어디에 걸지 않을지(needsHuman·untrusted·비용 상한)는 runner.ts가 먼저 본다.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GoalRule, RuleSubject } from "../../shared/protocol";
import { real } from "./risk";

export const MAX_RULE_TEXT = 1000;
/** 규칙 글은 매 판단의 프롬프트에 들어간다. */
const MAX_ANSWERS = 30;
const MAX_COMMAND = 4000;
/** 이만큼 연속으로 같은 답을 하면 한 번 제안한다. */
const STREAK = 3;
const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/**
 * 규칙을 걸 수 있는 요청의 종류. Bash는 명령 전체, 파일 수정은 도구와 프로젝트 안의 폴더(링크를 푼 실제 경로).
 * MCP(팩의 commit 도구 포함)와 그 밖의 도구, 샌드박스를 끄는 명령, 폴더 밖은 null이다.
 */
export function subjectOf(req: { tool: string; server?: string; input?: unknown }, cwd: string): RuleSubject | null {
  if (req.server) return null;
  const i = (req.input ?? {}) as { command?: unknown; file_path?: unknown; notebook_path?: unknown; dangerouslyDisableSandbox?: unknown };
  if (req.tool === "Bash") {
    const { command } = i;
    return typeof command === "string" && command.trim() && command.length <= MAX_COMMAND && !i.dangerouslyDisableSandbox ? { tool: "Bash", command } : null;
  }
  const file = req.tool === "NotebookEdit" ? i.notebook_path : i.file_path;
  if (!FILE_TOOLS.has(req.tool) || typeof file !== "string" || !file) return null;
  try {
    const rel = path.relative(real(path.resolve(cwd)), real(path.resolve(cwd, file)));
    if (!rel || rel.split(path.sep)[0] === ".." || path.isAbsolute(rel)) return null;
    return { tool: req.tool, dir: path.dirname(rel) };
  } catch {
    return null;
  }
}

const keyOf = (s: RuleSubject) => JSON.stringify([s.tool, s.command ?? s.dir]);
const declineKey = (project: string, s: RuleSubject, allow: boolean) => JSON.stringify([project, keyOf(s), allow]);

interface Data {
  rules: GoalRule[];
  /** "아니요"를 고른 제안. */
  declined: string[];
}

const isRule = (r: any): r is GoalRule =>
  typeof r?.id === "string" && typeof r.project === "string" && typeof r.enabled === "boolean" && typeof r.createdAt === "number" &&
  (r.type === "answer"
    ? typeof r.text === "string"
    : r.type === "permission" && typeof r.allow === "boolean" && typeof r.tool === "string" && typeof (r.tool === "Bash" ? r.command : r.dir) === "string");

export class RuleStore {
  private writing: Promise<unknown> = Promise.resolve();
  private memory: Data = { rules: [], declined: [] };
  /** 같은 종류에 이어진 답. 앱을 끄면 처음부터 다시 센다. */
  private streaks = new Map<string, { allow: boolean; n: number }>();
  private offered = new Set<string>();
  /** file이 없으면 메모리에만 둔다(테스트용). */
  constructor(private file?: string) {}

  /** 파일이 깨졌으면 규칙 없이 error를 돌려준다. 고치거나 지울 수 있게 파일은 그대로 둔다. */
  async load(): Promise<Data & { error?: string }> {
    if (!this.file) return structuredClone(this.memory);
    try {
      const d = JSON.parse(await readFile(this.file, "utf8")) as Data;
      if (!Array.isArray(d?.rules) || !d.rules.every(isRule) || !Array.isArray(d.declined)) throw new Error("모양이 다릅니다");
      return d;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return { rules: [], declined: [] };
      return { rules: [], declined: [], error: `규칙 파일을 읽지 못했습니다: ${this.file}` };
    }
  }

  /** 읽고 고쳐 쓰기를 차례로 한다. 깨진 파일은 덮어쓰지 않는다. */
  private change(edit: (d: Data) => void): Promise<void> {
    const next = this.writing.catch(() => {}).then(async () => {
      const { error, ...d } = await this.load();
      if (error) throw new Error(error);
      edit(d);
      if (!this.file) return void (this.memory = d);
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify(d, null, 2) + "\n", { mode: 0o600 });
      await rename(`${this.file}.tmp`, this.file);
    });
    this.writing = next;
    return next;
  }

  /** 켜 둔 허용·거부 규칙. */
  match(rules: GoalRule[], project: string, s: RuleSubject): Extract<GoalRule, { type: "permission" }> | undefined {
    return rules.find((r): r is Extract<GoalRule, { type: "permission" }> => r.type === "permission" && r.enabled && r.project === project && keyOf(r) === keyOf(s));
  }

  /** 사람의 답을 센다. 지금 제안할 때면 true(종류마다 한 번). */
  async observe(project: string, s: RuleSubject, allow: boolean): Promise<boolean> {
    const key = JSON.stringify([project, keyOf(s)]);
    const last = this.streaks.get(key);
    const n = last?.allow === allow ? last.n + 1 : 1;
    this.streaks.set(key, { allow, n });
    const asked = declineKey(project, s, allow);
    if (n < STREAK || this.offered.has(asked)) return false;
    const { rules, declined, error } = await this.load();
    // 꺼 둔 규칙도 이미 정한 것이다.
    if (error || declined.includes(asked) || rules.some((r) => r.type === "permission" && r.project === project && keyOf(r) === keyOf(s))) return false;
    if (this.offered.has(asked)) return false;
    this.offered.add(asked);
    return true;
  }

  allowOrDeny(project: string, s: RuleSubject, allow: boolean): Promise<void> {
    const { tool, command, dir } = s;
    return this.change((d) => {
      d.rules = d.rules.filter((r) => !(r.type === "permission" && r.project === project && keyOf(r) === keyOf(s)));
      d.rules.push({ id: randomUUID(), project, enabled: true, createdAt: Date.now(), type: "permission", allow, tool, ...(command !== undefined ? { command } : { dir }) });
    });
  }

  decline(project: string, s: RuleSubject, allow: boolean): Promise<void> {
    return this.change((d) => void d.declined.push(declineKey(project, s, allow)));
  }

  addAnswer(project: string, text: unknown): Promise<void> {
    const line = typeof text === "string" ? text.trim() : "";
    if (!line || line.length > MAX_RULE_TEXT) return Promise.reject(new Error(`규칙 글은 1~${MAX_RULE_TEXT}자로 적어 주세요`));
    return this.change((d) => {
      if (d.rules.filter((r) => r.type === "answer" && r.project === project).length >= MAX_ANSWERS) throw new Error(`답변 규칙은 프로젝트마다 ${MAX_ANSWERS}개까지입니다. 설정 > 비서에서 지워 주세요`);
      d.rules.push({ id: randomUUID(), project, enabled: true, createdAt: Date.now(), type: "answer", text: line });
    });
  }

  setEnabled(id: string, enabled: boolean): Promise<void> {
    return this.change((d) => {
      const rule = d.rules.find((r) => r.id === id);
      if (!rule) throw new Error("없는 규칙입니다");
      rule.enabled = enabled;
    });
  }

  /** 지우면 다시 제안할 수 있다. */
  async remove(id: string): Promise<void> {
    await this.change((d) => {
      const rule = d.rules.find((r) => r.id === id);
      if (rule?.type === "permission") {
        for (const allow of [true, false]) this.offered.delete(declineKey(rule.project, rule, allow));
        this.streaks.delete(JSON.stringify([rule.project, keyOf(rule)]));
      }
      d.rules = d.rules.filter((r) => r.id !== id);
    });
  }
}
