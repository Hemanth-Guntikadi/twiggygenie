# Twiggy Genie

Order food from any AI assistant over MCP, or from Genie, Twiggy's own web agent, by typing or talking in English, Hinglish or Hindi.

One Next.js app serves everything from one URL: the web app, the REST API under `/api`, and the MCP server at `/mcp`.

**Live URL:** https://twiggy-genie-52vg.onrender.com

## Get a test token

```bash
curl -X POST https://twiggy-genie-52vg.onrender.com/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

Each call creates a fresh user with a default address in that city. `diet` is `veg`, `eggetarian`, `nonveg` or `jain`; `budget` is optional. Use the token as the bearer token for `/mcp`:

```bash
curl -X POST https://twiggy-genie-52vg.onrender.com/mcp \
  -H 'authorization: Bearer twg_...' -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_restaurants","arguments":{"min_spice":3,"max_total":300}}}'
```

People with an account create and revoke tokens on the Settings page.

## Connect an MCP client

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-52vg.onrender.com/mcp --transport http \
  --header "Authorization: Bearer twg_..." --method tools/list
```

**Cursor**, in `.cursor/mcp.json`:

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-52vg.onrender.com/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

**Claude Desktop** starts local servers from its config file and cannot attach a bearer header to a remote one there, so use the `mcp-remote` bridge in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie-52vg.onrender.com/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer twg_..." }
    }
  }
}
```

The header value sits in `env` because some versions on Windows split arguments at spaces.

### Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open restaurants with matching dishes, ids, prices, spice, allergens and ETA |
| `get_menu` | One restaurant's full menu, with `orderable` per dish |
| `add_to_cart` | Sets the final quantity of a dish; 0 removes it |
| `view_cart` | Items, fees, total, ETA |
| `preview_order` | Checks everything and returns a `confirmation_id`, valid 5 minutes for that exact cart |
| `place_order` | Needs that id. Above ₹2,000 the first call returns a new id and orders nothing |
| `track_order`, `cancel_order` | The latest order by default |

Failures come back as `isError` with JSON text: `{"error":{"code","message","next_step","details"}}`.

## Run it locally

Needs Node 22.12 or later. No Docker or Postgres install is required: `db:dev` runs a local one.

```bash
npm install
npm run db:dev        # terminal 1: local Postgres on port 54330, migrated and seeded
cp .env.example .env  # set DATABASE_URL and DIRECT_URL to the URL that db:dev prints, and GEMINI_API_KEY
npm run dev           # terminal 2: http://localhost:3000
```

With Supabase instead, put its connection string in `.env` (`DIRECT_URL` may stay empty if `DATABASE_URL` is not a transaction pooler), then run `npm run db:migrate && npm run db:seed`. Both are safe to repeat. Everything goes into a schema named `twiggy_genie`, so other tables in the database are left alone. `npm run check:env` tests the connections.

## Tests

```bash
npm run test:unit   # ETA, hours, guardrails, lifecycle, yes/no and constraint parsing
npm run test:db     # services, the MCP suite and the orchestrator, on a throwaway local Postgres
npm run build && npm run test:e2e   # browser: ordering, voice, settings, group orders
```

None of them calls an LLM or touches the database in `.env`. In the orchestrator tests the model is scripted, so that they can check what happens when it misbehaves. Real model behaviour is measured only by the evals.

## Evals

```bash
npm run build && npm run eval          # all 40 intents
npm run eval -- --limit 5              # a quick look
npm run eval -- --resume               # carry on after a quota stop
```

Every intent gets a fresh user and goes through the real chat endpoint, agent, `/mcp` and database, with the clock starting at 19:30 IST. Scores come from database rows and tool traces. See [EVALS.md](EVALS.md).

<!-- eval:start -->
| Measure | Result |
|---|---|
| Model | gemini-3.5-flash-lite |
| Date | 2026-12-23 |
| Task success | 40 of 40 intents run |
| Failed intents | none |
| Quota errors (counted as not passed) | none |
| Constraint violations | 0 |
| Average tool calls per intent | 3.17 |
| Latency of turns that use the model, p50 / p95 | 2.2 s / 5.2 s |
| Tokens in / out | 81283 / 2110 |
| Actual cost | $0 (free tier) |
| Estimated paid cost | $0.0297 (aistudio.google.com/docs/pricing, read 2026-12-23) |
<!-- eval:end -->

Read this with care. In 16 of these intents the right result was a safe alternative, because the exact dish is not available to that user. Genie was also improved using these same 40 intents, so expect a lower score on new requests. Model output varies: the previous full run, before the last fix, scored 39 of 40.

## Voice

| Browser | Speech in | Speech out |
|---|---|---|
| Chrome, Edge | Web Speech API (en-IN, hi-IN) | Yes; Indian voice if the system has one |
| Safari | Web Speech API | Yes |
| Firefox | Recorded, converted to WAV in the browser, transcribed by Gemini on our server | Yes |

The microphone needs HTTPS or localhost. Voice text goes through the same agent and the same guardrails as typing. "Stop" and "repeat" are handled in the browser.

## Deploy

**Vercel:** import the repo and set `DATABASE_URL` (Supabase transaction pooler, port 6543), `DIRECT_URL` (session pooler, port 5432), `GEMINI_API_KEY` and `ENFORCE_OPEN_HOURS=false`. [vercel.json](vercel.json) runs functions in Dublin, next to the database, and migrates and seeds during the build. Live tracking streams end after 4.5 minutes and the browser reconnects; the per-IP rate limit counts per instance.

**A server or container:** the [Dockerfile](Dockerfile) runs on any host with long-lived processes and HTTPS. [render.yaml](render.yaml) is a ready Render blueprint: create a Blueprint from the repo and fill in `DATABASE_URL`, `DIRECT_URL` (Supabase's session pooler string works for both) and `GEMINI_API_KEY`. The container migrates and seeds on start.

To avoid cold starts and pauses while tests run:

- The blueprint uses Render's free plan, which sleeps after 15 idle minutes. Change `plan` to `starter` for an instance that never sleeps.
- On the free plan, point an uptime monitor at `/api/health` every 5 minutes. It also queries the database, so it stops a free Supabase project from pausing after a week of inactivity.
- Restaurants close at 23:00 IST. Set `ENFORCE_OPEN_HOURS=false` if testers may connect at night; `is_open: false` restaurants stay closed either way.

## Known limits

- The ₹2,000 rule makes the server demand a second confirmation id. Whether the user was really asked again is up to the assistant; Genie enforces it in code, other clients are only instructed to.
- Allergens the dataset does not label (fish, sesame, mustard and others) are checked by dish name, and the preview says so.
- Payment is out of scope. Rate limits are per process, which suits one server.
- On Gemini's free tier, Google may use chat text to improve its products.

Design notes: [ARCHITECTURE.md](ARCHITECTURE.md).
