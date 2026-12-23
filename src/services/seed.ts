import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";

const restaurants = z.array(z.object({
  id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), description: z.string(), lat: z.number(), lng: z.number(),
  rating: z.number(), open_hours: z.string(), is_open: z.boolean(), price_band: z.number().int(),
}));
const dishes = z.array(z.object({
  id: z.string(), restaurant_id: z.string(), name: z.string(), veg_type: z.enum(["veg", "egg", "nonveg"]), jain_friendly: z.boolean(),
  spice_level: z.number().int(), allergens: z.array(z.string()).nullish(), price: z.number().int().positive(), prep_minutes: z.number().int(), rating: z.number(),
}));

/** Idempotent: ids come from the dataset and existing rows are left alone. */
export async function seed(db: PrismaClient, dir = path.join(process.cwd(), "data")) {
  const load = async (f: string) => JSON.parse(await readFile(path.join(dir, f), "utf8"));
  const rs = restaurants.parse(await load("restaurants.json"));
  const ds = dishes.parse(await load("dishes.json"));
  await db.restaurant.createMany({ skipDuplicates: true, data: rs.map((r) => ({
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description, lat: r.lat, lng: r.lng, rating: r.rating,
    openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
  })) });
  for (let i = 0; i < ds.length; i += 500)
    await db.dish.createMany({ skipDuplicates: true, data: ds.slice(i, i + 500).map((d) => ({
      id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly, spiceLevel: d.spice_level,
      allergens: d.allergens ?? [], allergensKnown: d.allergens != null, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
    })) });
  return { restaurants: await db.restaurant.count(), dishes: await db.dish.count() };
}
