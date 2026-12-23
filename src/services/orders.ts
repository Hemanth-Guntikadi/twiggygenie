import { config } from "@/lib/config";
import { now } from "@/lib/clock";
import { randomToken, sha256 } from "@/lib/crypto";
import { db, type Tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { unlabelledAllergens } from "@/domain/guardrails";
import { buildSchedule, canTransition, statusAt, timeline } from "@/domain/lifecycle";
import { safeName } from "@/domain/untrusted";
import type { Order, OrderItem, User } from "@/generated/prisma/client";
import { cartView, loadCart, type LoadedCart } from "./cart";
import { dishProblem, limitsFor, type Stated } from "./rules";

type PreviewArgs = Stated & { acceptedTotal?: number };

/** Everything the confirmation is bound to. If any of it changes, the fingerprint no longer matches. */
const fingerprint = (user: User, cart: LoadedCart, total: number) => sha256(JSON.stringify([
  user.id, user.address, user.lat, user.lng, cart.restaurantId, cart.items.map((i) => [i.dishId, i.quantity, i.dish.price]).sort(), total,
]));

/** Re-runs every rule against live data. Used by preview and again, inside the transaction, by place. */
function checkCart(user: User, cart: LoadedCart, a: PreviewArgs) {
  if (!cart.items.length) throw new AppError("CART_EMPTY", "The cart is empty.", "Add a dish with add_to_cart first.");
  const limits = limitsFor(user, a);
  for (const i of cart.items) {
    const p = dishProblem(user, limits, i.dish, i.dish.restaurant);
    if (p) throw p;
  }
  const view = cartView(user, cart);
  if (limits.maxEta != null && view.eta_minutes! > limits.maxEta)
    throw new AppError("ETA_EXCEEDED", `This would arrive in about ${view.eta_minutes} minutes, over the ${limits.maxEta} minute limit.`,
      "Offer a faster dish, or ask the user whether the later time is fine and preview without max_eta_minutes.", { eta_minutes: view.eta_minutes, max_eta_minutes: limits.maxEta });
  const over = limits.budget != null && view.total > limits.budget;
  if (over && a.acceptedTotal !== view.total)
    throw new AppError("OVER_BUDGET", `The total is ₹${view.total}, over the ₹${limits.budget} budget. No confirmation id was issued.`,
      `Tell the user the total and the budget. Only if they clearly accept it, call preview_order again with accepted_total: ${view.total}. Otherwise change the cart.`,
      { total: view.total, budget: limits.budget, over_by: view.total - limits.budget!, preview: { ...view, address: user.address } });
  return { view, limits, over };
}

async function issue(tx: Tx, user: User, cart: LoadedCart, total: number, constraints: PreviewArgs, confirmationsLeft: number) {
  const confirmation_id = randomToken("conf");
  const expiresAt = new Date(now().getTime() + config.confirmationTtlMs);
  await tx.orderPreview.create({ data: {
    idHash: sha256(confirmation_id), userId: user.id, cartVersion: cart.version, fingerprint: fingerprint(user, cart, total),
    total, constraints, confirmationsLeft, expiresAt, createdAt: now(),
  } });
  return { confirmation_id, expires_at: expiresAt.toISOString() };
}

export async function previewOrder(user: User, a: PreviewArgs = {}) {
  const cart = await loadCart(user.id);
  const { view, limits, over } = checkCart(user, cart, a);
  const highValue = view.total > config.highValueLimit;
  const unlabelled = unlabelledAllergens(limits.allergens);
  const warnings = [
    ...(over ? [`₹${view.total} is over the ₹${limits.budget} budget; the user accepted this total.`] : []),
    ...(highValue ? [`Above ₹${config.highValueLimit}: the user will be asked to confirm a second time.`] : []),
    ...(unlabelled.length ? [`Restaurants here do not label ${unlabelled.join(", ").replace(/_/g, " ")}. It was checked by dish name only.`] : []),
  ];
  const constraints: PreviewArgs = { maxTotal: a.maxTotal, maxEta: a.maxEta, allergens: a.allergens, diet: a.diet, acceptedTotal: a.acceptedTotal };
  return { ...view, address: user.address, warnings, requires_second_confirmation: highValue, ...(await issue(db, user, cart, view.total, constraints, highValue ? 1 : 0)) };
}

const invalid = (why: string) => new AppError("CONFIRMATION_INVALID", why, "Call preview_order, show the user the result, and use the new confirmation_id after they say yes.");

export async function placeOrder(user: User, confirmationId: string) {
  const idHash = sha256(confirmationId.trim());
  const outcome = await db.$transaction(async (tx) => {
    // Lock the cart first, so two confirmations for the same cart cannot both succeed.
    await tx.$queryRaw`select id from carts where user_id = ${user.id} for update`;
    const at = now();
    const p = await tx.orderPreview.findFirst({ where: { idHash, userId: user.id } });
    if (!p) throw invalid("That confirmation id is not valid.");
    if (p.consumedAt) throw invalid("That confirmation id was already used.");
    if (p.expiresAt <= at) throw new AppError("CONFIRMATION_EXPIRED", "That confirmation id has expired.", "Call preview_order again and ask the user to confirm the new preview.");

    const fresh = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
    const cart = await loadCart(user.id, tx);
    if (cart.version !== p.cartVersion || !cart.items.length)
      throw new AppError("CART_CHANGED", "The cart changed after that preview.", "Call preview_order again and ask the user to confirm the new preview.");
    const constraints = p.constraints as PreviewArgs;
    const { view } = checkCart(fresh, cart, constraints);
    if (fingerprint(fresh, cart, view.total) !== p.fingerprint)
      throw new AppError("CART_CHANGED", "The price, total or delivery address changed after that preview.", "Call preview_order again and ask the user to confirm the new preview.");

    const consumed = await tx.orderPreview.updateMany({ where: { idHash, userId: user.id, consumedAt: null, expiresAt: { gt: at } }, data: { consumedAt: at } });
    if (consumed.count !== 1) throw invalid("That confirmation id was already used.");

    // Returned rather than thrown, because throwing would roll back the consumed id and the new one.
    if (p.confirmationsLeft > 0) return { second: await issue(tx, fresh, cart, view.total, constraints, 0), total: view.total };

    const r = cart.items[0].dish.restaurant;
    const order = await tx.order.create({
      data: {
        userId: user.id, previewHash: idHash, restaurantId: r.id, restaurantName: r.name, subtotal: view.subtotal, deliveryFee: view.delivery_fee, tax: view.tax,
        total: view.total, etaMinutes: view.eta_minutes!, address: fresh.address,
        ...buildSchedule(at, Math.max(...cart.items.map((i) => i.dish.prepMinutes)), view.eta_minutes!),
        items: { create: cart.items.map((i) => ({ dishId: i.dishId, name: i.dish.name, price: i.dish.price, quantity: i.quantity, addedBy: i.addedBy })) },
        events: { create: { status: "PLACED", at } },
      },
      include: { items: true },
    });
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({ where: { id: cart.id }, data: { version: { increment: 1 }, restaurantId: null } });
    await tx.groupCart.updateMany({ where: { cartId: cart.id, closedAt: null }, data: { closedAt: at } });
    return { order };
  }, { timeout: 15_000 });

  if (outcome.second)
    throw new AppError("HIGH_VALUE_CONFIRMATION_REQUIRED", `The order was NOT placed. ₹${outcome.total} is above ₹${config.highValueLimit}, so the user must confirm again.`,
      "Ask the user again, stating the total. Only after a new, clear yes, call place_order with the new confirmation_id.", { total: outcome.total, ...outcome.second });
  return orderView(outcome.order!);
}

export function orderView(o: Order & { items: OrderItem[] }) {
  const at = now();
  const status = statusAt(o, at);
  return {
    order_id: o.id, status, restaurant: { restaurant_id: o.restaurantId, name: safeName(o.restaurantName) },
    items: o.items.map((i) => ({ dish_id: i.dishId, name: safeName(i.name), quantity: i.quantity, unit_price: i.price })),
    total: o.total, address: o.address, placed_at: o.placedAt.toISOString(), eta_minutes: o.etaMinutes,
    minutes_remaining: status === "DELIVERED" || status === "CANCELLED" ? 0 : Math.max(1, Math.ceil(((o.deliveredAt.getTime() - at.getTime()) * config.simulatorSpeed) / 60_000)),
    can_cancel: canTransition(status, "CANCELLED"),
    timeline: timeline(o, at).map((e) => ({ status: e.status, at: e.at.toISOString() })),
  };
}
export type OrderView = ReturnType<typeof orderView>;

/** The newest order when no id is given. */
async function findOrder(user: User, orderId?: string) {
  const o = await db.order.findFirst({ where: { userId: user.id, ...(orderId ? { id: orderId.trim() } : {}) }, orderBy: { placedAt: "desc" }, include: { items: true } });
  if (!o) throw new AppError("NOT_FOUND", orderId ? "You have no order with that id." : "You have no orders yet.", "Call track_order without an id to see the latest order.");
  return o;
}

export async function trackOrder(user: User, orderId?: string) {
  const o = await findOrder(user, orderId);
  await db.orderEvent.createMany({ skipDuplicates: true, data: timeline(o, now()).map((e) => ({ orderId: o.id, status: e.status, at: e.at })) });
  return orderView(o);
}

export async function cancelOrder(user: User, orderId?: string) {
  const o = await findOrder(user, orderId);
  const at = now();
  // The condition is in the UPDATE, so a cancel cannot race with the kitchen starting or a second cancel.
  const r = await db.order.updateMany({ where: { id: o.id, userId: user.id, cancelledAt: null, preparingAt: { gt: at } }, data: { cancelledAt: at } });
  if (r.count !== 1) {
    const status = statusAt(await findOrder(user, o.id), at);
    throw new AppError("CANNOT_CANCEL", `This order is ${status.replace(/_/g, " ").toLowerCase()} and can no longer be cancelled.`, "Tell the user. Orders can be cancelled only before the kitchen starts.", { order_id: o.id, status });
  }
  return trackOrder(user, o.id);
}

export async function listOrders(user: User, take = 20) {
  return (await db.order.findMany({ where: { userId: user.id }, orderBy: { placedAt: "desc" }, take, include: { items: true } })).map(orderView);
}
