import bcrypt from "bcryptjs";
import { z } from "zod";
import { CITIES, normalizeCity } from "@/domain/geo";
import { normalizeAllergens } from "@/domain/guardrails";
import { now } from "@/lib/clock";
import { randomToken, sha256 } from "@/lib/crypto";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import type { User } from "@/generated/prisma/client";

export type { User };
const SESSION_DAYS = 30;
const BCRYPT_COST = 11;

const diet = z.enum(["veg", "eggetarian", "nonveg", "jain"]);
const allergens = z.array(z.string().max(40)).max(30).transform(normalizeAllergens);
const budget = z.number().int().min(1).max(1_000_000).nullish();
const city = z.string().max(60).transform((s, ctx) => {
  const c = normalizeCity(s);
  if (!c) { ctx.addIssue({ code: "custom", message: `Unknown city. Use one of: ${Object.keys(CITIES).join(", ")}` }); return z.NEVER; }
  return c;
});

export const evalProfileSchema = z.object({ diet, allergens: allergens.default([]), city, budget });
export const signupSchema = z.object({
  email: z.email().max(200).transform((s) => s.toLowerCase()),
  password: z.string().min(8).max(72),
  name: z.string().trim().max(80).default(""),
  diet, allergens: allergens.default([]), city, budget,
  address: z.string().trim().max(200).optional(),
});
export const loginSchema = z.object({ email: z.string().max(200).transform((s) => s.trim().toLowerCase()), password: z.string().max(200) });
export const profileSchema = z.object({
  name: z.string().trim().max(80), address: z.string().trim().min(3).max(200), city, diet, allergens, budget,
  lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
}).partial();

const place = (c: string, address?: string) => ({ city: c, address: address || CITIES[c].address, lat: CITIES[c].lat, lng: CITIES[c].lng });

export async function signup(input: z.output<typeof signupSchema>): Promise<User> {
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  try {
    return await db.user.create({ data: {
      email: input.email, passwordHash, name: input.name, diet: input.diet, allergens: input.allergens,
      budget: input.budget ?? null, ...place(input.city, input.address),
    } });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw new AppError("CONFLICT", "That email already has an account.", "Log in instead.");
    throw e;
  }
}

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", BCRYPT_COST);
export async function login(input: z.output<typeof loginSchema>): Promise<User> {
  const user = await db.user.findUnique({ where: { email: input.email } });
  // Always run a comparison, so timing does not reveal which emails exist.
  const ok = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user?.passwordHash || !ok) throw new AppError("UNAUTHORIZED", "Wrong email or password.", "Check both and try again.");
  return user;
}

export async function createSession(userId: string) {
  const token = randomToken("sess");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.session.create({ data: { tokenHash: sha256(token), userId, expiresAt } });
  return { token, expiresAt };
}
export async function userFromSession(token: string): Promise<User | null> {
  const s = await db.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  return s && s.expiresAt > new Date() ? s.user : null;
}
export const deleteSession = (token: string) => db.session.deleteMany({ where: { tokenHash: sha256(token) } });

export async function createMcpToken(userId: string, name: string, kind: "user" | "eval" | "genie" = "user", ttlMs?: number) {
  const token = randomToken("twg");
  const row = await db.mcpToken.create({ data: { tokenHash: sha256(token), userId, name, kind, expiresAt: ttlMs ? new Date(Date.now() + ttlMs) : null } });
  return { token, id: row.id };
}
export async function userFromMcpToken(token: string): Promise<User | null> {
  const t = await db.mcpToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!t || t.revokedAt || (t.expiresAt && t.expiresAt <= new Date())) return null;
  if (t.kind === "user" && (!t.lastUsedAt || Date.now() - t.lastUsedAt.getTime() > 60_000))
    await db.mcpToken.updateMany({ where: { id: t.id }, data: { lastUsedAt: new Date() } });
  return t.user;
}
export const listMcpTokens = (userId: string) => db.mcpToken.findMany({
  where: { userId, kind: "user", revokedAt: null }, orderBy: { createdAt: "desc" },
  select: { id: true, name: true, createdAt: true, lastUsedAt: true },
});
export async function revokeMcpToken(userId: string, id: string) {
  const r = await db.mcpToken.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: now() } });
  if (r.count !== 1) throw new AppError("NOT_FOUND", "No such token.", "Reload the page.");
}

export async function createEvalUser(p: z.output<typeof evalProfileSchema>) {
  const user = await db.user.create({ data: { name: "Eval user", diet: p.diet, allergens: p.allergens, budget: p.budget ?? null, ...place(p.city) } });
  return { user, token: (await createMcpToken(user.id, "eval", "eval")).token };
}

export async function updateProfile(user: User, p: z.output<typeof profileSchema>): Promise<User> {
  const moved = p.city && p.city !== user.city ? place(p.city, p.address) : {};
  return db.user.update({ where: { id: user.id }, data: { ...p, ...moved, ...(p.lat !== undefined && p.lng !== undefined ? { lat: p.lat, lng: p.lng } : {}) } });
}

export const publicUser = (u: User) => ({ id: u.id, email: u.email, name: u.name, diet: u.diet, allergens: u.allergens, budget: u.budget, city: u.city, address: u.address, lat: u.lat, lng: u.lng });
