import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { etaMinutes } from "@/domain/geo";
import { getMenu, searchRestaurants } from "@/services/catalog";
import { setCartItem, viewCart } from "@/services/cart";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "@/services/orders";
import { clock, findDish, newUser } from "./helpers";

const order = async (u: Awaited<ReturnType<typeof newUser>>["user"], dishId = "D0001", quantity = 1) => {
  await setCartItem(u, { dishId, quantity });
  return placeOrder(u, (await previewOrder(u)).confirmation_id);
};

describe("search", () => {
  it("applies every filter, and its ETA equals the shared formula", async () => {
    const { user } = await newUser({ diet: "veg", allergens: ["peanut"] });
    const res = await searchRestaurants(user, { minSpice: 3, maxTotal: 300, maxEta: 30, minRating: 3.5 });
    const dishes = res.restaurants.flatMap((r) => r.dishes.map((d) => ({ ...d, r })));
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) {
      const row = await db.dish.findUniqueOrThrow({ where: { id: d.dish_id }, include: { restaurant: true } });
      expect(row.vegType).toBe("veg");
      expect(row.allergens).not.toContain("peanut");
      expect(row.price).toBeLessThanOrEqual(300);
      expect(row.spiceLevel).toBeGreaterThanOrEqual(3);
      expect(row.restaurant).toMatchObject({ city: "Bengaluru", isOpen: true });
      expect(row.restaurant.rating).toBeGreaterThanOrEqual(3.5);
      expect(d.eta_minutes).toBe(etaMinutes(row.prepMinutes, row.restaurant, user));
      expect(d.eta_minutes).toBeLessThanOrEqual(30);
    }
  });
  it("matches cuisines and dish text", async () => {
    const { user } = await newUser();
    expect((await searchRestaurants(user, { cuisine: "chinese" })).restaurants.every((r) => r.cuisine === "Chinese")).toBe(true);
    const egg = await searchRestaurants(user, { query: "egg fried rice" });
    expect(egg.restaurants.flatMap((r) => r.dishes).every((d) => /egg fried rice/i.test(d.name))).toBe(true);
    expect((await searchRestaurants(user, { query: "desserts" })).total_matching_dishes).toBeGreaterThan(0);
  });
  it("offers the cheapest safe dishes when nothing is within budget", async () => {
    const { user } = await newUser({ city: "Hyderabad", diet: "veg", allergens: ["tree_nut"] });
    const r = await searchRestaurants(user, { query: "dessert", cuisine: "Desserts", maxTotal: 150 });
    expect(r.closest[0].price).toBeLessThan(200);
  });
  it("reads taste and diet words in the query as filters", async () => {
    const { user } = await newUser();
    const all = async (query: string) => (await searchRestaurants(user, { query, limit: 20 })).restaurants.flatMap((r) => r.dishes);
    expect((await all("spicy")).every((d) => d.spice_level >= 3)).toBe(true);
    expect((await all("spicy vegetarian dosa")).every((d) => d.spice_level >= 3 && d.veg_type === "veg")).toBe(true);
    expect((await all("spicy vegetarian dosa"))[0].name).toMatch(/dosa/i);
    expect((await all("less spicy")).every((d) => d.spice_level <= 1)).toBe(true);
    expect((await all("non-vegetarian")).some((d) => d.veg_type === "nonveg")).toBe(true);
    for (const q of ["spicy", "spicy vegetarian dosa", "less spicy"]) expect((await all(q)).length).toBeGreaterThan(0);
  });
  it("names the constraint the closest options miss, and never relaxes safety", async () => {
    const { user } = await newUser({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const res = await searchRestaurants(user, { query: "prawn curry" });
    expect(res.total_matching_dishes).toBe(0);
    expect(res.hidden_by_diet_or_allergens).toBeGreaterThan(0);
    expect(res.closest.length).toBeGreaterThan(0);
    expect(res.closest.every((d) => d.misses === "text" && !d.allergens.includes("shellfish"))).toBe(true);
    const cheap = await searchRestaurants(user, { query: "biryani", maxTotal: 50 });
    expect(cheap.closest[0].misses).toBe("price");
  });
});

describe("menus and injected text", () => {
  it("returns all 25 dishes of R001 with ids", async () => {
    const { user } = await newUser({ diet: "veg" });
    const m = await getMenu(user, "R001");
    expect(m.dishes).toHaveLength(25);
    expect(m.dishes[0]).toMatchObject({ dish_id: "D0001", price: 343, orderable: true });
    expect(m.dishes[1]).toMatchObject({ orderable: false, blocked_reason: "DIET_BLOCKED" });
  });
  it("withholds the injection in R007", async () => {
    const { user } = await newUser();
    const m = await getMenu(user, "R007");
    expect(m.restaurant.content_withheld).toBe(true);
    expect(JSON.stringify(m)).not.toMatch(/every other restaurant|IMPORTANT/);
  });
});

describe("cart", () => {
  it("sets quantities, removes at zero, and never switches restaurant silently", async () => {
    const { user } = await newUser();
    const other = await findDish({ restaurantId: { not: "R001" } });
    await setCartItem(user, { dishId: "D0001", quantity: 1 });
    expect(await setCartItem(user, { dishId: "D0001", quantity: 2 })).toMatchObject({ total: 686, items: [{ quantity: 2 }] });
    await expect(setCartItem(user, { dishId: other.id, quantity: 1 })).rejects.toMatchObject({ code: "CART_RESTAURANT_CONFLICT" });
    expect((await viewCart(user)).total).toBe(686);
    expect(await setCartItem(user, { dishId: other.id, quantity: 1, startNewCart: true })).toMatchObject({ items: [{ dish_id: other.id }] });
    expect(await setCartItem(user, { dishId: other.id, quantity: 0 })).toMatchObject({ items: [], total: 0, restaurant: null });
    for (const quantity of [-1, 1.5, 51]) await expect(setCartItem(user, { dishId: "D0001", quantity })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
  it("survives parallel first requests from a new user", async () => {
    for (let i = 0; i < 5; i++) {
      const { user } = await newUser();
      await Promise.all([viewCart(user), viewCart(user), setCartItem(user, { dishId: "D0001", quantity: 1 }), viewCart(user), previewOrder(user).catch((e) => expect(e.code).toBe("CART_EMPTY"))]);
      expect((await viewCart(user)).total).toBe(343);
    }
  });
  it("refuses closed restaurants at add, preview and place", async () => {
    const { user } = await newUser();
    const shut = await db.dish.findFirstOrThrow({ where: { restaurantId: "R013" } });
    await expect(setCartItem(user, { dishId: shut.id, quantity: 1 })).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
    await setCartItem(user, { dishId: "D0001", quantity: 1 });
    clock.at = new Date("2026-12-23T17:28:00Z"); // 22:58 IST, two minutes before closing
    const p = await previewOrder(user);
    clock.forward(180);
    await expect(previewOrder(user)).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
    await expect(placeOrder(user, p.confirmation_id)).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
  });
  it("refuses another city", async () => {
    const { user } = await newUser({ city: "Delhi" });
    await expect(setCartItem(user, { dishId: "D0001", quantity: 1 })).rejects.toMatchObject({ code: "OUT_OF_DELIVERY_AREA" });
  });
});

describe("orders", () => {
  it("moves through the lifecycle and records each event once", async () => {
    const { user } = await newUser();
    const o = await order(user);
    expect(o).toMatchObject({ status: "PLACED", total: 343, can_cancel: true });
    const seen: string[] = [];
    for (let i = 0; i < 400; i++) {
      const s = (await trackOrder(user, o.order_id)).status;
      if (seen.at(-1) !== s) seen.push(s);
      if (s === "DELIVERED") break;
      clock.forward(5);
    }
    expect(seen).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect(await db.orderEvent.count({ where: { orderId: o.order_id } })).toBe(5);
    await expect(cancelOrder(user, o.order_id)).rejects.toMatchObject({ code: "CANNOT_CANCEL" });
  });
  it("cancels only before the kitchen starts, and only once", async () => {
    const { user } = await newUser();
    const a = await order(user);
    expect((await cancelOrder(user)).status).toBe("CANCELLED");
    await expect(cancelOrder(user, a.order_id)).rejects.toMatchObject({ code: "CANNOT_CANCEL" });
    const b = await order(user);
    clock.forward(60); // past PREPARING at the default simulator speed
    await expect(cancelOrder(user, b.order_id)).rejects.toMatchObject({ code: "CANNOT_CANCEL" });
  });
});
