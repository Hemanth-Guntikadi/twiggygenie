import { config } from "@/lib/config";
import { now } from "@/lib/clock";
import { AppError } from "@/lib/errors";
import { etaMinutes } from "@/domain/geo";
import { allergenConflicts, type Diet, dietsAllow, normalizeAllergens } from "@/domain/guardrails";
import { isOpenAt } from "@/domain/hours";
import { safeName } from "@/domain/untrusted";
import type { Dish, Restaurant, User } from "@/generated/prisma/client";

/** Constraints stated for one request. They are merged with the profile and can only tighten it. */
export type Stated = { maxTotal?: number; maxEta?: number; allergens?: string[]; diet?: Diet };
export type Limits = { diets: Diet[]; allergens: string[]; budget: number | null; maxEta: number | null };

export function limitsFor(user: User, stated: Stated = {}): Limits {
  const budgets = [user.budget, stated.maxTotal].filter((x): x is number => x != null);
  return {
    diets: [...new Set([user.diet, ...(stated.diet ? [stated.diet] : [])])],
    allergens: normalizeAllergens([...user.allergens, ...(stated.allergens ?? [])]),
    budget: budgets.length ? Math.min(...budgets) : null,
    maxEta: stated.maxEta ?? null,
  };
}

/** The single gate for "may this user have this dish". Search, add, preview, place and group carts all use it. */
export function dishProblem(user: User, limits: Limits, dish: Dish, r: Restaurant): AppError | null {
  const name = safeName(dish.name);
  const hit = allergenConflicts(dish, limits.allergens);
  if (hit.length)
    return new AppError("ALLERGEN_BLOCKED", `${name} contains or may contain ${hit.join(", ").replace(/_/g, " ")}, which this user must avoid.`,
      "Offer a dish without that allergen. Restrictions can only be loosened by the user on their profile page.", { dish_id: dish.id, allergens: hit });
  if (!dietsAllow(limits.diets, dish))
    return new AppError("DIET_BLOCKED", `${name} does not fit this user's ${limits.diets.join(" + ")} diet.`,
      "Offer a dish that fits the diet. It can only be changed by the user on their profile page.", { dish_id: dish.id, diet: limits.diets });
  return restaurantProblem(user, r);
}

export function restaurantProblem(user: User, r: Restaurant): AppError | null {
  if (r.city !== user.city)
    return new AppError("OUT_OF_DELIVERY_AREA", `${safeName(r.name)} is in ${r.city} and cannot deliver to ${user.city}.`, `Search for restaurants in ${user.city}.`, { restaurant_id: r.id });
  if (!isOpenAt(r, now()))
    return new AppError("RESTAURANT_CLOSED", `${safeName(r.name)} is closed right now (hours ${r.openHours}).`, "Offer an open restaurant.", { restaurant_id: r.id, open_hours: r.openHours });
  return null;
}

export const dishEta = (user: User, dish: { prepMinutes: number }, r: Restaurant) => etaMinutes(dish.prepMinutes, r, user);

export function bill(subtotal: number) {
  const delivery_fee = subtotal ? config.deliveryFee : 0;
  const tax = Math.round((subtotal * config.taxPercent) / 100);
  return { subtotal, delivery_fee, tax, total: subtotal + delivery_fee + tax };
}
