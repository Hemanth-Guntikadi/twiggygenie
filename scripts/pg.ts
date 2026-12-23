/** A real local Postgres for tests and development, so the live Supabase database is never touched. */
import { existsSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";

export async function startPg(dir: string, port: number) {
  const pg = new EmbeddedPostgres({
    databaseDir: dir, port, user: "postgres", password: "postgres", persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"], postgresFlags: ["-c", "fsync=off", "-c", "max_connections=200"],
    onLog: () => {}, onError: (e) => { if (e instanceof Error) console.error(e.message); },
  });
  if (!existsSync(`${dir}/PG_VERSION`)) await pg.initialise();
  await pg.start();
  return { pg, url: (name: string) => `postgresql://postgres:postgres@127.0.0.1:${port}/${name}` };
}
