import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import type { TestProject } from "vitest/node";
import { PrismaClient } from "@/generated/prisma/client";
import { databaseUrl, DB_SCHEMA } from "@/lib/database-url";
import { seed } from "@/services/seed";
import { startPg } from "../scripts/pg";

/** The template is rebuilt whenever the migrations, the data or the seed code change. */
function templateName() {
  const h = createHash("sha256");
  for (const f of [...globSync("prisma/migrations/**/*.sql").sort(), "data/restaurants.json", "data/dishes.json", "src/services/seed.ts"]) h.update(readFileSync(f));
  return `twiggy_template_${h.digest("hex").slice(0, 16)}`;
}

/** Builds one migrated and seeded template database; every test file then clones it. */
export default async function setup(project: TestProject) {
  // CI provides TEST_PG_URL (a throwaway server). Locally we start an embedded Postgres.
  const external = process.env.TEST_PG_URL;
  const server = external ? null : await startPg(".pgdata-test", 54329);
  const url = (name: string) => (external ? `${external.replace(/\/$/, "")}/${name}` : server!.url(name));
  const admin = new pg.Client({ connectionString: url("postgres") });
  await admin.connect();
  const old = await admin.query("select datname from pg_database where datname like 'twiggy_test_%'");
  for (const r of old.rows) await admin.query(`drop database "${r.datname}" with (force)`);
  const template = templateName();
  const exists = (await admin.query("select 1 from pg_database where datname = $1", [template])).rowCount;
  if (!exists) {
    // Build under a temporary name and rename at the end, so an interrupted run never leaves a half-seeded template.
    await admin.query("drop database if exists twiggy_building with (force)");
    await admin.query("create database twiggy_building");
    const building = url("twiggy_building");
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: { ...process.env, DIRECT_URL: building, DATABASE_URL: building }, stdio: "pipe" });
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl(building) }, { schema: DB_SCHEMA }) });
    await seed(db);
    await db.$disconnect();
    await admin.query(`alter database twiggy_building rename to "${template}"`);
  }
  await admin.end();
  project.provide("pgTemplate", template);
  project.provide("pgBase", url(""));
  return async () => { await server?.pg.stop(); };
}
declare module "vitest" { export interface ProvidedContext { pgBase: string; pgTemplate: string } }
