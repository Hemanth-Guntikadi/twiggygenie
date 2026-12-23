import { z } from "zod";
import { body, rateLimit, route } from "@/lib/http";
import { addToGroup, groupView } from "@/services/group";

type Ctx = { params: Promise<{ token: string }> };
export const GET = route(async (_request, { params }: Ctx) => groupView((await params).token));
export const POST = route(async (request, { params }: Ctx) => {
  rateLimit(request, "group", 40);
  const { token } = await params;
  const a = await body(request, z.object({ name: z.string().trim().min(1).max(30).regex(/^[\p{L}\p{M}\p{N} .'-]+$/u, "Use letters and numbers"), dish_id: z.string().max(20), quantity: z.number().int().min(1).max(5) }));
  return addToGroup(token, a.name, a.dish_id, a.quantity);
});
