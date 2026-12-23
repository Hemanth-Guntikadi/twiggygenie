import { describe, expect, it } from "vitest";
import { detectLang, extractConstraints, parseAnswer, parseCommand } from "@/agent/phrases";

describe("yes / no", () => {
  it.each(["yes", "Yes please!", "yeah, go ahead", "confirm", "haan", "haan ji", "Haan, order kar do", "order kar do", "ok yes", "theek hai, kar do", "हाँ", "जी हाँ, ऑर्डर कर दो", "yes, place the order"])("yes: %s", (s) => expect(parseAnswer(s)).toBe("yes"));
  it.each(["no", "nahi", "don't order it", "do not order", "cancel it", "ruko", "नहीं", "order mat karo", "not yet", "no thanks"])("no: %s", (s) => expect(parseAnswer(s)).toBe("no"));
  it.each(["ok", "hmm", "maybe", "yes no", "haan nahi", "I think so", "", "...", "yes maybe", "sure"])("unclear: %j", (s) => expect(parseAnswer(s)).toBe("unclear"));
  it.each(["yes, but make it two", "yes and add a naan", "haan lekin do kar do", "yes?", "yesterday's order", "confirm the address first", "is it spicy", "yes to peanuts", "order kar do lekin do"])("never a yes: %s", (s) => expect(parseAnswer(s)).toBe("other"));
});

describe("constraints", () => {
  it.each([
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", { maxTotal: 300, maxEta: 30, allergens: ["peanut"], diet: "veg", dietIsPersonal: true }],
    ["kuch teekha veg khana hai 300 ke andar", { maxTotal: 300, diet: "veg" }],
    ["a vegetarian dinner without dairy under ₹350", { maxTotal: 350, allergens: ["dairy"], diet: "veg" }],
    ["chinese food, I am allergic to soy", { allergens: ["soy"] }],
    ["allergic to peanuts and milk but love paneer", { allergens: ["dairy", "peanut"] }],
    ["jain food, gluten free", { diet: "jain", allergens: ["gluten"] }],
    ["something within 25 min", { maxEta: 25 }],
    ["dinner in half an hour", { maxEta: 30 }],
    ["under three hundred rupees", { maxTotal: 300 }],
    ["teen sau ke andar", { maxTotal: 300 }],
    ["Rs. 450 max please", { maxTotal: 450 }],
    ["moongphali ke bina", { allergens: ["peanut"] }],
    ["non veg biryani", {}], ["non-vegetarian food", {}], ["swap the paneer for something less spicy", {}], ["egg fried rice please", {}],
    ["order 10 paneer biryanis for the office", {}], ["I am not allergic to peanuts", {}], ["make it two", {}], ["veg biryani", {}],
  ])("%s", (text, want) => {
    const { allergens, ...rest } = extractConstraints(text);
    expect({ allergens, ...JSON.parse(JSON.stringify(rest)) }).toEqual({ allergens: [], ...want });
  });
});

describe("commands", () => {
  it.each([
    ["what's in my cart?", { type: "view_cart" }], ["cart dikhao", { type: "view_cart" }], ["where is my order", { type: "track" }], ["mera order kahan hai", { type: "track" }],
    ["cancel my order", { type: "cancel" }], ["cancel it", { type: "cancel" }], ["make it two", { type: "quantity", quantity: 2 }], ["do kar do", { type: "quantity", quantity: 2 }], ["दो कर दो", { type: "quantity", quantity: 2 }],
    ["make that 3 please", { type: "quantity", quantity: 3 }], ["remove the last one", { type: "remove_last" }], ["remove the naan", { type: "remove", what: "naan" }], ["naan hata do", { type: "remove", what: "naan" }],
    ["order kar do", { type: "checkout" }], ["something nice", { type: "vague" }], ["I want something good to eat", { type: "vague" }], ["my usual please", { type: "usual" }],
  ])("%s", (text, want) => expect(parseCommand(text)).toEqual(want));
  it.each(["something spicy", "order something spicy under 300", "make it two and add rice", "swap the paneer for something less spicy", "a dessert under 150", "cancel the naan and add roti", "chicken biryani for two", "kuch teekha khana hai"])("left to the model: %s", (t) => expect(parseCommand(t)).toBeNull());
});

it("detects the user's language", () => {
  expect(["order a dosa", "do kar do", "kuch teekha veg khana hai 300 ke andar", "कुछ तीखा", "yes", "haan", "what do you have"].map(detectLang)).toEqual(["en", "hinglish", "hinglish", "hi", "en", "hinglish", "en"]);
});
