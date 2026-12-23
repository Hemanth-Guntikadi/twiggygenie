import { body, rateLimit, route } from "@/lib/http";
import { createEvalUser, evalProfileSchema } from "@/services/auth";

/** Required by the brief: a fresh user with this profile, and a bearer token for /mcp. */
export const POST = route(async (request) => {
  rateLimit(request, "eval-token", 300);
  const { token } = await createEvalUser(await body(request, evalProfileSchema));
  return { token };
});
