import pg from "pg";
import { afterAll, inject } from "vitest";

const base = inject("pgBase");
const name = `twiggy_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
const admin = new pg.Client({ connectionString: `${base}postgres` });
await admin.connect();
await admin.query("select pg_advisory_lock(42)"); // a template can only be cloned by one session at a time
await admin.query(`create database "${name}" template "${inject("pgTemplate")}"`);
await admin.end();
process.env.DATABASE_URL = `${base}${name}`;

afterAll(async () => {
  const { db } = await import("@/lib/db");
  await db.$disconnect();
});
