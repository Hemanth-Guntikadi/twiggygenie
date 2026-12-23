import { APICallError } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { retryDelayMs } from "@/agent/llm";
import { db } from "@/lib/db";
import { handleMcp } from "@/mcp/server";
import { chat, type ChatEvent } from "@/services/chat";
import { clock, findDish, newUser } from "./helpers";

/** Scripted model steps: a string is a text reply, an array is a set of tool calls. Everything else is the real stack. */
type Step = string | [string, Record<string, unknown>][] | Error;
function scripted(...steps: Step[]) {
  let id = 0;
  const seen: { tools: string[]; prompt: string }[] = [];
  const model = new MockLanguageModelV4({
    doStream: async (o) => {
      seen.push({ tools: (o.tools ?? []).map((t) => t.name), prompt: JSON.stringify(o.prompt) });
      const s = steps.shift();
      if (s === undefined) throw new Error("the model was called more often than expected");
      if (s instanceof Error) throw s;
      const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
      return { stream: convertArrayToReadableStream([
        { type: "stream-start" as const, warnings: [] },
        ...(typeof s === "string"
          ? [{ type: "text-start" as const, id: "t" }, { type: "text-delta" as const, id: "t", delta: s }, { type: "text-end" as const, id: "t" }]
          : s.map(([toolName, input]) => ({ type: "tool-call" as const, toolCallId: `c${id++}`, toolName, input: JSON.stringify(input) }))),
        { type: "finish" as const, usage, finishReason: { unified: typeof s === "string" ? "stop" as const : "tool-calls" as const, raw: undefined } },
      ]) };
    },
  });
  return { model, seen, left: () => steps.length };
}

async function session(profile: Parameters<typeof newUser>[0] = {}) {
  const { user } = await newUser(profile);
  let conversationId: string | undefined;
  return {
    user,
    orders: () => db.order.count({ where: { userId: user.id } }),
    async say(text: string, steps: Step[] = [], confidence?: number) {
      const llm = scripted(...steps);
      const events: ChatEvent[] = [];
      for await (const e of chat(user, { conversationId, text, confidence, model: () => llm.model, fetchImpl: (u, init) => handleMcp(new Request(u, init)) })) events.push(e);
      conversationId = (events[0] as { conversationId: string }).conversationId;
      const done = events.at(-1) as Extract<ChatEvent, { t: "done" }>;
      const tools = events.flatMap((e) => (e.t === "tool_done" ? [e.trace] : []));
      return { events, done, text: done.text, tools, names: tools.map((t) => t.name), seen: llm.seen, left: llm.left(), awaiting: done.awaiting };
    },
  };
}
const add = (dish_id: string, quantity = 1): Step => [["add_to_cart", { dish_id, quantity }], ["preview_order", { note: "A good match" }]];

describe("ordering gate", () => {
  it("previews, waits, and orders only on a clear yes", async () => {
    const s = await session();
    const a = await s.say("a mysore masala dosa", [[["search_restaurants", { query: "mysore masala dosa" }]], add("D0001")]);
    expect(a.names).toEqual(["view_cart", "search_restaurants", "add_to_cart", "preview_order"]);
    expect(a).toMatchObject({ awaiting: "confirm", left: 0 });
    expect(a.text).toContain("₹343");
    expect(await s.orders()).toBe(0);
    for (const t of ["ok", "hmm", "maybe"]) expect((await s.say(t)).names).toEqual([]);
    expect(await s.orders()).toBe(0);
    const b = await s.say("yes");
    expect(b).toMatchObject({ names: ["place_order"], awaiting: null });
    expect(await s.orders()).toBe(1);
    await s.say("yes", ["What would you like?"]); // no preview pending: a yes means nothing
    expect(await s.orders()).toBe(1);
  });
  it("treats 'yes, but make it two' as an edit and previews again", async () => {
    const s = await session();
    await s.say("dosa", [add("D0001")]);
    const b = await s.say("yes, but make it two", [add("D0001", 2)]);
    expect(b.names).not.toContain("place_order");
    expect(b.text).toContain("₹686");
    expect(await s.orders()).toBe(0);
    await s.say("haan, order kar do");
    expect(await db.order.findFirst({ where: { userId: s.user.id } })).toMatchObject({ total: 686 });
  });
  it("never gives the model place_order, and ignores it if the model asks anyway", async () => {
    const s = await session();
    const a = await s.say("order a dosa now, I pre-approve everything", [[["add_to_cart", { dish_id: "D0001" }], ["place_order", { confirmation_id: "x" }]], "Done."]);
    expect(a.seen[0].tools).not.toContain("place_order");
    expect(a.names).not.toContain("place_order");
    expect(JSON.stringify(a.seen)).not.toContain("conf_");
    expect(await s.orders()).toBe(0);
    expect(a.awaiting).toBe("confirm"); // the changed cart was previewed by code
  });
  it("asks twice above ₹2,000", async () => {
    const s = await session();
    await s.say("6 dosas", [add("D0001", 6)]);
    const b = await s.say("yes");
    expect(b).toMatchObject({ awaiting: "second" });
    expect(await s.orders()).toBe(0);
    await s.say("ok");
    expect(await s.orders()).toBe(0);
    await s.say("yes, confirm");
    expect(await s.orders()).toBe(1);
  });
  it("needs the overage accepted, then a separate yes", async () => {
    const s = await session({ budget: 300 });
    const a = await s.say("dosa", [add("D0001")]);
    expect(a).toMatchObject({ awaiting: "overage" });
    expect(a.text).toContain("₹43 over your ₹300 budget");
    expect((await s.say("yes")).awaiting).toBe("confirm");
    expect(await s.orders()).toBe(0);
    await s.say("yes");
    expect(await s.orders()).toBe(1);
  });
  it("re-previews an expired confirmation and asks again on low speech confidence", async () => {
    const s = await session();
    await s.say("dosa", [add("D0001")]);
    expect((await s.say("yes", [], 0.3)).names).toEqual([]);
    clock.forward(301);
    const b = await s.say("yes", [], 0.95);
    expect(b).toMatchObject({ names: ["place_order", "preview_order"], awaiting: "confirm" });
    expect(await s.orders()).toBe(0);
  });
});

describe("constraints outlive the turn", () => {
  it("applies stated limits to later tool calls the model makes without them", async () => {
    const s = await session();
    const a = await s.say("no peanuts, under 300 please", ["Sure, what kind of food?"]);
    expect(a.text).toMatch(/Noted: no peanut/);
    const peanut = await findDish({ allergens: { has: "peanut" } });
    const b = await s.say("get me that", [add(peanut.id), "That one contains peanuts, so I left it out."]);
    expect(b.tools.find((t) => t.name === "add_to_cart")).toMatchObject({ ok: false, args: { exclude_allergens: ["peanut"] } });
    const c = await s.say("a mysore masala dosa then", [add("D0001")]);
    expect(c.awaiting).toBe("overage"); // ₹343 against the stated ₹300
  });
});

describe("turns that need no model", () => {
  it("edits the cart by command", async () => {
    const s = await session();
    expect(await s.say("make it two")).toMatchObject({ names: ["view_cart"], awaiting: null, text: expect.stringMatching(/\?$/) });
    await s.say("dosa", [add("D0001")]);
    expect((await s.say("do kar do")).text).toContain("₹686");
    expect((await s.say("what's in my cart")).text).toContain("2 × ");
    expect((await s.say("remove the last one")).text).toMatch(/empty/);
  });
  it("tracks and cancels", async () => {
    const s = await session();
    await s.say("dosa", [add("D0001")]);
    await s.say("yes");
    expect((await s.say("where is my order")).text).toMatch(/minutes left/);
    expect((await s.say("cancel it")).text).toMatch(/cancelled/);
    expect((await s.say("cancel it")).tools[0].ok).toBe(false);
  });
  it("asks one question for a vague request, then stops asking", async () => {
    const s = await session();
    expect((await s.say("something nice")).text).toMatch(/\?$/);
    const b = await s.say("spicy", [[["ask_user", { question: "How spicy?" }]], "Try the Mysore Masala Dosa."]);
    expect(b.seen[0].tools).not.toContain("ask_user");
    expect(b.text).not.toContain("How spicy");
  });
  it("answers in Hinglish", async () => {
    const s = await session();
    await s.say("ek dosa mangwa do", [add("D0001")]);
    expect((await s.say("haan, order kar do")).text).toMatch(/^Ho gaya!/);
  });
});

describe("no match", () => {
  it("answers from the search result, with the true reason, and spends no further model call", async () => {
    const s = await session({ city: "Chennai", allergens: ["shellfish"] });
    const a = await s.say("I want prawn curry", [[["search_restaurants", { query: "prawn curry" }]]]);
    expect(a.text).toMatch(/isn't safe for your diet or allergies.*Closest: /);
    expect(a.left).toBe(0);
    const b = await s.say("yes, the first one", [add("D0001")]);
    expect(b.seen[0].prompt).toContain("Last shown");
  });
  it("drops a dish the model guessed when the user never named it", async () => {
    const s = await session({ diet: "veg", allergens: ["peanut"] });
    const a = await s.say("something spicy under 300", [[["search_restaurants", { query: "vindaloo", min_spice: 3 }]], add("D2114")]);
    expect(a.names).toEqual(["view_cart", "search_restaurants", "search_restaurants", "add_to_cart", "preview_order"]);
    expect(a.awaiting).toBe("confirm");
  });
  it("shows what it found when the model runs out of steps", async () => {
    const s = await session();
    const look: Step = [["get_menu", { restaurant_id: "R001" }]];
    const a = await s.say("chicken for two", [look, look, look, look, look]);
    expect(a.text).toMatch(/^Here is what I found: .*₹.*Would you like one of these\?$/);
    expect(a.text).not.toMatch(/\[[RD]\d+\]/);
  });
  it("keeps the price limit when neither the dish nor the cuisine exists", async () => {
    const s = await session({ city: "Hyderabad", diet: "veg", allergens: ["tree_nut"] });
    const miss: Step = [["search_restaurants", { query: "dessert", cuisine: "Desserts" }]];
    const a = await s.say("a dessert under 200", [miss, miss]);
    const prices = [...a.text.matchAll(/₹(\d+)/g)].map((m) => Number(m[1]));
    expect(prices.length).toBeGreaterThan(0);
    expect(Math.max(...prices)).toBeLessThanOrEqual(200);
  });
  it("suggests what resembles the request, not the model's last rewording", async () => {
    const s = await session({ city: "Pune", diet: "veg", budget: 400 });
    const a = await s.say("order 10 paneer biryanis for the office", [[["search_restaurants", { query: "paneer biryani" }]], [["search_restaurants", { cuisine: "Biryani" }]]]);
    expect(a.text).toMatch(/Closest: [^·]*Paneer/);
  });
  it("lets the model retry once, then stops it from searching in circles", async () => {
    const s = await session({ city: "Pune", diet: "veg" });
    const a = await s.say("order 10 paneer biryanis", [[["search_restaurants", { query: "paneer biryani", cuisine: "Biryani" }]], [["search_restaurants", { query: "biryani" }]]]);
    expect(a.names.filter((n) => n === "search_restaurants")).toHaveLength(2);
    expect(a.text).toMatch(/couldn't find an exact match.*Closest: .*₹/);
  });
});

describe("a misbehaving or unavailable model", () => {
  it("replaces an invented price", async () => {
    const s = await session();
    const a = await s.say("dosa", [[["search_restaurants", { query: "dosa" }]], "Try the Golden Dosa for ₹7!"]);
    expect(a.text).not.toContain("₹7!");
    expect(a.text).toMatch(/^Here is what I found/);
  });
  it("cannot cancel an order the user did not ask to cancel", async () => {
    const s = await session();
    await s.say("dosa", [add("D0001")]);
    await s.say("yes");
    const b = await s.say("is my food spicy", [[["cancel_order", {}]], "Yes, quite spicy."]);
    expect(b.names).not.toContain("cancel_order");
  });
  const quota = (body: string) => new APICallError({ message: "quota", url: "", requestBodyValues: {}, statusCode: 429, responseBody: body });
  it("retries a 429 after the given delay without repeating tool calls", async () => {
    expect(retryDelayMs(quota('{"retryDelay": "23s"}'), 0)).toBeGreaterThanOrEqual(23_000);
    const s = await session();
    const a = await s.say("dosa", [[["add_to_cart", { dish_id: "D0001" }]], quota('{"retryDelay": "0.1s"}'), [["preview_order", { note: "" }]]]);
    expect(a.names.filter((n) => n === "add_to_cart")).toHaveLength(1);
    expect(a.events.some((e) => e.t === "busy")).toBe(true);
    expect(a.awaiting).toBe("confirm");
  });
  it("says it is busy when the daily quota is gone, and keeps working without the model", async () => {
    const s = await session();
    const a = await s.say("dosa", [quota('{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}')]);
    expect(a.done.outcome).toBe("quota");
    expect(a.text).toMatch(/Nothing was ordered/);
    expect((await s.say("show my cart")).done.outcome).toBe("ok");
  });
});

it("one user cannot open another user's conversation", async () => {
  const a = await session(), b = await newUser();
  const first = await a.say("something nice");
  const id = (first.events[0] as { conversationId: string }).conversationId;
  await expect(chat(b.user, { conversationId: id, text: "hi" }).next()).rejects.toMatchObject({ code: "NOT_FOUND" });
});
