import { expect, test } from "bun:test";
import { sshCommand, sshHosts } from "./ssh";

const CONFIG = `
# 주석
Host *
  ServerAliveInterval 30
Host dev-box  staging
  HostName 10.0.0.5
host prod-db
Host *.internal !bad web-?
Match host foo
Host dev-box
`;

test("sshHosts: ~/.ssh/config의 Host 이름만 순서대로, 와일드카드·부정 패턴·중복은 뺀다", () => {
  expect(sshHosts(CONFIG)).toEqual(["dev-box", "staging", "prod-db"]);
  expect(sshHosts("")).toEqual([]);
});

test("sshCommand: 목록에 있는 Host만 ssh -- <host>로, 없거나 옵션처럼 보이면 거부", () => {
  const hosts = ["dev-box", "-oProxyCommand=x"];
  expect(sshCommand("dev-box", hosts)).toEqual({ file: "ssh", args: ["--", "dev-box"] });
  expect(() => sshCommand("other", hosts)).toThrow("~/.ssh/config에 없는 Host입니다: other");
  expect(() => sshCommand("-oProxyCommand=x", hosts)).toThrow();
});
