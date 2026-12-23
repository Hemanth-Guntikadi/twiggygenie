import { body, requireUser, route } from "@/lib/http";
import { inputs } from "@/mcp/schemas";
import { setCartItem, viewCart } from "@/services/cart";

export const GET = route(async (request) => viewCart(await requireUser(request)));
export const PUT = route(async (request) => {
  const user = await requireUser(request);
  const a = await body(request, inputs.add_to_cart);
  return setCartItem(user, { dishId: a.dish_id, quantity: a.quantity, startNewCart: a.start_new_cart, stated: { allergens: a.exclude_allergens, diet: a.diet } });
});
