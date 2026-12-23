import { type IdParams, requireUser, route } from "@/lib/http";
import { trackOrder } from "@/services/orders";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
/** End cleanly before a serverless host cuts the request off; EventSource then reconnects by itself. */
const MAX_STREAM_MS = 270_000;

/** Live tracking. Each connection sends the current state first, so a browser reconnect needs no replay. */
export const GET = route(async (request, { params }: IdParams) => {
  const user = await requireUser(request);
  const { id } = await params;
  const first = await trackOrder(user, id); // a 404 here is a normal JSON error
  const encoder = new TextEncoder();
  let timer: NodeJS.Timeout | undefined;
  const endAt = Date.now() + MAX_STREAM_MS;
  const stream = new ReadableStream({
    start(controller) {
      const stop = () => { clearTimeout(timer); try { controller.close(); } catch { /* already closed */ } };
      const send = (s: string) => controller.enqueue(encoder.encode(s));
      let last = "";
      const push = (o: typeof first) => {
        if (o.status !== last) send(`retry: 2000\nevent: order\ndata: ${JSON.stringify(o)}\n\n`);
        else send(": keep-alive\n\n");
        last = o.status;
        return o.status === "DELIVERED" || o.status === "CANCELLED";
      };
      const tick = async () => {
        try {
          if (push(await trackOrder(user, id)) || Date.now() > endAt) return stop();
          timer = setTimeout(tick, 2000);
        } catch { stop(); }
      };
      request.signal.addEventListener("abort", stop);
      if (push(first)) return stop();
      timer = setTimeout(tick, 2000);
    },
    cancel() { clearTimeout(timer); },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
});
