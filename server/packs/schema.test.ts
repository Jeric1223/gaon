import { expect, test } from "bun:test";
import { packSchema } from "./schema";

const base = {
  id: "fin", name: "Fin", description: "", onboarding: [], tabs: [], summary: [],
  mcp: { toss: { command: "npx", args: [], tools: { get_holdings: "read", submit: "commit" } } },
};
const ok = (records: unknown) => packSchema.safeParse({ ...base, records }).success;

test("records: read 등급 도구·5분 이상 주기·1d의 at은 통과한다", () => {
  expect(ok([{ name: "networth", tool: "get_holdings", every: "1d", at: "22:00", pick: { total: "summary.total" } }])).toBe(true);
  expect(ok([{ name: "p", tool: "get_holdings", args: { a: 1 }, every: "5m", pick: {} }])).toBe(true);
});

test("records: read 등급이 아니거나 없는 도구, 5분 미만, 1d가 아닌 at, 잘못된 이름은 거부한다", () => {
  const r = { name: "n", tool: "get_holdings", every: "1h", pick: {} };
  expect(ok([{ ...r, tool: "submit" }])).toBe(false);
  expect(ok([{ ...r, tool: "nope" }])).toBe(false);
  expect(ok([{ ...r, every: "4m" }])).toBe(false);
  expect(ok([{ ...r, every: "10s" }])).toBe(false);
  expect(ok([{ ...r, at: "09:00" }])).toBe(false);
  expect(ok([{ ...r, every: "1d", at: "25:00" }])).toBe(false);
  expect(ok([{ ...r, name: "../x" }])).toBe(false);
});

test("secretHelp는 https 링크만 허용한다", () => {
  const help = (url: string) => packSchema.safeParse({ ...base, secretHelp: { K: { label: "키", hint: "설명", url } } }).success;
  expect(help("https://example.com")).toBe(true);
  expect(help("javascript:alert(1)")).toBe(false);
  expect(help("http://example.com")).toBe(false);
});

test("theme.accent는 #rrggbb 색만 허용한다(CSS에 그대로 들어간다)", () => {
  const accent = (a: string) => packSchema.safeParse({ ...base, theme: { accent: a } }).success;
  expect(accent("#16a34a")).toBe(true);
  expect(accent("#16A34A")).toBe(true);
  expect(accent("red")).toBe(false);
  expect(accent("#fff")).toBe(false);
  expect(accent("url(https://evil.example/x)")).toBe(false);
  expect(accent("#16a34a; background: red")).toBe(false);
});

test("network는 any이거나 https 출처 목록만 허용한다", () => {
  const net = (network: unknown) => packSchema.safeParse({ ...base, network }).success;
  expect(net("any")).toBe(true);
  expect(net(["https://chat.googleapis.com", "https://*.ytimg.com", "https://localhost:8080"])).toBe(true);
  expect(net(["http://a.com"])).toBe(false);
  expect(net(["*"])).toBe(false);
  expect(net(["https://a.com; script-src *"])).toBe(false);
  expect(net(["https://a.com/path"])).toBe(false);
  expect(net("all")).toBe(false);
});

test("browser 위젯: https 주소이고 출처가 network에 허용돼 있어야 한다", () => {
  const pack = (url: string, network?: unknown) =>
    packSchema.safeParse({ ...base, network, tabs: [{ id: "t", title: "T", widgets: [{ type: "browser", url }] }] }).success;
  expect(pack("https://chat.google.com/", ["https://chat.google.com"])).toBe(true);
  expect(pack("https://chat.google.com/a/b", ["https://*.google.com"])).toBe(true);
  expect(pack("https://chat.google.com/", "any")).toBe(true);
  expect(pack("https://chat.google.com/")).toBe(false);
  expect(pack("https://evil.example/", ["https://chat.google.com"])).toBe(false);
  expect(pack("http://chat.google.com/", "any")).toBe(false);
  expect(pack("https://chat.google.com.evil.example/", ["https://*.google.com"])).toBe(false);
});

test("terminal 위젯: count는 1~12 정수이고 생략하면 1, 명령은 받지 않는다", () => {
  const parse = (w: unknown) => packSchema.safeParse({ ...base, tabs: [{ id: "t", title: "T", widgets: [w] }] });
  expect(parse({ type: "terminal", count: 6 }).success).toBe(true);
  expect(parse({ type: "terminal" }).success).toBe(true);
  for (const count of [0, 13, 1.5]) expect(parse({ type: "terminal", count }).success).toBe(false);
  const withCommand = parse({ type: "terminal", count: 2, command: "rm -rf ~" });
  expect(withCommand.success && "command" in (withCommand.data.tabs[0]!.widgets[0] as object)).toBe(false);
});

test("탭 columns: 1~4 정수만 받고 생략할 수 있다", () => {
  const parse = (columns?: unknown) => packSchema.safeParse({ ...base, tabs: [{ id: "t", title: "T", columns, widgets: [{ type: "chat" }] }] }).success;
  expect(parse()).toBe(true);
  expect(parse(2)).toBe(true);
  for (const c of [0, 5, 1.5, "2"]) expect(parse(c)).toBe(false);
});
