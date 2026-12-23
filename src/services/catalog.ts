import { now } from "@/lib/clock";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { normalizeCity } from "@/domain/geo";
import { dishAllergens, effectiveVegType } from "@/domain/guardrails";
import { isOpenAt } from "@/domain/hours";
import { safeName, sanitizeUntrusted } from "@/domain/untrusted";
import type { Dish, Restaurant, User } from "@/generated/prisma/client";
import { bill, dishEta, dishProblem, limitsFor, type Stated } from "./rules";

export type SearchArgs = Stated & {
  query?: string; city?: string; cuisine?: string; veg?: boolean; jain?: boolean; maxPrice?: number; minRating?: number;
  minSpice?: number; maxSpice?: number; openNow?: boolean; limit?: number;
};

export const dishView = (user: User, d: Dish, r: Restaurant) => ({
  dish_id: d.id, name: safeName(d.name), price: d.price, veg_type: effectiveVegType(d), jain_friendly: d.jainFriendly, spice_level: d.spiceLevel,
  allergens: dishAllergens(d), rating: d.rating, eta_minutes: dishEta(user, d, r),
});
export type DishView = ReturnType<typeof dishView>;

export function restaurantView(r: Restaurant) {
  const d = sanitizeUntrusted(r.description);
  return {
    restaurant_id: r.id, name: safeName(r.name), city: r.city, cuisine: r.cuisine, rating: r.rating, open_hours: r.openHours, is_open: isOpenAt(r, now()),
    description_untrusted: d.text, ...(d.withheld ? { content_withheld: true } : {}),
  };
}

const STOP = new Set(`a an the of for in on to me my i some any with without and or please get order want food dish dishes something from restaurant meal lunch dinner breakfast
  spicy hot teekha tikha mild light halka cheap sasta quick fast tasty nice good best vegetarian vegan jain special popular less not non no too`.split(/\s+/));
const CUISINE_WORDS: Record<string, string> = { dessert: "Desserts", sweet: "Desserts", meetha: "Desserts", mithai: "Desserts", chinese: "Chinese", biryani: "Biryani", seafood: "Seafood", healthy: "Healthy", chaat: "Street Food", "street food": "Street Food", "south indian": "South Indian", "north indian": "North Indian", punjabi: "North Indian" };
const singular = (w: string) => (w.length > 3 ? w.replace(/(?<=[^s])s$/, "") : w);
const tokens = (s: string) => s.toLowerCase().replace(/\bnon[- ]?veg(etarian)?\b/g, " ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).map(singular).filter((w) => w && !STOP.has(w));

/** 1 when every word matches the dish, its cuisine or its restaurant; otherwise the share that does. */
function textScore(words: string[], d: Dish, r: Restaurant | null): number {
  if (!words.length) return 1;
  const hay = tokens(r ? `${d.name} ${r.cuisine} ${r.name}` : d.name);
  return words.filter((w) => hay.some((h) => h === w || (w.length > 3 && h.startsWith(w)))).length / words.length;
}

/** Clients often put taste or diet words in the query, where they match no dish name. Treat them as the filters they are. */
function wordsToFilters(a: SearchArgs): SearchArgs {
  const q = ` ${(a.query ?? "").toLowerCase()} `;
  return {
    ...a,
    minSpice: a.minSpice ?? (a.maxSpice == null && / (spicy|teekha|tikha) /.test(q) && !/ (less|not|non|no) (too )?spicy /.test(q) ? 3 : undefined),
    maxSpice: a.maxSpice ?? (a.minSpice == null && / (mild|(less|not|non|no) (too )?spicy) /.test(q) ? 1 : undefined),
    veg: a.veg ?? (/(?<!non[- ]) (pure veg|vegetarian) /.test(q) && !/non[- ]vegetarian/.test(q) ? true : undefined),
    jain: a.jain ?? (/ jain /.test(q) ? true : undefined),
  };
}

export async function searchRestaurants(user: User, args: SearchArgs) {
  const a = wordsToFilters(args);
  const city = a.city ? normalizeCity(a.city) : user.city;
  if (!city) throw new AppError("INVALID_INPUT", `Unknown city "${a.city}".`, "Leave city out to use the user's own city.");
  if (city !== user.city) throw new AppError("OUT_OF_DELIVERY_AREA", `This user's address is in ${user.city}, so ${city} restaurants cannot deliver.`, `Search again without city to see ${user.city}.`);

  const cuisine = a.cuisine ? CUISINE_WORDS[singular(a.cuisine.trim().toLowerCase())] ?? a.cuisine.trim() : undefined;
  const limits = limitsFor(user, { ...a, diet: a.jain ? "jain" : a.veg ? "veg" : a.diet });
  if (a.jain && a.diet) limits.diets.push(a.diet);
  const words = tokens(a.query ?? "");
  const rows = await db.dish.findMany({ where: { restaurant: { city } }, include: { restaurant: true } });

  type Row = (typeof rows)[number];
  // Safety rules are never relaxed. The user's preferences below are, one at a time, to find the closest option.
  let blocked = 0;
  const safe = rows.filter((d) => {
    const p = dishProblem(user, limits, d, d.restaurant);
    if (!p) return true;
    if (p.code === "RESTAURANT_CLOSED") return a.openNow === false;
    if (textScore(words, d, d.restaurant) === 1 && (!cuisine || d.restaurant.cuisine === cuisine)) blocked++;
    return false;
  });
  const maxPrice = Math.min(a.maxPrice ?? Infinity, limits.budget ?? Infinity);
  const wants: Record<string, (d: Row) => boolean> = {
    ...(words.length ? { text: (d) => textScore(words, d, d.restaurant) === 1 } : {}),
    ...(cuisine ? { cuisine: (d) => d.restaurant.cuisine.toLowerCase() === cuisine.toLowerCase() } : {}),
    ...(maxPrice < Infinity ? { price: (d) => d.price <= (a.maxPrice ?? Infinity) && bill(d.price).total <= (limits.budget ?? Infinity) } : {}),
    ...(a.maxEta != null ? { eta: (d) => dishEta(user, d, d.restaurant) <= a.maxEta! } : {}),
    ...(a.minSpice != null || a.maxSpice != null ? { spice: (d) => d.spiceLevel >= (a.minSpice ?? 0) && d.spiceLevel <= (a.maxSpice ?? 5) } : {}),
    ...(a.minRating != null ? { rating: (d) => d.restaurant.rating >= a.minRating! } : {}),
  };
  const passing = (skip?: string) => safe.filter((d) => Object.entries(wants).every(([k, f]) => k === skip || f(d)));
  const score = (d: Row) => textScore(words, d, d.restaurant) * 100 + textScore(words, d, null) * 50 /* a dosa beats a brownie from "Dosa House" */ + d.rating + d.restaurant.rating / 2 - dishEta(user, d, d.restaurant) / 60 + (a.minSpice ? d.spiceLevel / 5 : 0);
  const rank = (list: Row[]) => {
    const seen = new Set<string>(); // the data repeats dish names inside a restaurant; show the best of each
    return [...list].sort((x, y) => score(y) - score(x) || x.id.localeCompare(y.id)).filter((d) => {
      const k = d.restaurantId + d.name.replace(/ \([^)]*\)$/, "");
      return !seen.has(k) && !!seen.add(k);
    });
  };

  const limit = a.limit ?? 8;
  const matches = rank(passing());
  let closest: (DishView & { restaurant_id: string; restaurant_name: string; misses: string })[] = [];
  if (!matches.length) {
    for (const miss of Object.keys(wants).sort((x, y) => ORDER.indexOf(x) - ORDER.indexOf(y))) {
      let near = rank(passing(miss));
      if (miss === "text") {
        // Prefer dishes sharing some of the words, e.g. "prawn curry" -> another curry; else anything that fits the rest.
        const best = Math.max(0, ...near.map((d) => textScore(words, d, d.restaurant)));
        near = near.filter((d) => textScore(words, d, d.restaurant) === best);
      }
      if (miss === "price") near.sort((x, y) => x.price - y.price);
      if (miss === "eta") near.sort((x, y) => dishEta(user, x, x.restaurant) - dishEta(user, y, y.restaurant));
      closest.push(...near.slice(0, 2).map((d) => ({ ...dishView(user, d, d.restaurant), restaurant_id: d.restaurantId, restaurant_name: safeName(d.restaurant.name), misses: miss })));
    }
    if (!closest.length) {
      // Dropping any one wish was not enough. Another dish within the same price, time and spice limits
      // is more useful than the right word at four times the price, so give up the wording first.
      const sameLimits = safe.filter((d) => Object.entries(wants).every(([k, f]) => k === "text" || k === "cuisine" || f(d)));
      const fallback = rank(sameLimits.length ? sameLimits : safe);
      if (!sameLimits.length && maxPrice < Infinity) fallback.sort((x, y) => x.price - y.price); // nothing is within budget: nearest to it first
      closest = fallback.slice(0, 2).map((d) => ({ ...dishView(user, d, d.restaurant), restaurant_id: d.restaurantId, restaurant_name: safeName(d.restaurant.name), misses: "several" }));
    }
    closest = closest.slice(0, 5);
  }

  const groups = new Map<string, { r: Restaurant; dishes: DishView[] }>();
  for (const d of matches) {
    const g = groups.get(d.restaurantId) ?? { r: d.restaurant, dishes: [] };
    if (g.dishes.length < 3) g.dishes.push(dishView(user, d, d.restaurant));
    groups.set(d.restaurantId, g);
  }
  return {
    city,
    total_matching_dishes: matches.length,
    restaurants: [...groups.values()].slice(0, limit).map((g) => ({ ...restaurantView(g.r), dishes: g.dishes })),
    closest,
    hidden_by_diet_or_allergens: blocked,
    applied: { diet: limits.diets, avoiding: limits.allergens, max_total: limits.budget, max_eta_minutes: a.maxEta ?? null },
  };
}
const ORDER = ["price", "eta", "spice", "rating", "text", "cuisine"];

export async function getMenu(user: User, restaurantId: string, stated: Stated = {}) {
  const r = await db.restaurant.findUnique({ where: { id: restaurantId.trim().toUpperCase() }, include: { dishes: { orderBy: { id: "asc" } } } });
  if (!r) throw new AppError("NOT_FOUND", `There is no restaurant ${restaurantId}.`, "Use a restaurant_id from search_restaurants.");
  const limits = limitsFor(user, stated);
  return {
    restaurant: restaurantView(r),
    dishes: r.dishes.map((d) => {
      const p = dishProblem(user, limits, d, r);
      return { ...dishView(user, d, r), orderable: !p, ...(p ? { blocked_reason: p.code } : {}) };
    }),
  };
}
