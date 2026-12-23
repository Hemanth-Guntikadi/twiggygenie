import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { ToolName } from "@/mcp/schemas";

export type ToolError = { code: string; message: string; next_step?: string; details?: Record<string, any> };
export type ToolResult = { ok: true; data: any } | { ok: false; error: ToolError };
export type McpCall = (name: ToolName, args: Record<string, unknown>) => Promise<ToolResult>;

/** Genie is an ordinary MCP client of our own public endpoint: same URL, same bearer auth, same rules. */
export async function connectMcp(token: string, fetchImpl: typeof fetch = fetch): Promise<{ call: McpCall; close: () => Promise<void> }> {
  const url = process.env.MCP_URL || `http://127.0.0.1:${process.env.PORT || 3000}/mcp`;
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { fetch: fetchImpl, requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return {
    close: () => client.close(),
    async call(name, args) {
      const r = await client.callTool({ name, arguments: args });
      if (!r.isError) return { ok: true, data: r.structuredContent };
      const text = (r.content as { type: string; text?: string }[]).find((c) => c.type === "text")?.text ?? "";
      try { return { ok: false, error: JSON.parse(text).error }; } catch { return { ok: false, error: { code: "INVALID_INPUT", message: text } }; }
    },
  };
}
