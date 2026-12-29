import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPack } from "../../server/packs/loader";
import { listSkills } from "../../server/skills/store";
import { attachPack, createWorkspace, openWorkspace } from "../../server/workspace/workspace";

const DIR = path.join(import.meta.dir);
let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "fin-pack-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

// 실제 toss MCP가 노출하는 29개 도구(2026-11-26 확인). 새 도구가 생기면 등급을 정하기 전까지 이 테스트가 막는다.
const READ = [
  "toss_get_buying_power", "toss_get_candles", "toss_get_commissions", "toss_get_conditional_order", "toss_get_conditional_orders",
  "toss_get_exchange_rate", "toss_get_holdings", "toss_get_market_calendar", "toss_get_market_indicator_candles",
  "toss_get_market_indicator_prices", "toss_get_market_investor_trading", "toss_get_order", "toss_get_orderbook", "toss_get_orders",
  "toss_get_price", "toss_get_rankings", "toss_get_recent_trades", "toss_get_sellable_quantity", "toss_get_short_selling",
  "toss_get_stock_investor_trading", "toss_get_stock_warnings", "toss_resolve_symbol",
];
const PREPARE = [
  "toss_prepare_conditional_order", "toss_prepare_conditional_order_cancel", "toss_prepare_conditional_order_modify",
  "toss_prepare_order", "toss_prepare_order_cancel", "toss_prepare_order_modify",
];

test("금융 팩이 로드되고 guard·secrets·온보딩이 선언돼 있다", async () => {
  const { manifest: m } = await loadPack(DIR);
  expect(m.id).toBe("finance");
  expect(m.guard).toBe("finance");
  expect(m.onboarding).toEqual(["harness", "workspace", "secrets"]);
  expect(m.secrets).toEqual(["TOSS_CLIENT_ID", "TOSS_CLIENT_SECRET"]);
  expect(m.tabs.flatMap((t) => t.widgets.map((w) => w.type))).toEqual(expect.arrayContaining(["approvals", "chat", "files", "custom"]));
});

test("대시보드는 보유 종목만 조회하는 위젯 코드이고, 순자산은 매일 22시에 기록한다", async () => {
  const { manifest: m } = await loadPack(DIR);
  const dash = m.tabs.find((t) => t.id === "dashboard")!;
  expect(dash.widgets).toEqual([{ type: "custom", entry: "widgets/dashboard.html", permissions: ["tool.read", "workspace.read"], tools: ["toss_get_holdings"] }]);
  const html = await readFile(path.join(DIR, "widgets/dashboard.html"), "utf8");
  expect(html).toContain('gaon.tool("toss_get_holdings"');
  expect(html).toContain('gaon.csv(".gaon/records/networth.csv")');
  expect(html).not.toMatch(/https?:\/\//);
  // tossinvest-mcp 0.4.2 formatHoldings(dist/src/tools/holdings.js)의 응답 형태
  expect(m.records).toEqual([
    { name: "networth", tool: "toss_get_holdings", every: "1d", at: "22:00", pick: { stock_krw: "totals.krw.marketValue", profit_krw: "totals.krw.profitLoss", stock_usd: "totals.usd.marketValue" } },
  ]);
});

test("toss 도구 29개가 모두 등급을 가지며 commit은 제출 도구 하나뿐이다", async () => {
  const tools = (await loadPack(DIR)).manifest.mcp!.toss!.tools;
  expect(Object.keys(tools).sort()).toEqual([...READ, ...PREPARE, "toss_submit_prepared_order"].sort());
  for (const t of READ) expect(tools[t]).toBe("read");
  for (const t of PREPARE) expect(tools[t]).toBe("prepare");
  expect(Object.entries(tools).filter(([, g]) => g === "commit").map(([t]) => t)).toEqual(["toss_submit_prepared_order"]);
});

test("템플릿에 .env·개인 수치·키 값이 없다", async () => {
  const files: string[] = [];
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else files.push(p);
    }
  };
  await walk(path.join(DIR, "templates"));
  expect(files.length).toBeGreaterThan(5);
  for (const f of files) {
    expect(path.basename(f)).not.toMatch(/^\.env/);
    const text = await readFile(f, "utf8");
    for (const bad of ["93,888,977", "83,060,793", "10,828,184", "13,028,722", "KORU", "TQQQ", "soehd"]) {
      expect(text.includes(bad), `${path.relative(DIR, f)}에 ${bad}`).toBe(false);
    }
  }
});

test("새 워크스페이스에 템플릿과 스킬 2개가 복사되고 가드레일은 사용자가 정하기 전까지 주문을 막는다", async () => {
  const pack = await loadPack(DIR);
  const dir = path.join(tmp, "ws");
  const ws = await createWorkspace(dir, pack);
  for (const f of ["goals.md", "portfolio.md", "profile.md", "history.md", "README.md", "CLAUDE.md", "automation/rules.json", "automation/snapshots.csv", "automation/networth.csv"]) {
    expect((await stat(path.join(dir, f))).isFile(), f).toBe(true);
  }
  expect((await listSkills(ws)).map((s) => s.name)).toEqual(["interview", "weekly-check"]);
  const g = JSON.parse(await readFile(path.join(dir, "automation/rules.json"), "utf8")).guardrails;
  expect(g.max_order_krw).toBe(0);
  expect(g.max_week_krw).toBe(0);
  expect(g.halt_if).toContain("토스 조회 실패");
});

test("기존 폴더에 붙여도 템플릿의 스킬 2개와 automation/rules.json이 들어온다", async () => {
  const dir = path.join(tmp, "existing");
  await mkdir(dir);
  const ws = await openWorkspace(dir);
  await attachPack(ws, await loadPack(DIR));
  expect((await listSkills(ws)).map((s) => s.name)).toEqual(["interview", "weekly-check"]);
  expect(await readFile(path.join(dir, "automation/rules.json"), "utf8")).toBe(await readFile(path.join(DIR, "templates/automation/rules.json"), "utf8"));
});

test("새 워크스페이스를 만든 뒤 붙이면 건너뛴 것 없이 열린다", async () => {
  const pack = await loadPack(DIR);
  const ws = await createWorkspace(path.join(tmp, "created"), pack);
  expect(await attachPack(ws, pack)).toEqual({ skipped: [] });
});
