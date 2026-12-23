import { body, requireUser, route } from "@/lib/http";
import { inputs } from "@/mcp/schemas";
import { previewOrder } from "@/services/orders";

export const POST = route(async (request) => {
  const user = await requireUser(request);
  const a = await body(request, inputs.preview_order);
  return previewOrder(user, { maxTotal: a.max_total, maxEta: a.max_eta_minutes, allergens: a.exclude_allergens, diet: a.diet, acceptedTotal: a.accepted_total });
});
