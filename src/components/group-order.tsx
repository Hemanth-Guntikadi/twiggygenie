"use client";
import { useCallback, useEffect, useState } from "react";
import { Alert, api, Field, input, primary } from "./ui";

type View = { host: string; restaurant: { name: string } | null; total: number; items: { name: string; quantity: number; line_total: number; added_by: string | null }[]; dishes: { dish_id: string; name: string; price: number; spice_level: number; allergens: string[] }[] };

export function GroupOrder({ token }: { token: string }) {
  const [view, setView] = useState<View | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(() => api<View>(`/api/group/${token}`).then(setView, (e) => { setView(null); setError(e.message); }), [token]);
  useEffect(() => { void load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [load]);
  const add = async (dish_id: string) => {
    if (!name.trim()) return setError("Enter your name first.");
    setError("");
    try { setView(await api(`/api/group/${token}`, "POST", { name, dish_id, quantity: 1 })); } catch (e) { setError((e as Error).message); }
  };
  return <main className="mx-auto max-w-2xl space-y-6 px-5 py-8">
    <p className="font-extrabold">Twiggy</p>
    {!view ? <Alert>{error}</Alert> : <>
      <h1 className="text-2xl font-extrabold">{view.host} is ordering from {view.restaurant?.name ?? "a restaurant"}</h1>
      <p className="text-mute">Add what you'd like. {view.host} confirms and pays. Dishes that don't suit {view.host}'s profile are left out.</p>
      <Field label="Your name"><input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={30} /></Field>
      <Alert>{error}</Alert>
      <section aria-live="polite"><h2 className="font-bold">In the cart · ₹{view.total}</h2>
        <ul className="mt-2 space-y-1">{view.items.map((i, n) => <li key={n} className="flex justify-between gap-3"><span>{i.quantity} × {i.name}{i.added_by && <span className="text-mute"> · {i.added_by}</span>}</span><span>₹{i.line_total}</span></li>)}</ul></section>
      <section><h2 className="font-bold">Menu</h2><ul className="divide-y divide-line">{view.dishes.map((d) => <li key={d.dish_id} className="flex items-center justify-between gap-3 py-3">
        <span><b className="block">{d.name}</b><span className="text-sm text-mute">₹{d.price} · spice {d.spice_level}/5{d.allergens.length ? ` · contains ${d.allergens.join(", ").replace(/_/g, " ")}` : ""}</span></span>
        <button className={primary} onClick={() => void add(d.dish_id)} aria-label={`Add ${d.name}`}>Add</button></li>)}</ul></section>
    </>}
  </main>;
}
