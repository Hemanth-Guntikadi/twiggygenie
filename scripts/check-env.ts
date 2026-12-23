/** Checks the connections in .env without printing any secret. Reads only. */
import "dotenv/config";
import pg from "pg";
import { generateText } from "ai";
import { geminiModel } from "@/agent/llm";
import { databaseUrl } from "@/lib/database-url";
import { config } from "@/lib/config";

const hide = (s: string) => s.replace(/postgres(ql)?:\/\/\S+/g, "<url>").replace(/AIza\S+/g, "<key>").slice(0, 300);
const checks: Record<string, () => Promise<string>> = {
  ...Object.fromEntries(["DATABASE_URL", "DIRECT_URL"].map((k) => [k, async () => {
    const c = new pg.Client({ connectionString: databaseUrl(process.env[k] || process.env.DATABASE_URL!), connectionTimeoutMillis: 10_000 });
    await c.connect();
    const r = await c.query("select count(*)::int as n from information_schema.tables where table_schema = 'twiggy_genie'");
    await c.end();
    return `connected, ${r.rows[0].n} Twiggy Genie tables`;
  }])),
  GEMINI: async () => {
    const r = await generateText({ model: geminiModel(), prompt: "Reply with the single word ready.", maxRetries: 0, abortSignal: AbortSignal.timeout(30_000) });
    return `${config.geminiModel} answered "${r.text.trim()}"`;
  },
};
await Promise.all(Object.entries(checks).map(async ([name, fn]) => {
  try { console.log(`ok    ${name}: ${await fn()}`); } catch (e) { console.log(`FAIL  ${name}: ${hide((e as Error).message)}`); process.exitCode = 1; }
}));
