import { z } from "zod";
import { body, requireUser, route } from "@/lib/http";
import { createMcpToken, listMcpTokens } from "@/services/auth";

export const GET = route(async (request) => ({ tokens: await listMcpTokens((await requireUser(request)).id) }));
export const POST = route(async (request) => {
  const user = await requireUser(request);
  const { name } = await body(request, z.object({ name: z.string().trim().min(1).max(60) }));
  return createMcpToken(user.id, name); // the only time the token itself is shown
});
