# Architecture

```mermaid
flowchart LR
  user[Browser: chat, voice, cart] -->|session cookie| api["/api routes"]
  ext[Claude, Cursor, Inspector] -->|bearer token| mcp["/mcp"]
  api --> genie[Genie orchestrator]
  genie -->|short-lived bearer token over HTTP| mcp
  genie <-->|next step only| gemini[Gemini]
  api --> svc[Service layer: all business rules]
  mcp --> svc
  svc --> prisma[Prisma] --> pg[(Supabase Postgres)]
```

Every rule lives once, in `src/services` and `src/domain`. The REST routes and the MCP tools only validate input and call it. Genie is a normal MCP client of our own `/mcp`, so it has no power an outside assistant lacks. `src/mcp` never imports an LLM client.

| Folder | Holds |
|---|---|
| `src/domain` | Pure rules: allergens, diet, ETA, opening hours, lifecycle, untrusted text |
| `src/services` | Database work: catalogue, cart, orders, auth, chat, groups, memory |
| `src/mcp` | Tool schemas and the server |
| `src/agent` | Phrase parsing, session state, the orchestrator, Gemini calls |
| `src/voice`, `src/components` | Browser code |

## Schema

`users` own `sessions`, `mcp_tokens`, one `carts` row, `order_previews`, `orders`, `conversations` and `group_carts`. `restaurants` have `dishes`. `carts` have `cart_items`; `orders` have `order_items` (name and price copied at purchase) and `order_events`; `conversations` have `messages`.

- Our tables live in their own Postgres schema, `twiggy_genie`, so the app can share a database.
- Money is whole rupees, stored as integers; the dataset has no paise.
- Session tokens, MCP tokens, group links and confirmation ids are stored only as SHA-256 hashes. Passwords use bcrypt.
- Row Level Security is on for every table with no policies, so Supabase's public Data API returns nothing. Prisma connects as the owner and bypasses RLS, so each service query is also scoped by user id, and tests check that one user cannot reach another's cart, preview, order or conversation.

## Guardrail layers

1. **Search** returns only dishes that pass the user's diet, allergens, budget and opening checks.
2. **Add** runs the same check (`dishProblem`) before writing.
3. **Preview** runs it again for the whole cart, adds budget and ETA, and only then issues a confirmation id.
4. **Place** repeats everything against live data inside the transaction.
5. **Genie** attaches the limits a user stated ("no peanuts", "under 300") to each tool call in code. The model cannot drop them.

Statements in chat and tool arguments are merged with the profile by union (allergens, diet) and minimum (budget), so they can only tighten it.

**Injected text.** Descriptions are split into sentences; instruction-like ones are withheld and the rest is returned as `description_untrusted`. All 8 injections in the dataset are caught, with no clean description affected. This is the weaker layer: a new phrasing could slip through. It would still achieve nothing, because address, price, confirmation and allergy checks never read that text.

## Why the confirmation id lives in code

A prompt that says "always confirm first" is a request; a model can misread it or be talked out of it. An id that only `preview_order` can create makes ordering without a preview impossible.

The id is random, lasts 5 minutes, works once, and is bound to the user, the cart version, prices, total and address. Placing an order, in one transaction: lock the cart row, re-check every rule, compare the fingerprint, then consume the id with a conditional update that must change exactly one row. The lock matters because two *different* valid ids for one cart could otherwise both succeed.

Above ₹2,000 the first `place_order` consumes its id, orders nothing and returns a new one.

In Genie the model has no `place_order` tool at all. Code calls it only when a preview is on screen and the user's new message is a clear yes. The parser requires every word to belong to a known phrase, so "yes, but make it two" is an edit and "ok" gets asked again.

## How Genie decides to ask or act

1. A reply to a pending preview: handled by code.
2. A command such as "make it two", "what's in my cart" or "cancel my order": handled by code. "Make it two" with an empty cart asks which dish.
3. A request with no usable hint ("something nice"): code asks one question.
4. Anything else goes to the model, which acts if there is any hint of dish, cuisine, taste or price, and states its assumption. It asks through an `ask_user` tool that ends the turn, so it gets one question. On the next turn that tool is gone and it must act.

Totals, times and order status are written by code from tool results. If the model's own text contains a rupee amount that no tool returned, the reply is replaced.

## Gemini limits

A typical order needs two model calls; confirming, editing by command, tracking and cancelling need none. Only the model call is retried after a 429, never a tool, and the wait follows the delay Google returns. When the daily quota is gone, commands and the whole MCP server still work.

## Where the dataset changed the plan

| Finding | Decision |
|---|---|
| No fees are defined, and intents cap totals at ₹150 | Fees are built and tested but default to 0 |
| `spice_level` runs 0 to 5; its README says 1 to 5 | Accept 0 to 5; "spicy" means 3 or more |
| "Fish Fry" has no fish allergen; "Bhel Puri" has no gluten | Allergens are also inferred from dish names |
| 739 repeated dish names inside a restaurant | Ids everywhere; search shows the best of each name |
| Many intents have no exact match, e.g. soy-free Chinese food | Search returns `closest`, each naming what it misses |
| "Spice House 7" does not exist | Genie says so and offers a real one |
| Both `is_open` and `open_hours` exist; the README mentions only the first | Both apply; `ENFORCE_OPEN_HOURS=false` drops the hours |

## Trade-offs

- **One process.** Simple to run and enough here; the rate limiter would need shared storage to scale out.
- **Search filters in memory** within one city (500 dishes), because ETA and name-based allergens are computed. A larger catalogue would push more into SQL.
- **Status is derived from timestamps** fixed at purchase, so there is no worker to crash. `order_events` rows are written when someone looks.
- **Name-based blocking is cautious** and may hide a safe dish. For allergies that is the right way to be wrong.
- **Another city is refused**, since an ETA across India means nothing.
