import { now } from "@/lib/clock";
import { randomToken, sha256 } from "@/lib/crypto";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import type { User } from "@/generated/prisma/client";
import { cartView, loadCart, setCartItem } from "./cart";
import { getMenu } from "./catalog";

const TTL_MS = 2 * 3_600_000;

/** A link that lets friends add dishes to the host's cart. Only the host can preview, confirm and order. */
export async function createGroup(host: User) {
  const cart = await loadCart(host.id);
  if (!cart.items.length) throw new AppError("CART_EMPTY", "Add a dish first, so friends know which restaurant it is.", "Add something to your cart, then share.");
  const token = randomToken("grp");
  const expiresAt = new Date(now().getTime() + TTL_MS);
  await db.$transaction([
    db.groupCart.updateMany({ where: { hostUserId: host.id, closedAt: null }, data: { closedAt: now() } }),
    db.groupCart.create({ data: { hostUserId: host.id, cartId: cart.id, tokenHash: sha256(token), expiresAt } }),
  ]);
  return { path: `/g/${token}`, expires_at: expiresAt.toISOString() };
}

async function findHost(token: string): Promise<User> {
  const g = await db.groupCart.findUnique({ where: { tokenHash: sha256(token) }, include: { host: true } });
  if (!g || g.closedAt || g.expiresAt <= now()) throw new AppError("NOT_FOUND", "This group order has ended.", "Ask your friend for a new link.");
  return g.host;
}

/** What a friend sees: the shared cart and dishes that suit the host. No address, budget or allergy details. */
export async function groupView(token: string) {
  const host = await findHost(token);
  const cart = cartView(host, await loadCart(host.id));
  const menu = cart.restaurant ? await getMenu(host, cart.restaurant.restaurant_id) : null;
  return {
    host: host.name || "Your friend", restaurant: cart.restaurant, total: cart.total,
    items: cart.items.map((i) => ({ name: i.name, quantity: i.quantity, line_total: i.line_total, added_by: i.added_by ?? null })),
    dishes: (menu?.dishes ?? []).filter((d) => d.orderable).map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, spice_level: d.spice_level, veg_type: d.veg_type, allergens: d.allergens })),
  };
}

export async function addToGroup(token: string, name: string, dishId: string, quantity: number) {
  const host = await findHost(token);
  const cart = await loadCart(host.id);
  if (!cart.items.length) throw new AppError("CART_EMPTY", "The host has emptied the cart.", "Ask them to pick a restaurant again.");
  // The same function, and so the same allergen, diet and opening checks, as the host's own cart.
  try { await setCartItem(host, { dishId, quantity, addedBy: name, increment: true }); }
  catch (e) {
    if (e instanceof AppError && (e.code === "ALLERGEN_BLOCKED" || e.code === "DIET_BLOCKED"))
      throw new AppError(e.code, "That dish doesn't suit the host, so it can't be added.", "Pick another dish.");
    throw e;
  }
  return groupView(token);
}
