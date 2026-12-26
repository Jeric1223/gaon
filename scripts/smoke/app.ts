// 임시 HOME에서 가짜 하네스 서버와 빌드한 화면을 띄우고 Chrome으로 연다. 다른 화면 점검도 이것을 쓴다.
import { randomBytes } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { LOCAL_GIT, noGh } from "../noGh";
import { openChrome, type Page } from "./chrome";
import type { Run } from "./run";

const ROOT = path.resolve(import.meta.dirname, "../..");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png" };

/** dist를 건드리지 않고 임시 폴더에 빌드한다. */
async function buildWeb(run: Run, config?: string): Promise<string> {
  const out = path.join(run.dir, "web");
  const child = run.spawn(path.join(ROOT, "node_modules/.bin/vite"), ["build", "--outDir", out, "--emptyOutDir", "--logLevel", "error", ...(config ? ["--config", config] : [])], { cwd: ROOT, env: process.env });
  let log = "";
  child.stdout?.on("data", (d) => (log += d));
  child.stderr?.on("data", (d) => (log += d));
  const code = await new Promise<number | null>((r) => child.on("close", r));
  if (code !== 0) throw new Error(`화면 빌드 실패(${code}):\n${log}`);
  return out;
}

async function serveStatic(run: Run, root: string): Promise<number> {
  const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const file = path.join(root, name === "/" ? "index.html" : name);
    if (!file.startsWith(root + path.sep)) return void res.writeHead(403).end();
    readFile(file).then(
      (body) => res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(body),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  run.defer(() => {
    server.closeAllConnections();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

async function startFakeServer(run: Run, token: string, env: Record<string, string> = {}): Promise<number> {
  const home = path.join(run.dir, "home");
  await mkdir(home);
  // 사용자의 환경(API 키·CLAUDE_CONFIG_DIR 등)은 넘기지 않는다.
  const child = run.spawn("node", ["--import", "tsx", "scripts/smoke/server.ts"], {
    cwd: ROOT,
    // 화면 점검이 실제 gh를 부르지 않게 한다. gh가 필요한 점검은 env.PATH에 자기 가짜를 앞세운다.
    env: { PATH: `${noGh(run.dir)}:${process.env.PATH}`, HOME: home, TMPDIR: run.dir, SHELL: "/bin/sh", LANG: "ko_KR.UTF-8", GAON_SMOKE_TOKEN: token, ...LOCAL_GIT, ...env },
  });
  let out = "";
  let err = "";
  child.stderr?.on("data", (d) => (err += d));
  return new Promise<number>((resolve, reject) => {
    child.stdout?.on("data", (d) => {
      out += d;
      const port = out.match(/^ready (\d+)$/m)?.[1];
      if (port) resolve(Number(port));
    });
    child.on("close", (code) => reject(new Error(`점검 서버가 끝났습니다(${code}):\n${err}`)));
  });
}

/** viteConfig: 점검용으로 고쳐 빌드할 때의 설정 파일. 없으면 제품과 같은 빌드. */
export async function serveApp(run: Run, opts: { viteConfig?: string; serverEnv?: Record<string, string> } = {}): Promise<string> {
  const token = randomBytes(16).toString("hex");
  const webPort = await serveStatic(run, await buildWeb(run, opts.viteConfig));
  const port = await startFakeServer(run, token, opts.serverEnv);
  return `http://127.0.0.1:${webPort}/#port=${port}&token=${token}`;
}

export async function openApp(run: Run, opts: { viteConfig?: string; serverEnv?: Record<string, string>; initScript?: string } = {}): Promise<Page> {
  const url = await serveApp(run, opts);
  const page = await openChrome(run);
  if (opts.initScript) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: opts.initScript });
  await page.goto(url);
  return page;
}
