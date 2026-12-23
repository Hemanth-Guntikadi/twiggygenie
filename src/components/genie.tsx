"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Trace } from "@/agent/genie";
import type { Output } from "@/mcp/schemas";
import type { ChatEvent } from "@/services/chat";
import { useVoice } from "@/voice/use-voice";
import { Alert, api, primary, type PublicUser, secondary } from "./ui";

type Cart = Output<"view_cart">;
type Order = Output<"track_order">;
type Preview = Omit<Output<"preview_order">, "confirmation_id"> & { second: boolean };
type Msg = { id: string; role: "user" | "assistant" | "update"; text: string; traces?: Partial<Trace & { id: number }>[]; preview?: Preview; order?: Order };
type Awaiting = "confirm" | "second" | "overage" | null;

const STEPS = [["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Preparing"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"]] as const;
const finished = (o?: Order | null) => !o || o.status === "DELIVERED" || o.status === "CANCELLED";

export function Genie({ user }: { user: PublicUser }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [awaiting, setAwaiting] = useState<Awaiting>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [chips, setChips] = useState<string[]>([]);
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const conversation = useRef<string | undefined>(undefined);
  const busyRef = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const key = () => `m${++seq.current}`;

  const send = useCallback(async (content: string, confidence?: number) => {
    const value = content.trim();
    if (!value || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setText(""); setError(""); setStatus("Thinking…");
    const id = key();
    setMessages((m) => [...m, { id: key(), role: "user", text: value }, { id, role: "assistant", text: "", traces: [] }]);
    const patch = (fn: (m: Msg) => Msg) => setMessages((all) => all.map((m) => (m.id === id ? fn(m) : m)));
    let ended = false;
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: conversation.current, text: value, confidence }) });
      if (!r.ok || !r.body) throw new Error((await r.json().catch(() => null))?.error?.message ?? "Genie is unavailable. Try again.");
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const l of lines) {
          const e = JSON.parse(l) as ChatEvent | { t: "failed" };
          if (e.t === "start") conversation.current = e.conversationId;
          else if (e.t === "text") { setStatus(""); patch((m) => ({ ...m, text: m.text + (m.text && !/\s$/.test(m.text) && !/^\s/.test(e.delta) && /[.!?।]$/.test(m.text) ? " " : "") + e.delta })); }
          else if (e.t === "replace") patch((m) => ({ ...m, text: e.text }));
          else if (e.t === "busy") setStatus(`Busy right now, retrying in ${e.seconds}s…`);
          else if (e.t === "tool") { setStatus("Working on it…"); patch((m) => ({ ...m, traces: [...m.traces!, { id: e.id, name: e.name, args: e.args }] })); }
          else if (e.t === "tool_done") patch((m) => ({ ...m, traces: m.traces!.map((t) => (t.id === e.id ? { ...t, ...e.trace } : t)) }));
          else if (e.t === "cart") setCart(e.cart);
          else if (e.t === "preview") patch((m) => ({ ...m, preview: { ...e.preview, second: e.second } }));
          else if (e.t === "order") { setOrder(e.order); patch((m) => ({ ...m, order: e.order })); }
          else if (e.t === "done") { ended = true; setAwaiting(e.awaiting); patch((m) => ({ ...m, text: e.text })); voiceRef.current.speak(e.text, e.lang); }
          else if (e.t === "failed") throw new Error("Something went wrong. Check your cart before trying again.");
        }
      }
      if (!ended) throw new Error("The connection dropped. Check your cart and orders before trying again.");
    } catch (e) {
      setError(e instanceof TypeError ? "You seem to be offline. Try again when you're connected." : (e as Error).message);
      setMessages((all) => all.filter((m) => m.id !== id || m.text));
    } finally {
      busyRef.current = false;
      setBusy(false); setStatus("");
      api<Cart>("/api/cart").then(setCart, () => {});
    }
  }, []);

  const voice = useVoice(send);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  useEffect(() => {
    api<Cart>("/api/cart").then(setCart, () => {});
    api<{ chips: string[] }>("/api/suggestions").then((s) => setChips(s.chips), () => {});
    api<{ orders: Order[] }>("/api/orders").then((r) => { if (!finished(r.orders[0])) setOrder((o) => o ?? r.orders[0]); }, () => {});
    api<{ conversation: { id: string; awaiting: Awaiting; messages: { id: string; role: "user" | "assistant"; content: string; meta: any }[] } | null }>("/api/chat").then(({ conversation: c }) => {
      if (!c || conversation.current) return;
      conversation.current = c.id;
      setAwaiting(c.awaiting);
      setMessages(c.messages.map((m) => ({ id: m.id, role: m.role, text: m.content, traces: m.meta?.traces, preview: m.meta?.preview, order: m.meta?.order })));
    }, () => {});
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, status]);

  // Live tracking. EventSource reconnects by itself, and the server always sends the current state first.
  const tracking = finished(order) ? null : order!.order_id;
  useEffect(() => {
    if (!tracking) return;
    let last = "";
    const source = new EventSource(`/api/orders/${tracking}/events`);
    source.addEventListener("order", (e) => {
      const o = JSON.parse((e as MessageEvent).data) as Order;
      setOrder(o);
      if (last && last !== o.status) {
        const label = o.status === "CANCELLED" ? "Cancelled" : STEPS.find(([s]) => s === o.status)?.[1];
        setMessages((m) => [...m, { id: key(), role: "update", text: `${o.restaurant.name}: ${label}` }]);
      }
      last = o.status;
      if (finished(o)) source.close();
    });
    return () => source.close();
  }, [tracking]);

  const newChat = () => { conversation.current = undefined; setMessages([]); setAwaiting(null); voice.silence(); }; // the next message creates the conversation
  const lastPreview = messages.findLast((m) => m.preview)?.id;
  const cartPanel = <CartPanel cart={cart} onChange={(c) => { setCart(c); }} onCheckout={() => { setCartOpen(false); void send("checkout"); }} busy={busy} />;

  return <div className="flex h-dvh flex-col">
    <header className="flex items-center justify-between bg-ink px-4 py-3 text-white">
      <h1 className="text-lg font-extrabold">Twiggy <span className="text-sun">Genie</span></h1>
      <nav className="flex items-center gap-4 text-sm font-semibold"><button onClick={newChat}>New chat</button><Link href="/settings">Settings</Link></nav>
    </header>
    <div className="flex min-h-0 flex-1">
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1 overflow-y-auto px-4 py-5"><div className="mx-auto max-w-2xl space-y-4" aria-live="polite" aria-busy={busy}>
          {!messages.length && <div className="py-6"><h2 className="text-2xl font-extrabold">What are you in the mood for{user.name ? `, ${user.name.split(" ")[0]}` : ""}?</h2>
            <p className="mt-2 text-mute">Delivering to {user.address}. {user.allergens.length ? `Avoiding ${user.allergens.join(", ").replace(/_/g, " ")}. ` : ""}<Link href="/settings" className="underline">Change</Link></p>
            <div className="mt-5 flex flex-wrap gap-2">{chips.map((c) => <button key={c} className={secondary} onClick={() => void send(c)}>{c}</button>)}</div></div>}
          {messages.map((m) => m.role === "update"
            ? <p key={m.id} className="text-center text-sm font-semibold text-leaf">{m.text}</p>
            : m.role === "user" ? <p key={m.id} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-ink px-4 py-2.5 text-white">{m.text}</p>
              : <article key={m.id} className="max-w-[92%] space-y-2">
                {!!m.traces?.length && <TraceList traces={m.traces} />}
                {m.text && <p className="w-fit whitespace-pre-wrap rounded-2xl rounded-bl-sm border border-line bg-white px-4 py-2.5">{m.text}</p>}
                {m.preview && <PreviewCard p={m.preview} active={m.id === lastPreview && (awaiting === "confirm") && !busy} onAnswer={(a) => void send(a)} />}
                {m.order && <OrderCard order={order?.order_id === m.order.order_id ? order : m.order} />}
              </article>)}
          {status && <p className="text-sm font-medium text-mute">{status}</p>}
          {(awaiting === "second" || awaiting === "overage") && !busy && <div className="flex gap-2"><button className={primary} onClick={() => void send("yes")}>{awaiting === "second" ? "Yes, place this large order" : "Yes, that's fine"}</button><button className={secondary} onClick={() => void send("no")}>No</button></div>}
          <Alert>{error}</Alert>
          <div ref={end} />
        </div></div>

        <button className="flex justify-between border-t border-line bg-white px-4 py-2.5 text-left font-semibold lg:hidden" onClick={() => setCartOpen(!cartOpen)} aria-expanded={cartOpen}>
          <span>{cart?.items.length ? `Cart · ${cart.items.reduce((n, i) => n + i.quantity, 0)} items` : "Cart is empty"}</span><span>{cart?.items.length ? `₹${cart.total}` : ""}</span></button>
        {cartOpen && <div className="max-h-[45dvh] overflow-y-auto border-t border-line bg-white p-4 lg:hidden">{cartPanel}</div>}

        <div className="border-t border-line bg-white px-4 py-3"><div className="mx-auto max-w-2xl">
          <div role="status" className="text-sm font-medium">
            {voice.state === "listening" && <p className="mb-2 text-chili">Listening… <span className="text-ink">{voice.interim}</span></p>}
            {voice.state === "transcribing" && <p className="mb-2 text-mute">Understanding what you said…</p>}
            {voice.state === "speaking" && <p className="mb-2 text-mute">Speaking. Tap the mic to interrupt.</p>}
            {voice.problem && <p className="mb-2 text-chili">{voice.problem}</p>}
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
            <button type="button" onClick={() => (voice.state === "listening" ? voice.silence() : voice.listen())} disabled={busy || voice.state === "transcribing"} aria-label={voice.state === "listening" ? "Stop listening" : "Speak your order"} aria-pressed={voice.state === "listening"}
              className={`grid size-12 shrink-0 place-items-center rounded-full disabled:opacity-50 ${voice.state === "listening" ? "animate-pulse bg-chili text-white" : "bg-sun text-ink"}`}>
              <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} aria-label="Message Genie" placeholder="Something spicy under ₹300" className="min-w-0 flex-1 rounded-full border border-line px-4 text-base" />
            <button className={`${primary} rounded-full`} disabled={busy || !text.trim()}>Send</button>
          </form>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={voice.handsFree} onChange={voice.toggleHandsFree} className="accent-ink" />Hands-free</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={!voice.muted} onChange={voice.toggleMute} className="accent-ink" />Speak replies</label>
            <label className="flex items-center gap-1.5">Mic<select value={voice.micLang} onChange={(e) => voice.setMicLang(e.target.value as "en-IN")} className="rounded border border-line px-1 py-0.5"><option value="en-IN">English / Hinglish</option><option value="hi-IN">हिन्दी</option></select></label>
          </div>
        </div></div>
      </main>
      <aside className="hidden w-88 overflow-y-auto border-l border-line bg-white p-5 lg:block" aria-label="Cart">{cartPanel}</aside>
    </div>
  </div>;
}

function TraceList({ traces }: { traces: NonNullable<Msg["traces"]> }) {
  return <details className="text-sm text-mute"><summary className="w-fit cursor-pointer font-medium">{traces.length} tool {traces.length === 1 ? "call" : "calls"}: {traces.at(-1)!.summary ?? `${traces.at(-1)!.name}…`}</summary>
    <ol className="mt-1 space-y-1.5 border-l-2 border-line pl-3">{traces.map((t, i) => <li key={i}>
      <span className="font-semibold text-ink">{t.name}</span> {t.summary && <span className={t.ok ? "" : "text-chili"}>{t.summary}</span>} {t.ms !== undefined && <span>({t.ms} ms)</span>}
      {!!Object.keys(t.args ?? {}).length && <code className="block break-all text-xs">{JSON.stringify(t.args)}</code>}</li>)}</ol></details>;
}

function PreviewCard({ p, active, onAnswer }: { p: Preview; active: boolean; onAnswer: (a: string) => void }) {
  return <section aria-label="Order preview" className="max-w-md rounded-xl border-2 border-ink bg-white p-4">
    <h3 className="font-bold">{p.restaurant?.name}</h3>
    <ul className="mt-2 space-y-1">{p.items.map((i) => <li key={i.dish_id} className="flex justify-between gap-3"><span>{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></li>)}</ul>
    {p.delivery_fee + p.tax > 0 && <p className="mt-1 flex justify-between text-sm text-mute"><span>Delivery and tax</span><span>₹{p.delivery_fee + p.tax}</span></p>}
    <p className="mt-2 flex justify-between border-t border-line pt-2 text-lg font-extrabold"><span>Total</span><span>₹{p.total}</span></p>
    <p className="mt-1 text-sm text-mute">About {p.eta_minutes} min to {p.address}</p>
    {p.warnings.map((w) => <p key={w} className="mt-2 rounded-lg bg-sun/20 px-2.5 py-1.5 text-sm">{w}</p>)}
    {active && <div className="mt-3 flex gap-2"><button className={primary} onClick={() => onAnswer("yes")}>Yes, order it</button><button className={secondary} onClick={() => onAnswer("no")}>Not yet</button></div>}
  </section>;
}

function OrderCard({ order: o }: { order: Order }) {
  const at = STEPS.findIndex(([s]) => s === o.status);
  return <section aria-label="Order status" className="max-w-md rounded-xl border border-line bg-white p-4">
    <p className="flex justify-between gap-3 font-bold"><span>{o.restaurant.name}</span><span>₹{o.total}</span></p>
    {o.status === "CANCELLED" ? <p className="mt-2 font-semibold text-chili">Cancelled</p> : <>
      <ol className="mt-3 grid grid-cols-5 gap-1 text-xs">{STEPS.map(([s, label], i) => <li key={s} aria-current={i === at ? "step" : undefined} className={i <= at ? "font-semibold text-leaf" : "text-mute"}><span className={`mb-1 block h-1.5 rounded ${i <= at ? "bg-leaf" : "bg-line"}`} />{label}</li>)}</ol>
      {o.minutes_remaining > 0 && <p className="mt-2 text-sm text-mute">About {o.minutes_remaining} min left{o.can_cancel ? '. Say "cancel my order" to cancel.' : ""}</p>}</>}
  </section>;
}

function CartPanel({ cart, onChange, onCheckout, busy }: { cart: Cart | null; onChange: (c: Cart) => void; onCheckout: () => void; busy: boolean }) {
  const [error, setError] = useState("");
  const [link, setLink] = useState("");
  const set = async (dish_id: string, quantity: number) => { setError(""); try { onChange(await api("/api/cart", "PUT", { dish_id, quantity })); } catch (e) { setError((e as Error).message); } };
  const share = async () => { setError(""); try { const url = location.origin + (await api<{ path: string }>("/api/group", "POST")).path; setLink(url); await navigator.clipboard?.writeText(url).catch(() => {}); } catch (e) { setError((e as Error).message); } };
  const round = "grid size-8 place-items-center rounded-full border border-line font-bold hover:border-ink disabled:opacity-50";
  if (!cart?.items.length) return <><h2 className="text-lg font-extrabold">Your cart</h2><p className="mt-2 text-mute">Ask Genie for something and it will show up here.</p></>;
  return <div className="space-y-4">
    <div><h2 className="text-lg font-extrabold">Your cart</h2><p className="text-sm text-mute">{cart.restaurant?.name} · about {cart.eta_minutes} min</p></div>
    <ul className="space-y-3">{cart.items.map((i) => <li key={i.dish_id} className="flex items-center justify-between gap-2">
      <span className="min-w-0"><b className="block font-semibold">{i.name}</b><span className="text-sm text-mute">₹{i.line_total}{i.added_by ? ` · ${i.added_by}` : ""}</span></span>
      <span className="flex items-center gap-2"><button className={round} disabled={busy} onClick={() => void set(i.dish_id, i.quantity - 1)} aria-label={`One less ${i.name}`}>−</button>{i.quantity}<button className={round} disabled={busy} onClick={() => void set(i.dish_id, i.quantity + 1)} aria-label={`One more ${i.name}`}>+</button></span></li>)}</ul>
    <p className="flex justify-between border-t border-line pt-3 text-lg font-extrabold"><span>Total</span><span>₹{cart.total}</span></p>
    {cart.budget !== null && cart.total > cart.budget && <p className="text-sm font-medium text-chili">₹{cart.total - cart.budget} over your ₹{cart.budget} budget</p>}
    <Alert>{error}</Alert>
    <button className={`${primary} w-full`} onClick={onCheckout} disabled={busy}>Review order</button>
    <button className={`${secondary} w-full`} onClick={() => void share()}>Order with friends</button>
    {link && <p className="break-all text-sm"><b>Link copied.</b> Friends can add dishes for 2 hours: {link}</p>}
  </div>;
}
