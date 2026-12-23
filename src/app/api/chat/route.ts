import { z } from "zod";
import { body, rateLimit, requireUser, route } from "@/lib/http";
import { chat, latestConversation } from "@/services/chat";

export const dynamic = "force-dynamic";
export const GET = route(async (request) => ({ conversation: await latestConversation(await requireUser(request)) }));

/** Streams newline-delimited JSON events. */
export const POST = route(async (request) => {
  const user = await requireUser(request);
  rateLimit(request, `chat:${user.id}`, 60);
  const input = await body(request, z.object({ conversationId: z.string().max(60).optional(), text: z.string().trim().min(1).max(1000), confidence: z.number().min(0).max(1).optional() }));
  const events = chat(user, input);
  const first = await events.next(); // errors such as an unknown conversation become a normal JSON response
  const encoder = new TextEncoder();
  let open = true;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: unknown) => { if (open) try { controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`)); } catch { open = false; } };
      send(first.value);
      try { for await (const e of events) send(e); } // finishes and saves the turn even if the browser leaves
      catch (e) { console.error("[chat]", e); send({ t: "failed" }); }
      if (open) controller.close();
    },
    cancel() { open = false; },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
});
