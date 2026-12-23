import { now } from "@/lib/clock";
import { db, type Tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { safeName } from "@/domain/untrusted";
import type { Prisma, User } from "@/generated/prisma/client";
import { bill, dishEta, dishProblem, limitsFor, type Stated } from "./rules";

export const MAX_QUANTITY = 50;
const include = { items: { include: { dish: { include: { restaurant: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } } satisfies Prisma.CartInclude;

export async function loadCart(userId: string, tx: Tx = db) {
  const found = await tx.cart.findUnique({ where: { userId }, include });
  if (found) return found;
  // Not upsert: Prisma's upsert can fail when a new user's first requests arrive together.
  await tx.cart.createMany({ data: [{ userId }], skipDuplicates: true });
  return tx.cart.findUniqueOrThrow({ where: { userId }, include });
}
/** Takes the row lock on this user's cart until the transaction ends. */
export const lockCart = (userId: string, tx: Tx) => tx.cart.updateMany({ where: { userId }, data: { updatedAt: new Date() } });
export type LoadedCart = Awaited<ReturnType<typeof loadCart>>;

export function cartView(user: User, cart: LoadedCart) {
  const r = cart.items[0]?.dish.restaurant;
  return {
    restaurant: r ? { restaurant_id: r.id, name: safeName(r.name) } : null,
    items: cart.items.map((i) => ({
      dish_id: i.dishId, name: safeName(i.dish.name), quantity: i.quantity, unit_price: i.dish.price, line_total: i.dish.price * i.quantity,
      spice_level: i.dish.spiceLevel, ...(i.addedBy ? { added_by: i.addedBy } : {}),
    })),
    ...bill(cart.items.reduce((s, i) => s + i.dish.price * i.quantity, 0)),
    eta_minutes: r ? Math.max(...cart.items.map((i) => dishEta(user, i.dish, r))) : null,
    budget: user.budget,
  };
}
export type CartView = ReturnType<typeof cartView>;
export const viewCart = async (user: User) => cartView(user, await loadCart(user.id));

type SetItem = { dishId: string; quantity: number; startNewCart?: boolean; stated?: Stated; addedBy?: string; increment?: boolean };

/** Sets the quantity of one dish; 0 removes it. Guardrails run before anything is written. */
export async function setCartItem(user: User, a: SetItem) {
  const dishId = a.dishId.trim().toUpperCase();
  if (!Number.isInteger(a.quantity) || a.quantity < 0 || a.quantity > MAX_QUANTITY)
    throw new AppError("INVALID_INPUT", `Quantity must be a whole number from 0 to ${MAX_QUANTITY}.`, "Try another quantity.");
  const dish = await db.dish.findUnique({ where: { id: dishId }, include: { restaurant: true } });
  if (!dish) throw new AppError("NOT_FOUND", `There is no dish ${a.dishId}.`, "Use a dish_id from search_restaurants or get_menu.");
  if (a.quantity > 0) {
    const problem = dishProblem(user, limitsFor(user, a.stated), dish, dish.restaurant);
    if (problem) throw problem;
  }
  await loadCart(user.id);
  return db.$transaction(async (tx) => {
    await lockCart(user.id, tx); // serialise edits to one cart
    let cart = await loadCart(user.id, tx);
    if (a.quantity > 0 && cart.items.length && cart.restaurantId !== dish.restaurantId) {
      const current = cart.items[0].dish.restaurant;
      if (!a.startNewCart)
        throw new AppError("CART_RESTAURANT_CONFLICT", `The cart already has items from ${safeName(current.name)}. One order can only come from one restaurant.`,
          "Ask the user. To replace the cart, call add_to_cart again with start_new_cart: true.", { cart_restaurant_id: current.id, requested_restaurant_id: dish.restaurantId });
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      cart = { ...cart, items: [] };
    }
    const existing = cart.items.find((i) => i.dishId === dishId);
    const quantity = a.increment ? (existing?.quantity ?? 0) + a.quantity : a.quantity;
    if (quantity > MAX_QUANTITY) throw new AppError("INVALID_INPUT", `At most ${MAX_QUANTITY} of one dish.`, "Lower the quantity.");
    if ((existing?.quantity ?? 0) !== quantity) {
      if (quantity === 0) await tx.cartItem.deleteMany({ where: { cartId: cart.id, dishId } });
      else await tx.cartItem.upsert({
        where: { cartId_dishId: { cartId: cart.id, dishId } },
        create: { cartId: cart.id, dishId, quantity, addedBy: a.addedBy, createdAt: now() }, update: { quantity },
      });
      const left = await tx.cartItem.count({ where: { cartId: cart.id } });
      await tx.cart.update({ where: { id: cart.id }, data: { version: { increment: 1 }, restaurantId: left ? (quantity ? dish.restaurantId : cart.restaurantId) : null } });
    }
    return cartView(user, await loadCart(user.id, tx));
  });
}
