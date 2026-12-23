"use client";
export const input = "w-full rounded-lg border border-line bg-white px-3 py-2.5 text-base";
export const primary = "rounded-lg bg-ink px-4 py-2.5 font-semibold text-white hover:bg-ink/90 disabled:opacity-50";
export const secondary = "rounded-lg border border-line bg-white px-4 py-2.5 font-semibold hover:border-ink disabled:opacity-50";

export type PublicUser = { id: string; email: string | null; name: string; diet: string; allergens: string[]; budget: number | null; city: string; address: string; lat: number; lng: number };

export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(path, { method, ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message ?? "Something went wrong. Try again.");
  return j;
}

export const DIETS = [["veg", "Vegetarian"], ["eggetarian", "Eggetarian"], ["nonveg", "Non-vegetarian"], ["jain", "Jain"]] as const;
export const CITY_NAMES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = [["peanut", "Peanut"], ["tree_nut", "Tree nuts"], ["dairy", "Dairy"], ["gluten", "Gluten"], ["soy", "Soy"], ["egg", "Egg"], ["shellfish", "Shellfish"], ["fish", "Fish"]] as const;

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1 block text-sm font-semibold">{label}</span>{children}</label>;
}

export function ProfileFields({ user }: { user?: PublicUser }) {
  const other = user?.allergens.filter((a) => !ALLERGENS.some(([k]) => k === a)).join(", ");
  return <>
    <div className="grid grid-cols-2 gap-3">
      <Field label="Diet"><select name="diet" className={input} defaultValue={user?.diet ?? "veg"}>{DIETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      <Field label="City"><select name="city" className={input} defaultValue={user?.city ?? "Bengaluru"}>{CITY_NAMES.map((c) => <option key={c}>{c}</option>)}</select></Field>
    </div>
    <Field label="Delivery address"><input name="address" className={input} defaultValue={user?.address} placeholder="Leave empty for the city centre" maxLength={200} autoComplete="street-address" /></Field>
    <fieldset>
      <legend className="mb-1 text-sm font-semibold">Allergies</legend>
      <div className="flex flex-wrap gap-2">
        {ALLERGENS.map(([v, l]) => <label key={v} className="flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-2 text-sm has-checked:border-chili has-checked:bg-chili/10">
          <input type="checkbox" name="allergens" value={v} defaultChecked={user?.allergens.includes(v)} className="accent-chili" />{l}</label>)}
      </div>
    </fieldset>
    <div className="grid grid-cols-2 gap-3">
      <Field label="Other allergies"><input name="other" className={input} defaultValue={other} placeholder="sesame, mustard" /></Field>
      <Field label="Budget per order (₹)"><input name="budget" className={input} type="number" min={1} inputMode="numeric" defaultValue={user?.budget ?? ""} placeholder="No limit" /></Field>
    </div>
  </>;
}

export function readProfile(f: FormData) {
  const address = String(f.get("address") ?? "").trim();
  return {
    diet: f.get("diet"), city: f.get("city"), ...(address ? { address } : {}), budget: f.get("budget") ? Number(f.get("budget")) : null,
    allergens: [...f.getAll("allergens").map(String), ...String(f.get("other") ?? "").split(",").map((s) => s.trim()).filter(Boolean)],
  };
}
export const Alert = ({ children }: { children: React.ReactNode }) => (children ? <p role="alert" className="rounded-lg bg-chili/10 px-3 py-2 text-sm font-medium text-chili">{children}</p> : null);
