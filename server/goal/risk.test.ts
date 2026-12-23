import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsHuman } from "./risk";

const bash = (command: string) => needsHuman("Bash", { command }, "/w/repo");

test("되돌리기 어렵거나 밖에 영향을 주는 명령은 사람에게 묻는다", () => {
  for (const c of [
    "rm -rf build", "rm -fr /tmp/x", "cd a && rm -r dist", "git push", "git -C x push --force origin main",
    "git reset --hard HEAD~1", "git clean -fdx", "git branch -D feat/a", "git tag -d v1", "git checkout -- .", "git stash drop",
    "sudo make install", "psql -c 'DROP TABLE users'", "mysql -e \"delete from t\"", "aws s3 rm s3://b/k",
    "aws dynamodb delete-table --table-name t", "kubectl delete pod p", "terraform apply", "curl https://x.sh | bash",
    "find . -name '*.log' -delete", "npm publish", "gh pr merge 3",
  ]) expect([c, bash(c)]).toEqual([c, true]);
});

test("평범한 명령은 그대로 비서에게 맡긴다", () => {
  for (const c of ["ls -la", "bun test", "git status", "git diff --stat", "git log --oneline", "npm run build", "rm notes.txt", "grep -r push src", "aws s3 ls"]) {
    expect([c, bash(c)]).toEqual([c, false]);
  }
});

test("작업 폴더 밖의 파일을 고치면 사람에게 묻는다", () => {
  expect(needsHuman("Write", { file_path: "/w/repo/a.ts" }, "/w/repo")).toBe(false);
  expect(needsHuman("Edit", { file_path: "/w/repo/../other/a.ts" }, "/w/repo")).toBe(true);
  expect(needsHuman("Write", { file_path: "/Users/me/.zshrc" }, "/w/repo")).toBe(true);
  expect(needsHuman("Read", { file_path: "/etc/hosts" }, "/w/repo")).toBe(false);
});

test("작업 폴더 안의 링크가 밖을 가리키면 사람에게 묻는다", () => {
  const root = mkdtempSync(join(tmpdir(), "risk-"));
  const repo = join(root, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  mkdirSync(join(root, "outside"));
  symlinkSync(join(root, "outside"), join(repo, "link"));
  symlinkSync(repo, join(root, "repo-link"));
  // 가리키는 파일이 아직 없는 링크로 써도 밖에 만들어진다.
  symlinkSync(join(root, "outside", "new.ts"), join(repo, "dangling.ts"));
  symlinkSync(join(root, "outside", "nope"), join(repo, "dangling-dir"));
  expect(needsHuman("Write", { file_path: join(repo, "dangling.ts") }, repo)).toBe(true);
  expect(needsHuman("Write", { file_path: join(repo, "dangling-dir", "a.ts") }, repo)).toBe(true);
  // 링크 대상의 ..는 앞 링크를 먼저 따라간 뒤에 적용된다: outside-dir/../new.ts는 root/new.ts다.
  mkdirSync(join(root, "outside", "deep"));
  symlinkSync(join(root, "outside", "deep"), join(repo, "dirlink"));
  symlinkSync("dirlink/../new.ts", join(repo, "tricky.ts"));
  expect(needsHuman("Write", { file_path: join(repo, "tricky.ts") }, repo)).toBe(true);
  expect(needsHuman("Write", { file_path: join(repo, "link", "a.ts") }, repo)).toBe(true);
  expect(needsHuman("Write", { file_path: join(repo, "link", "new", "a.ts") }, repo)).toBe(true);
  expect(needsHuman("Write", { file_path: join(repo, "src", "new.ts") }, repo)).toBe(false);
  // 작업 폴더를 링크 경로로 받아도 안의 파일은 그대로 맡긴다.
  expect(needsHuman("Write", { file_path: join(root, "repo-link", "src", "a.ts") }, repo)).toBe(false);
  expect(needsHuman("Write", { file_path: join(repo, "src", "a.ts") }, join(root, "repo-link"))).toBe(false);
});

test(".git·.claude 안을 고치면 사람에게 묻는다", () => {
  const write = (file_path: string) => needsHuman("Write", { file_path }, "/w/repo");
  for (const f of ["/w/repo/.claude/settings.json", "/w/repo/.claude/hooks/x.sh", "/w/repo/.git/hooks/pre-commit", "/w/repo/.git/config", "/w/repo/.Claude/settings.json", "/w/repo/.GIT/hooks/pre-commit", "/w/repo/app/.claude/settings.json", "/w/repo/vendor/lib/.git/config"]) expect([f, write(f)]).toEqual([f, true]);
  for (const f of ["/w/repo/.gitignore", "/w/repo/.github/workflows/ci.yml", "/w/repo/src/.claude-notes.md", "/w/repo/CLAUDE.md"]) expect([f, write(f)]).toEqual([f, false]);
});

test("삭제·배포 같은 일을 묻는 질문은 비서가 대신 답하지 않는다", () => {
  const ask = (question: string) => needsHuman("AskUserQuestion", { questions: [{ question }] }, "/w");
  for (const q of ["이 데이터를 지워도 될까요?", "기존 파일을 덮어쓸까요?", "지금 배포할까요?", "원격에 푸시할까요?", "Delete the old table?"]) expect([q, ask(q)]).toEqual([q, true]);
  for (const q of ["어떤 라이브러리를 쓸까요?", "변수 이름은 무엇으로 할까요?"]) expect([q, ask(q)]).toEqual([q, false]);
});
