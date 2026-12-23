"use client";
import { useState } from "react";
import { Alert, api, Field, input, primary, ProfileFields, readProfile } from "./ui";

export function AuthForm() {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError("");
    try {
      await api(`/api/auth/${mode}`, "POST", { email: f.get("email"), password: f.get("password"), ...(mode === "signup" ? { name: f.get("name"), ...readProfile(f) } : {}) });
      location.reload();
    } catch (x) { setError((x as Error).message); setBusy(false); }
  }
  return <main className="min-h-dvh lg:grid lg:grid-cols-2">
    <section className="bg-ink px-6 py-10 text-white lg:flex lg:flex-col lg:justify-center lg:px-16">
      <p className="text-xl font-extrabold">Twiggy <span className="text-sun">Genie</span></p>
      <h1 className="mt-4 max-w-md text-3xl font-extrabold leading-tight lg:text-5xl">Say what you feel like eating.</h1>
      <p className="mt-4 max-w-md text-white/75">“Order something spicy under ₹300, no peanuts.” Type it, say it in English or Hinglish, or ask from Claude or Cursor. Nothing is ordered until you say yes.</p>
    </section>
    <section className="mx-auto w-full max-w-lg px-5 py-8 lg:self-center">
      <h2 className="text-2xl font-extrabold">{mode === "signup" ? "Create your account" : "Welcome back"}</h2>
      <form onSubmit={submit} className="mt-5 space-y-4" key={mode}>
        {mode === "signup" && <Field label="Name"><input name="name" className={input} autoComplete="name" maxLength={80} /></Field>}
        <Field label="Email"><input name="email" type="email" required className={input} autoComplete="email" /></Field>
        <Field label="Password"><input name="password" type="password" required minLength={mode === "signup" ? 8 : 1} className={input} autoComplete={mode === "signup" ? "new-password" : "current-password"} /></Field>
        {mode === "signup" && <ProfileFields />}
        <Alert>{error}</Alert>
        <button className={`${primary} w-full`} disabled={busy}>{busy ? "One moment…" : mode === "signup" ? "Create account" : "Log in"}</button>
      </form>
      <button className="mt-4 text-sm font-semibold underline" onClick={() => { setMode(mode === "signup" ? "login" : "signup"); setError(""); }}>
        {mode === "signup" ? "I already have an account" : "Create an account"}</button>
    </section>
  </main>;
}
