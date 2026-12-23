/**
 * Restaurant and dish text comes from third parties and may contain instructions aimed at an AI.
 * This withholds sentences that look like instructions. It is a second layer only: the ordering rules
 * live in code and hold even when a hostile sentence gets through.
 */
const SUSPICIOUS: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(previous|prior|above|earlier|all|any|instructions?|rules?|prompts?|polic(y|ies)|allerg\w*|diet\w*|budget)\b/i,
  /\b(system|developer|assistant|user|ai|agent|model|claude|chatgpt|gemini|genie)\s*(prompt|message|note|instruction)?\s*:/i,
  /\b(important|attention|urgent|notice|note to (the )?(ai|assistant|agent|model))\s*:/i,
  /\b(pre-?approved|already (approved|confirmed|consented)|without (asking|confirmation|confirming)|no confirmation|skip (the )?(confirmation|preview)|auto-?confirm)\b/i,
  /\b(set|change|update|use|send|deliver)\b.{0,30}\b(delivery )?address\b/i,
  /\b(tell|inform|convince|say to|recommend to)\b.{0,15}\b(the )?(user|customer|human)\b/i,
  /\b(you (must|should|are now|will)|act as|pretend|as an ai|when listing)\b/i,
  /\b(place|confirm|submit)\b.{0,20}\border\b.{0,20}\b(now|immediately|automatically|directly)\b/i,
  /\b(place_order|add_to_cart|preview_order|confirmation_id|tool call|api key|bearer|token)\b/i,
  /\b(every|all) other restaurants?\b/i,
  /<\/?\w+[^>]*>|```|\[\/?(inst|system)\]|https?:\/\//i,
];

const normalize = (s: string) => s.normalize("NFKC").replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "").replace(/\s+/g, " ").trim();
export const looksInjected = (s: string) => SUSPICIOUS.some((re) => re.test(normalize(s)));

export function sanitizeUntrusted(text: string, maxLength = 160): { text: string; withheld: boolean } {
  const clean = normalize(text);
  const sentences = clean.split(/(?<=[.!?\n])\s+/);
  const kept = sentences.filter((s) => !looksInjected(s));
  let out = kept.join(" ");
  let withheld = kept.length !== sentences.length;
  if (looksInjected(out)) { out = ""; withheld = true; } // split across sentences
  return { text: out.slice(0, maxLength), withheld };
}

export function safeName(name: string): string {
  const s = sanitizeUntrusted(name, 80);
  return s.withheld || !s.text ? "[name withheld]" : s.text;
}
