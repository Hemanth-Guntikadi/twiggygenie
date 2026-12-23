import { body, requireUser, route } from "@/lib/http";
import { inputs } from "@/mcp/schemas";
import { listOrders, placeOrder } from "@/services/orders";

export const GET = route(async (request) => ({ orders: await listOrders(await requireUser(request)) }));
export const POST = route(async (request) => {
  const user = await requireUser(request);
  return placeOrder(user, (await body(request, inputs.place_order)).confirmation_id);
});
