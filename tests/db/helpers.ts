import { afterEach, beforeEach } from "vitest";
import { setClock } from "@/lib/clock";
import { db } from "@/lib/db";
import { createEvalUser, evalProfileSchema } from "@/services/auth";

/** 19:30 IST: every restaurant with is_open=true is within its hours. */
export const EVENING = new Date("2026-12-23T14:00:00Z");
export const clock = { at: EVENING, forward(seconds: number) { this.at = new Date(this.at.getTime() + seconds * 1000); } };
beforeEach(() => { clock.at = EVENING; setClock(() => clock.at); });
afterEach(() => setClock(null));

export const newUser = (p: Partial<{ diet: string; allergens: string[]; city: string; budget: number }> = {}) =>
  createEvalUser(evalProfileSchema.parse({ diet: "nonveg", allergens: [], city: "Bengaluru", ...p }));

/** The first open dish matching a filter, straight from the database. */
export const findDish = (where: object, city = "Bengaluru") =>
  db.dish.findFirstOrThrow({ where: { ...where, restaurant: { city, isOpen: true } }, orderBy: { id: "asc" }, include: { restaurant: true } });
