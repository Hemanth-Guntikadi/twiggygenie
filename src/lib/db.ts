import { PrismaPg } from "@prisma/adapter-pg";
import { attachDatabasePool } from "@vercel/functions";
import pg from "pg";
import { PrismaClient } from "@/generated/prisma/client";
import { databaseUrl, DB_SCHEMA } from "./database-url";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function create(): PrismaClient {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is not set");
  const pool = new pg.Pool({ connectionString: databaseUrl(raw), max: Number(process.env.DB_POOL_MAX || 10), ...(process.env.VERCEL ? { idleTimeoutMillis: 5000 } : {}) });
  pool.on("error", (e) => console.error("[db] idle connection lost:", e.message)); // the pool replaces it
  if (process.env.VERCEL) attachDatabasePool(pool); // closes idle connections before an instance is suspended
  return new PrismaClient({ adapter: new PrismaPg(pool, { schema: DB_SCHEMA }) });
}

/** One shared client, created on first use so `next build` needs no database. */
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_t, prop) {
    const client = (globalForPrisma.prisma ??= create());
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
export type Tx = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;
