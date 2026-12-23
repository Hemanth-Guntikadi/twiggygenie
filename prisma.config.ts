import "dotenv/config";
import { defineConfig } from "prisma/config";
import { databaseUrl } from "./src/lib/database-url";

const raw = process.env.DIRECT_URL || process.env.DATABASE_URL;

// Migrations need a direct or session-mode connection; the app itself uses the pooled DATABASE_URL.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx scripts/seed.ts" },
  datasource: { url: raw ? databaseUrl(raw) : "" },
});
