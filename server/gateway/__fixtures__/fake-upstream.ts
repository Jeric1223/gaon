// 테스트용 가짜 upstream MCP (stdio). 호출 내역을 FAKE_LOG 파일에 한 줄씩 남긴다.
import { appendFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const log = (line: string) => appendFileSync(process.env.FAKE_LOG!, line + "\n");
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

const server = new McpServer({ name: "fake-toss", version: "0.0.0" });
const tokens = new Set<string>();

server.registerTool("toss_get_price", { inputSchema: { symbol: z.string() } }, async ({ symbol }) => {
  log(`call toss_get_price ${symbol} secret=${process.env.TOSS_CLIENT_ID ?? ""}`);
  return text(JSON.stringify({ symbol, price: 100 }));
});
server.registerTool("toss_prepare_order", { inputSchema: { symbol: z.string(), orderAmount: z.string() } }, async (a) => {
  log(`call toss_prepare_order ${a.symbol}`);
  const confirmationToken = `tok-${tokens.size + 1}`;
  tokens.add(confirmationToken);
  return text(JSON.stringify({ status: "awaiting_user_confirmation", preview: a, confirmationToken }));
});
server.registerTool(
  "toss_submit_prepared_order",
  { inputSchema: { confirmationToken: z.string(), userConfirmed: z.literal(true) } },
  async ({ confirmationToken }) => {
    log(`call toss_submit_prepared_order ${confirmationToken}`);
    if (!tokens.delete(confirmationToken)) return { ...text("unknown token"), isError: true };
    return text(JSON.stringify({ status: "submitted", orderId: "ord-1" }));
  },
);
server.registerTool("toss_ungraded_tool", { inputSchema: {} }, async () => {
  log("call toss_ungraded_tool");
  return text("ungraded");
});

await server.connect(new StdioServerTransport());
