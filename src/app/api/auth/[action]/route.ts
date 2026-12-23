import { cookies } from "next/headers";
import { AppError } from "@/lib/errors";
import { body, rateLimit, route, SESSION_COOKIE, setSessionCookie } from "@/lib/http";
import { createSession, deleteSession, login, loginSchema, publicUser, signup, signupSchema } from "@/services/auth";

export const POST = route(async (request, { params }: { params: Promise<{ action: string }> }) => {
  const { action } = await params;
  if (action === "logout") {
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    if (token) await deleteSession(token);
    jar.delete(SESSION_COOKIE);
    return { ok: true };
  }
  rateLimit(request, "auth", 20);
  const user = action === "signup" ? await signup(await body(request, signupSchema))
    : action === "login" ? await login(await body(request, loginSchema)) : null;
  if (!user) throw new AppError("NOT_FOUND", "Unknown action.", "Use signup, login or logout.");
  const s = await createSession(user.id);
  await setSessionCookie(s.token, s.expiresAt);
  return { user: publicUser(user) };
});
