import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { handleMcp } from "@/mcp/server";

type Payload = Record<string, any>;
export type Call = (name: string, args?: Payload) => Promise<Payload & { code?: string }>;

/** The official MCP client speaking Streamable HTTP to our real handler, without opening a port. */
export async function connect(token: string): Promise<{ client: Client; call: Call }> {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://twiggy.test/mcp"), {
    fetch: (url, init) => handleMcp(new Request(url, init)),
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  const call: Call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    if (!r.isError) return r.structuredContent as Payload;
    const text = (r.content as { text: string }[])[0].text;
    try { return JSON.parse(text).error; } catch { return { code: "SCHEMA", message: text }; }
  };
  return { client, call };
}
