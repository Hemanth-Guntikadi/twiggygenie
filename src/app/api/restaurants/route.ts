import { AppError } from "@/lib/errors";
import { requireUser, route } from "@/lib/http";
import { inputs } from "@/mcp/schemas";
import { searchRestaurants } from "@/services/catalog";

const NUMBERS = new Set(["max_price", "max_total", "min_rating", "max_eta_minutes", "min_spice", "max_spice", "limit"]);
const BOOLEANS = new Set(["veg", "jain", "open_now"]);

export const GET = route(async (request) => {
  const user = await requireUser(request);
  const raw = Object.fromEntries([...new URL(request.url).searchParams].map(([k, v]) =>
    [k, NUMBERS.has(k) ? Number(v) : BOOLEANS.has(k) ? v === "true" : k === "exclude_allergens" ? v.split(",") : v]));
  const p = inputs.search_restaurants.safeParse(raw);
  if (!p.success) throw new AppError("INVALID_INPUT", `${p.error.issues[0].path.join(".")}: ${p.error.issues[0].message}`, "Fix the filter.");
  const a = p.data;
  return searchRestaurants(user, {
    query: a.query, city: a.city, cuisine: a.cuisine, veg: a.veg, jain: a.jain, maxPrice: a.max_price, maxTotal: a.max_total, minRating: a.min_rating,
    maxEta: a.max_eta_minutes, minSpice: a.min_spice, maxSpice: a.max_spice, openNow: a.open_now, allergens: a.exclude_allergens, diet: a.diet, limit: a.limit,
  });
});
