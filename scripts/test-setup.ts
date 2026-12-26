// bun test 전체에 적용(bunfig.toml). 테스트가 실제 gh와 실제 원격에 닿지 않게 한다.
import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { LOCAL_GIT, noGh } from "./noGh";

const dir = mkdtempSync(path.join(tmpdir(), "gaon-test-"));
process.env.PATH = `${noGh(dir)}:${process.env.PATH}`;
process.env.GH_CONFIG_DIR = dir;
Object.assign(process.env, LOCAL_GIT);
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;
afterAll(() => rmSync(dir, { recursive: true, force: true }));
