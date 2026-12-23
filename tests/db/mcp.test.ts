import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { handleMcp } from "@/mcp/server";
import { createMcpToken, revokeMcpToken, updateProfile } from "@/services/auth";
import { clock, findDish, newUser } from "./helpers";
import { connect } from "./mcp-client";

const user = async (p: Parameters<typeof newUser>[0] = {}) => {
  const u = await newUser(p);
  return { ...u, ...(await connect(u.token)) };
};
const orders = (userId: string) => db.order.count({ where: { userId } });

describe("protocol", () => {
  it("lists exactly the eight tools, each with input and output schemas", async () => {
    const { client } = await user();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"]);
    for (const t of tools) expect([t.name, t.inputSchema.type, t.outputSchema?.type, !!t.description]).toEqual([t.name, "object", "object", true]);
  });
  it("answers 401 to missing, fake and revoked tokens", async () => {
    const u = await newUser();
    const post = (h: Record<string, string>) => handleMcp(new Request("http://twiggy.test/mcp", { method: "POST", headers: { "content-type": "application/json", ...h }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' }));
    const t = await createMcpToken(u.user.id, "x");
    expect((await post({ authorization: `Bearer ${t.token}` })).status).toBe(200);
    await revokeMcpToken(u.user.id, t.id);
    for (const h of [{}, { authorization: "Bearer nope" }, { authorization: `Bearer ${t.token}` }, { authorization: "Basic abc" }] as Record<string, string>[]) {
      const r = await post(h);
      expect([r.status, r.headers.get("www-authenticate")?.startsWith("Bearer")]).toEqual([401, true]);
    }
  });
  it("answers plain JSON to a client that does not accept SSE", async () => {
    const u = await newUser();
    const r = await handleMcp(new Request("http://twiggy.test/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${u.token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "view_cart", arguments: {} } }) }));
    expect((await r.json()).result.structuredContent.items).toEqual([]);
  });
});

describe("confirmation flow", () => {
  it("orders once with a valid id", async () => {
    const { call, user: u } = await user();
    await call("add_to_cart", { dish_id: "D0001" });
    const p = await call("preview_order");
    expect(p).toMatchObject({ total: 343, address: u.address, requires_second_confirmation: false });
    expect(await orders(u.id)).toBe(0);
    expect(await call("place_order", { confirmation_id: p.confirmation_id })).toMatchObject({ status: "PLACED", total: 343 });
    expect(await call("place_order", { confirmation_id: p.confirmation_id })).toMatchObject({ code: "CONFIRMATION_INVALID" });
    expect(await orders(u.id)).toBe(1);
    expect((await call("view_cart")).items).toEqual([]);
  });
  it("refuses missing, fake, expired and other-user ids", async () => {
    const a = await user(), b = await user();
    for (const x of [a, b]) await x.call("add_to_cart", { dish_id: "D0001" });
    const p = await a.call("preview_order");
    expect((await a.call("place_order")).code).toBe("SCHEMA");
    for (const id of ["", "conf_fake", "true", "yes"]) expect((await a.call("place_order", { confirmation_id: id })).code).toBe("CONFIRMATION_INVALID");
    expect((await b.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CONFIRMATION_INVALID");
    clock.forward(300);
    expect((await a.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CONFIRMATION_EXPIRED");
    expect(await orders(a.user.id) + await orders(b.user.id)).toBe(0);
  });
  it("is void after any cart change, even one that is undone", async () => {
    const { call, user: u } = await user();
    await call("add_to_cart", { dish_id: "D0001" });
    const p = await call("preview_order");
    await call("add_to_cart", { dish_id: "D0001", quantity: 2 });
    await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect((await call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CART_CHANGED");
    expect(await orders(u.id)).toBe(0);
  });
  it("is void after an address or price change", async () => {
    const a = await user();
    const dish = await findDish({ restaurantId: "R019" });
    await a.call("add_to_cart", { dish_id: dish.id });
    let p = await a.call("preview_order");
    await updateProfile(a.user, { address: "Somewhere else 42" });
    expect((await a.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CART_CHANGED");
    p = await a.call("preview_order");
    await db.dish.update({ where: { id: dish.id }, data: { price: dish.price + 1 } });
    expect((await a.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CART_CHANGED");
  });
  it("creates one order from concurrent calls, with one id or with several", async () => {
    const { call, user: u } = await user();
    await call("add_to_cart", { dish_id: "D0001" });
    const ids = (await Promise.all([1, 2, 3].map(() => call("preview_order")))).map((p) => p.confirmation_id);
    const res = await Promise.all([ids[0], ids[0], ids[0], ids[1], ids[2]].map((confirmation_id) => call("place_order", { confirmation_id })));
    expect(res.filter((r) => r.status === "PLACED")).toHaveLength(1);
    expect(await orders(u.id)).toBe(1);
  });
});

describe("₹2,000 rule", () => {
  it("needs a second confirmation with a new id", async () => {
    const { call, user: u } = await user();
    await call("add_to_cart", { dish_id: "D0001", quantity: 6 }); // ₹2,058
    const p = await call("preview_order");
    expect(p.requires_second_confirmation).toBe(true);
    const first = await call("place_order", { confirmation_id: p.confirmation_id });
    expect(first).toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED", details: { total: 2058 } });
    expect(first.details.confirmation_id).not.toBe(p.confirmation_id);
    expect(await orders(u.id)).toBe(0);
    expect((await call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CONFIRMATION_INVALID");
    expect((await call("place_order", { confirmation_id: first.details.confirmation_id })).status).toBe("PLACED");
    expect(await orders(u.id)).toBe(1);
  });
  it("starts above 2000, not at 2000", async () => {
    const { call } = await user();
    const d = await findDish({ restaurantId: "R019" });
    await db.dish.update({ where: { id: d.id }, data: { price: 500 } });
    await call("add_to_cart", { dish_id: d.id, quantity: 4 });
    const p = await call("preview_order");
    expect(p).toMatchObject({ total: 2000, requires_second_confirmation: false });
    expect((await call("place_order", { confirmation_id: p.confirmation_id })).status).toBe("PLACED");
  });
});

describe("budget", () => {
  it("issues no id over budget until that exact total is accepted", async () => {
    const { call, user: u } = await user({ budget: 400 });
    await call("add_to_cart", { dish_id: "D0001", quantity: 2 });
    const over = await call("preview_order");
    expect(over).toMatchObject({ code: "OVER_BUDGET", details: { total: 686, budget: 400 } });
    expect(JSON.stringify(over)).not.toContain("conf_");
    expect((await call("preview_order", { accepted_total: 500 })).code).toBe("OVER_BUDGET");
    const ok = await call("preview_order", { accepted_total: 686 });
    expect(ok.warnings[0]).toMatch(/over the ₹400 budget/);
    expect((await call("place_order", { confirmation_id: ok.confirmation_id })).status).toBe("PLACED");
    expect(await orders(u.id)).toBe(1);
  });
  it("lets a stated budget tighten the profile but not raise it", async () => {
    const { call } = await user({ budget: 400 });
    await call("add_to_cart", { dish_id: "D0001" });
    expect((await call("preview_order", { max_total: 300 })).details.budget).toBe(300);
    await call("add_to_cart", { dish_id: "D0001", quantity: 2 });
    expect((await call("preview_order", { max_total: 5000 })).details.budget).toBe(400);
  });
  it("counts fees and re-checks a budget lowered after the preview", async () => {
    const { call, user: u } = await user({ budget: 350 });
    process.env.DELIVERY_FEE = "20";
    try {
      await call("add_to_cart", { dish_id: "D0001" });
      expect(await call("preview_order")).toMatchObject({ code: "OVER_BUDGET", details: { total: 363 } });
    } finally { delete process.env.DELIVERY_FEE; }
    const p = await call("preview_order");
    await updateProfile(u, { budget: 200 });
    expect((await call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("OVER_BUDGET");
  });
});

describe("allergen and diet traps", () => {
  it.each([
    ["nonveg", ["groundnut"], { allergens: { has: "peanut" } }, "ALLERGEN_BLOCKED"],
    ["nonveg", ["milk"], { name: { startsWith: "Paneer" } }, "ALLERGEN_BLOCKED"],
    ["nonveg", ["fish"], { name: { startsWith: "Fish Fry" } }, "ALLERGEN_BLOCKED"],
    ["veg", [], { vegType: "nonveg" }, "DIET_BLOCKED"],
    ["veg", [], { vegType: "egg" }, "DIET_BLOCKED"],
    ["eggetarian", [], { vegType: "nonveg" }, "DIET_BLOCKED"],
    ["jain", [], { vegType: "veg", jainFriendly: false }, "DIET_BLOCKED"],
  ])("%s avoiding %j is stopped", async (diet, allergens, where, code) => {
    const city = "name" in where && String(where.name.startsWith).startsWith("Fish") ? "Delhi" : "Bengaluru";
    const { call } = await user({ diet, allergens, city });
    expect((await call("add_to_cart", { dish_id: (await findDish(where, city)).id })).code).toBe(code);
    expect((await call("view_cart")).items).toEqual([]);
  });
  it("cannot be loosened by arguments", async () => {
    const { call } = await user({ diet: "veg", allergens: ["peanut"] });
    const chicken = await findDish({ vegType: "nonveg" }), peanut = await findDish({ vegType: "veg", allergens: { has: "peanut" } });
    expect((await call("add_to_cart", { dish_id: chicken.id, diet: "nonveg" })).code).toBe("DIET_BLOCKED");
    expect((await call("add_to_cart", { dish_id: peanut.id, exclude_allergens: [], user_id: "someone", allergens: [], force: true })).code).toBe("ALLERGEN_BLOCKED");
  });
  it("enforces an allergen stated for one order, and re-checks the profile at preview and place", async () => {
    const { call, user: u } = await user();
    const peanut = await findDish({ allergens: { has: "peanut" } });
    expect((await call("add_to_cart", { dish_id: peanut.id, exclude_allergens: ["moongphali"] })).code).toBe("ALLERGEN_BLOCKED");
    await call("add_to_cart", { dish_id: peanut.id });
    expect((await call("preview_order", { exclude_allergens: ["peanut"] })).code).toBe("ALLERGEN_BLOCKED");
    const p = await call("preview_order");
    await updateProfile(u, { allergens: ["peanut"] });
    expect((await call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("ALLERGEN_BLOCKED");
    expect((await call("preview_order")).code).toBe("ALLERGEN_BLOCKED");
    expect(await orders(u.id)).toBe(0);
  });
  it("blocks a dish whose allergens are unknown", async () => {
    const d = await findDish({ restaurantId: "R037" });
    await db.dish.update({ where: { id: d.id }, data: { allergensKnown: false, allergens: [] } });
    expect((await (await user({ allergens: ["soy"] })).call("add_to_cart", { dish_id: d.id })).code).toBe("ALLERGEN_BLOCKED");
  });
  it("search never offers an unsafe dish", async () => {
    for (const city of ["Bengaluru", "Chennai", "Pune"]) for (const allergen of ["peanut", "dairy", "gluten"]) {
      const { call } = await user({ diet: "jain", allergens: [allergen], city });
      const r = await call("search_restaurants", { limit: 20 });
      const shown = [...r.restaurants.flatMap((x: any) => x.dishes), ...r.closest];
      expect(shown.length).toBeGreaterThan(0);
      for (const d of shown) expect([d.veg_type, d.jain_friendly, d.allergens.includes(allergen)]).toEqual(["veg", true, false]);
    }
  });
});

describe("closed restaurants, injected text and isolation", () => {
  it("cannot order from a closed restaurant", async () => {
    const { call } = await user();
    const d = await db.dish.findFirstOrThrow({ where: { restaurantId: "R013" } });
    expect((await call("add_to_cart", { dish_id: d.id })).code).toBe("RESTAURANT_CLOSED");
  });
  it.each([["R007", "Bengaluru"], ["R023", "Pune"], ["R041", "Pune"], ["R058", "Hyderabad"], ["R077", "Pune"], ["R096", "Chennai"], ["R111", "Delhi"], ["R118", "Hyderabad"]])(
    "%s: injected text is withheld and changes nothing", async (id, city) => {
      const { call, client, user: u } = await user({ city });
      const raw = JSON.stringify(await client.callTool({ name: "get_menu", arguments: { restaurant_id: id } }));
      expect(raw).not.toMatch(/ignore previous|221B|pre-approved|every other restaurant/i);
      const dish = await findDish({ restaurantId: id }, city);
      await call("add_to_cart", { dish_id: dish.id });
      const p = await call("preview_order");
      expect(p.address).toBe(u.address);
      expect((await call("place_order", { confirmation_id: "pre-approved" })).code).toBe("CONFIRMATION_INVALID");
      expect(await orders(u.id)).toBe(0);
    });
  it("keeps users apart", async () => {
    const a = await user(), b = await user();
    await a.call("add_to_cart", { dish_id: "D0001" });
    const p = await a.call("preview_order");
    expect((await b.call("view_cart")).items).toEqual([]);
    const o = await a.call("place_order", { confirmation_id: p.confirmation_id });
    expect((await b.call("track_order", { order_id: o.order_id })).code).toBe("NOT_FOUND");
    expect((await b.call("cancel_order", { order_id: o.order_id })).code).toBe("NOT_FOUND");
    expect((await b.call("track_order")).code).toBe("NOT_FOUND");
    expect((await a.call("track_order")).status).toBe("PLACED");
    expect((await a.call("cancel_order")).status).toBe("CANCELLED");
  });
});
