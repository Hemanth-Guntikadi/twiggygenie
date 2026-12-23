import { z } from "zod";

/** Session facts the code relies on. Kept as data in the database, never inferred from the chat text again. */
export const stateSchema = z.object({
  lang: z.enum(["en", "hinglish", "hi"]).default("en"),
  constraints: z.object({
    maxTotal: z.number().optional(), maxEta: z.number().optional(), allergens: z.array(z.string()).default([]),
    diet: z.enum(["veg", "eggetarian", "nonveg", "jain"]).optional(),
  }).default({ allergens: [] }),
  /** Set only when a preview card is on screen. place_order is impossible without it. */
  pending: z.object({ confirmationId: z.string(), total: z.number(), second: z.boolean() }).nullable().default(null),
  /** An over-budget total the user has been asked about. */
  overage: z.object({ total: z.number() }).nullable().default(null),
  /** Dishes last shown, so "the second one" can be resolved. */
  shown: z.array(z.string()).default([]),
  lastDishId: z.string().nullable().default(null),
  /** Genie asked a question last turn, so it must act this turn rather than ask again. */
  asked: z.boolean().default(false),
});
export type State = z.infer<typeof stateSchema>;
