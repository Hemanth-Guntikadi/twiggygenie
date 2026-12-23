/** Local Postgres + migrations + seed + the production build on one port. Used by Playwright and the evals. */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { startPg } from "./pg";

const NEXT = "node_modules/next/dist/bin/next";
export type LocalServer = { baseUrl: string; databaseUrl: string; stop: () => Promise<void> };

export async function serveLocal(o: { name: string; port: number; pgPort: number; env?: Record<string, string> }): Promise<LocalServer> {
  const external = process.env.TEST_PG_URL;
  const server = external ? null : await startPg(`.pgdata-${o.name}`, o.pgPort);
  const url = (db: string) => (external ? `${external.replace(/\/$/, "")}/${db}` : server!.url(db));
  const dbName = `twiggy_${o.name}`;
  const admin = new pg.Client({ connectionString: url("postgres") });
  await admin.connect();
  await admin.query(`drop database if exists ${dbName} with (force)`); // always a fresh database
  await admin.query(`create database ${dbName}`);
  await admin.end();
  const databaseUrl = url(dbName);
  const env = { ...process.env, DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, PORT: String(o.port), COOKIE_INSECURE: "true", MCP_URL: `http://127.0.0.1:${o.port}/mcp`, ...o.env } as NodeJS.ProcessEnv;
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env, stdio: "pipe" });
  execFileSync(process.execPath, ["--import", "tsx", "scripts/seed.ts"], { env, stdio: "pipe" });
  const child: ChildProcess = spawn(process.execPath, [NEXT, "start", "-p", String(o.port)], { env, stdio: ["ignore", "ignore", "inherit"] });
  const baseUrl = `http://127.0.0.1:${o.port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error("next start exited. Run `npm run build` first.");
    if (await fetch(`${baseUrl}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 120) throw new Error("The server did not become healthy.");
    await new Promise((r) => setTimeout(r, 250));
  }
  return { baseUrl, databaseUrl, stop: async () => { child.kill(); await server?.pg.stop(); } };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await serveLocal({ name: "e2e", port: 3100, pgPort: 54331, env: { CLOCK_START: "2026-12-23T19:30:00+05:30", SIMULATOR_SPEED: "60" } });
  console.log(`Ready on ${s.baseUrl}`);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void s.stop().then(() => process.exit(0)));
}
