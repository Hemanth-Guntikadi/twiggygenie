import { cookies } from "next/headers";
import type { z } from "zod";
import { type User, userFromMcpToken, userFromSession } from "@/services/auth";
import { AppError } from "./errors";

export const SESSION_COOKIE = "twiggy_session";

export async function setSessionCookie(token: string, expires: Date) {
  // COOKIE_INSECURE exists only for running a production build over plain http on localhost.
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production" && process.env.COOKIE_INSECURE !== "true", sameSite: "lax", path: "/", expires });
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? userFromSession(token) : null;
}

/** Identity comes from the session cookie or a bearer token, never from the request body. */
export async function requireUser(request: Request): Promise<User> {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const user = bearer ? await userFromMcpToken(bearer) : await currentUser();
  if (!user) throw new AppError("UNAUTHORIZED", "Please log in.", "Log in and try again.");
  return user;
}

export async function body<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S>> {
  const r = schema.safeParse(await request.json().catch(() => null));
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  throw new AppError("INVALID_INPUT", `${issue.path.join(".") || "body"}: ${issue.message}`, "Fix the input and try again.");
}

const hits = new Map<string, { n: number; reset: number }>();
/** Per-process limiter. On a serverless host each instance counts separately, so there it is only a soft limit. */
export function rateLimit(request: Request, bucket: string, max: number, windowMs = 60_000) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  const t = Date.now();
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
  const key = `${bucket}:${ip}`;
  const h = hits.get(key);
  if (!h || h.reset < t) return void hits.set(key, { n: 1, reset: t + windowMs });
  if (++h.n > max) throw new AppError("RATE_LIMITED", "Too many requests.", `Wait ${Math.ceil((h.reset - t) / 1000)} seconds.`);
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("authorization")) return true;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try { return new URL(origin).host === host; } catch { return false; }
}

/** Wraps a route: same-origin check for writes, and typed errors as JSON. */
export function route<C>(fn: (request: Request, ctx: C) => Promise<Response | object>) {
  return async (request: Request, ctx: C): Promise<Response> => {
    try {
      if (request.method !== "GET" && !sameOrigin(request)) throw new AppError("UNAUTHORIZED", "Cross-site request refused.", "Use the Twiggy site.");
      const out = await fn(request, ctx);
      return out instanceof Response ? out : Response.json(out);
    } catch (e) {
      if (e instanceof AppError) return Response.json(e.toJSON(), { status: e.status });
      console.error(e);
      return Response.json({ error: { code: "INTERNAL", message: "Something went wrong.", next_step: "Try again." } }, { status: 500 });
    }
  };
}
export type IdParams = { params: Promise<{ id: string }> };
