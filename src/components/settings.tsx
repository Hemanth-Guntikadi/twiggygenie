"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert, api, Field, input, primary, ProfileFields, type PublicUser, readProfile, secondary } from "./ui";

type Token = { id: string; name: string; createdAt: string; lastUsedAt: string | null };

export function Settings({ user }: { user: PublicUser }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [tokens, setTokens] = useState<Token[]>([]);
  const [fresh, setFresh] = useState("");
  const [copied, setCopied] = useState(false);
  const attempt = async (fn: () => Promise<void>) => { setError(""); setMessage(""); try { await fn(); } catch (e) { setError((e as Error).message); } };
  const reload = async () => setTokens((await api<{ tokens: Token[] }>("/api/tokens")).tokens);
  useEffect(() => { void attempt(reload); }, []);

  return <main className="mx-auto max-w-2xl space-y-10 px-5 py-8">
    <div className="flex items-center justify-between"><h1 className="text-2xl font-extrabold">Settings</h1><Link href="/" className={secondary}>Back to chat</Link></div>
    <Alert>{error}</Alert>
    <section>
      <h2 className="text-lg font-bold">Your profile</h2>
      <p className="mt-1 text-sm text-mute">Diet and allergies are enforced on every order, here and in connected assistants. This page is the only place to loosen them.</p>
      <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void attempt(async () => { await api("/api/me", "PATCH", { name: String(f.get("name") ?? ""), ...readProfile(f) }); setMessage("Profile saved."); }); }}>
        <Field label="Name"><input name="name" className={input} defaultValue={user.name} maxLength={80} /></Field>
        <ProfileFields user={user} />
        <div className="flex items-center gap-3"><button className={primary}>Save profile</button><span role="status" className="text-sm font-semibold text-leaf">{message}</span></div>
      </form>
    </section>
    <section>
      <h2 className="text-lg font-bold">Connect an AI assistant</h2>
      <p className="mt-1 text-sm text-mute">Create a token for each app and use it as the bearer token for <code className="font-semibold text-ink">/mcp</code>. Anyone with a token can order as you.</p>
      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const name = new FormData(form).get("name"); void attempt(async () => { setFresh((await api<{ token: string }>("/api/tokens", "POST", { name })).token); setCopied(false); form.reset(); await reload(); }); }}>
        <input name="name" required maxLength={60} className={input} placeholder="Claude Desktop on my laptop" aria-label="Token name" /><button className={`${primary} shrink-0`}>Create token</button>
      </form>
      {fresh && <div className="mt-3 rounded-lg border border-sun bg-sun/15 p-3">
        <p className="text-sm font-semibold">Copy this now. It won't be shown again.</p>
        <div className="mt-2 flex items-center gap-2"><code className="min-w-0 flex-1 break-all text-sm">{fresh}</code>
          <button className={secondary} onClick={() => void navigator.clipboard.writeText(fresh).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button></div></div>}
      <ul className="mt-4 divide-y divide-line">{tokens.map((t) => <li key={t.id} className="flex items-center justify-between gap-3 py-3">
        <span><b className="block">{t.name}</b><span className="text-sm text-mute">{t.lastUsedAt ? `Last used ${new Date(t.lastUsedAt).toLocaleString("en-IN")}` : "Never used"}</span></span>
        <button className="font-semibold text-chili underline" onClick={() => void attempt(async () => { await api(`/api/tokens/${t.id}`, "DELETE"); await reload(); })}>Revoke</button></li>)}
        {!tokens.length && <li className="py-3 text-sm text-mute">No tokens yet.</li>}</ul>
    </section>
    <button className={secondary} onClick={() => void api("/api/auth/logout", "POST").then(() => { location.href = "/"; })}>Log out</button>
  </main>;
}
