import { now } from "@/lib/clock";
import { db } from "@/lib/db";
import { CITIES } from "@/domain/geo";
import { istMinutes } from "@/domain/hours";
import { safeName } from "@/domain/untrusted";
import type { User } from "@/generated/prisma/client";
import { dishProblem, limitsFor } from "./rules";

/** The order this user repeats most. Dishes are re-checked against today's profile, prices and opening status. */
export async function usualOrder(user: User) {
  const orders = await db.order.findMany({ where: { userId: user.id, cancelledAt: null }, orderBy: { placedAt: "desc" }, take: 20, include: { items: true } });
  const groups = new Map<string, { count: number; items: { dishId: string; quantity: number }[] }>();
  for (const o of orders) {
    const items = o.items.map((i) => ({ dishId: i.dishId, quantity: i.quantity })).sort((a, b) => a.dishId.localeCompare(b.dishId));
    const g = groups.get(JSON.stringify(items)) ?? { count: 0, items };
    g.count++;
    groups.set(JSON.stringify(items), g);
  }
  // Map keeps insertion order, so the most recent wins a tie.
  const best = [...groups.values()].reduce<{ count: number; items: { dishId: string; quantity: number }[] } | null>((a, b) => (!a || b.count > a.count ? b : a), null);
  if (!best) return null;
  const dishes = await db.dish.findMany({ where: { id: { in: best.items.map((i) => i.dishId) } }, include: { restaurant: true } });
  if (dishes.length !== best.items.length || dishes.some((d) => dishProblem(user, limitsFor(user), d, d.restaurant))) return null;
  return {
    restaurant: safeName(dishes[0].restaurant.name), count: best.count,
    items: best.items.map((i) => ({ ...i, name: safeName(dishes.find((d) => d.id === i.dishId)!.name) })),
  };
}

type Weather = { temp: number; rain: boolean };
const cache = new Map<string, { at: number; value: Weather | null }>();
/** Open-Meteo needs no key. Only the city's centre is sent, never the user's address. */
async function weather(city: string): Promise<Weather | null> {
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.value;
  let value: Weather | null = null;
  try {
    const { lat, lng } = CITIES[city];
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation`, { signal: AbortSignal.timeout(2500) });
    const c = (await r.json()).current;
    if (typeof c?.temperature_2m === "number") value = { temp: c.temperature_2m, rain: c.precipitation > 0 };
  } catch { /* suggestions work without weather */ }
  cache.set(city, { at: Date.now(), value });
  return value;
}

export async function suggestions(user: User) {
  const [usual, w] = await Promise.all([usualOrder(user), weather(user.city)]);
  const hour = istMinutes(now()) / 60;
  const meal = hour >= 5 && hour < 11 ? "breakfast" : hour < 16 && hour >= 11 ? "lunch" : hour >= 16 && hour < 19 ? "evening snack" : hour >= 19 && hour < 23 ? "dinner" : "late-night bite";
  const veg = user.diet === "veg" || user.diet === "jain";
  const byMeal: Record<string, string> = { breakfast: "Idli or dosa for breakfast", lunch: veg ? "A veg thali for lunch" : "Biryani for lunch", "evening snack": "Something from a chaat place", dinner: veg ? "Dal makhani for dinner" : "Butter chicken for dinner", "late-night bite": "A quick dessert" };
  const chips = [
    ...(usual ? ["My usual"] : []), byMeal[meal],
    w?.rain ? "Something hot and spicy for the rain" : w && w.temp >= 32 ? "A light salad, it's hot outside" : "Something spicy under ₹300",
    "Kuch meetha 200 ke andar",
  ];
  return { meal, weather: w, chips, usual };
}
