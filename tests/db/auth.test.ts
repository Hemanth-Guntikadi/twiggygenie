import { expect, it } from "vitest";
import * as auth from "@/services/auth";
import { db } from "@/lib/db";
import { seed } from "@/services/seed";

const input = auth.signupSchema.parse({ email: "A@Example.com", password: "correct horse", diet: "veg", allergens: ["groundnut"], city: "bangalore", budget: 400 });

it("signs up, logs in, and stores only hashes", async () => {
  const u = await auth.signup(input);
  expect(u).toMatchObject({ email: "a@example.com", city: "Bengaluru", allergens: ["peanut"], budget: 400 });
  expect(u.passwordHash).toMatch(/^\$2/);
  await expect(auth.signup(input)).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(auth.login({ email: "a@example.com", password: "wrong" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(auth.login({ email: "nobody@example.com", password: "wrong" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  const s = await auth.createSession((await auth.login({ email: "a@example.com", password: "correct horse" })).id);
  expect((await auth.userFromSession(s.token))?.id).toBe(u.id);
  expect(JSON.stringify(await db.session.findMany())).not.toContain(s.token);
  await auth.deleteSession(s.token);
  expect(await auth.userFromSession(s.token)).toBeNull();
});

it("revokes and expires MCP tokens, and only for their owner", async () => {
  const a = await auth.createEvalUser(auth.evalProfileSchema.parse({ diet: "jain", allergens: [], city: "Pune", budget: 500 }));
  const b = await auth.createEvalUser(auth.evalProfileSchema.parse({ diet: "nonveg", city: "bombay" }));
  expect(b.user).toMatchObject({ city: "Mumbai", budget: null });
  const t = await auth.createMcpToken(a.user.id, "laptop");
  await expect(auth.revokeMcpToken(b.user.id, t.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect((await auth.userFromMcpToken(t.token))?.id).toBe(a.user.id);
  await auth.revokeMcpToken(a.user.id, t.id);
  expect(await auth.userFromMcpToken(t.token)).toBeNull();
  const old = await auth.createMcpToken(a.user.id, "old", "genie", 1);
  await new Promise((r) => setTimeout(r, 10));
  expect(await auth.userFromMcpToken(old.token)).toBeNull();
  expect(await auth.userFromMcpToken("twg_fake")).toBeNull();
});

it("seeding twice changes nothing", async () => {
  expect(await seed(db)).toEqual({ restaurants: 120, dishes: 3000 });
});

it("has row level security on, with no policies, on every table", async () => {
  const open = await db.$queryRaw`select relname::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='twiggy_genie' and relkind='r' and not relrowsecurity`;
  expect(open).toEqual([]);
  expect(await db.$queryRaw`select policyname::text from pg_policies where schemaname='twiggy_genie'`).toEqual([]);
});
