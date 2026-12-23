/** Runs a local Postgres on port 54330, migrated and seeded, until Ctrl+C. For development without Supabase. */
import { execFileSync } from "node:child_process";
import pg from "pg";
import { startPg } from "./pg";

const server = await startPg(".pgdata-dev", 54330);
const admin = new pg.Client({ connectionString: server.url("postgres") });
await admin.connect();
if (!(await admin.query("select 1 from pg_database where datname='twiggy'")).rowCount) await admin.query("create database twiggy");
await admin.end();
const url = server.url("twiggy");
process.env.DATABASE_URL = process.env.DIRECT_URL = url;
execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { stdio: "inherit" });
const { db } = await import("@/lib/db");
const { seed } = await import("@/services/seed");
console.log("Seeded:", await seed(db));
await db.$disconnect();
console.log(`Ready. DATABASE_URL=${url}`);
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => void server.pg.stop().then(() => process.exit(0)));
setInterval(() => {}, 1 << 30);
