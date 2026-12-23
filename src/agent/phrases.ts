/** Plain-code understanding of short phrases in English, Hinglish and Hindi. No LLM call for any of this. */
import { LABELLED, normalizeAllergen, type Diet } from "@/domain/guardrails";

export type Lang = "en" | "hinglish" | "hi";
export type Answer = "yes" | "no" | "unclear" | "other";

export const clean = (s: string) => s.toLowerCase().normalize("NFC").replace(/[’']/g, "").replace(/[^\p{L}\p{M}\p{N}₹?]+/gu, " ").trim();

const HINGLISH = /\b(kuch|khana|khaana|chahiye|mujhe|mera|meri|mere|karo|kardo|kar|do|dena|hai|hain|haan|nahi|nahin|mat|ke|ka|ki|andar|teekha|tikha|meetha|kahan|kya|aur|wala|wali|hata|dikhao|bina|sau|theek|thik|bhai|mangwa|mangao|jaldi)\b/g;
export function detectLang(text: string): Lang {
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  const words = new Set(text.toLowerCase().match(HINGLISH) ?? []);
  words.delete("do"); // also English
  words.delete("ki");
  return words.size >= 2 || (words.size === 1 && text.trim().split(/\s+/).length <= 4) ? "hinglish" : "en";
}

// ---- yes / no --------------------------------------------------------------------------------------------------
const YES = ["yes", "yeah", "yep", "yup", "haan", "han", "haa", "confirm", "confirmed", "confirm it", "confirm the order", "confirm my order", "confirm order", "go ahead", "place it", "place the order", "place my order",
  "place order", "order it", "do it", "order kar do", "order kardo", "order karo", "order kar dijiye", "kar do", "kardo", "confirm karo", "confirm kar do", "mangwa do", "mangao", "हाँ", "हां", "जी हाँ", "जी हां", "ऑर्डर कर दो", "ऑर्डर करो", "कर दो", "कन्फर्म", "कन्फर्म करो", "कन्फर्म कर दो"];
const NO = ["no", "nope", "nah", "nahi", "nahin", "mat karo", "mat kar", "order mat karo", "dont", "do not", "dont order", "dont order it", "do not order", "dont place it", "not now", "not yet", "cancel", "cancel it", "cancel that", "cancel karo", "cancel kar do", "rehne do", "never mind", "nevermind", "wait", "ruko", "नहीं", "मत करो", "रहने दो", "कैंसल", "कैंसल करो", "रुको"];
const FILLER = ["please", "genie", "ji", "bhai", "yaar", "ok", "okay", "sure", "thanks", "thank you", "thats right", "thats correct", "correct", "sounds good", "looks good", "perfect", "great", "theek hai", "thik hai", "now", "abhi", "the", "um", "uh", "hmm", "जी", "ठीक है", "प्लीज", "प्लीज़"];
const VAGUE = ["maybe", "shayad", "i guess", "i think so", "i think", "not sure", "pata nahi", "dekhte hain", "kind of", "शायद", "पता नहीं"];

const longestFirst = (list: string[]) => [...list].sort((a, b) => b.length - a.length);
const PHRASES = longestFirst([...VAGUE, ...YES, ...NO, ...FILLER]);

/**
 * Classifies a reply to "shall I order?". Every word must belong to a known phrase: any extra word
 * ("yes, but make it two") returns "other", so it is handled as an edit and can never place an order.
 */
export function parseAnswer(text: string): Answer {
  if (/\?\s*$/.test(text.trim())) return "other";
  let rest = ` ${clean(text).replace(/\?/g, " ").replace(/\s+/g, " ").trim()} `;
  if (!rest.trim()) return "unclear";
  const found = { yes: false, no: false, vague: false };
  for (const p of PHRASES) {
    while (rest.includes(` ${p} `)) {
      rest = rest.replace(` ${p} `, " \u0001 ");
      if (VAGUE.includes(p)) found.vague = true;
      else if (YES.includes(p)) found.yes = true;
      else if (NO.includes(p)) found.no = true;
    }
  }
  if (rest.replace(/\u0001/g, "").trim()) return "other";
  if (found.vague || found.yes === found.no) return "unclear"; // both, or only filler such as "ok"
  return found.yes ? "yes" : "no";
}

// ---- numbers ---------------------------------------------------------------------------------------------------
const NUMBERS: Record<string, number> = {
  one: 1, ek: 1, एक: 1, two: 2, do: 2, दो: 2, three: 3, teen: 3, तीन: 3, four: 4, char: 4, chaar: 4, चार: 4, five: 5, paanch: 5, panch: 5, पांच: 5, पाँच: 5, six: 6, chhe: 6, che: 6, छह: 6,
  seven: 7, saat: 7, सात: 7, eight: 8, aath: 8, आठ: 8, nine: 9, nau: 9, नौ: 9, ten: 10, das: 10, दस: 10, twelve: 12, twenty: 20, bees: 20, thirty: 30, tees: 30, forty: 40, fifty: 50, double: 2,
};
export const toNumber = (w: string): number | null => (/^\d+$/.test(w) ? Number(w) : NUMBERS[w] ?? null);

/** "three hundred" / "teen sau" -> "300", so constraints heard by voice parse like typed ones. */
function digits(s: string): string {
  const w = s.split(" ");
  const out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    const n = toNumber(w[i]);
    if (n !== null && /^(hundred|sau|सौ)$/.test(w[i + 1] ?? "")) {
      const extra = NUMBERS[w[i + 2]] ?? 0;
      out.push(String(n * 100 + (extra >= 10 ? extra : 0)));
      i += extra >= 10 ? 2 : 1;
    } else out.push(w[i] === "do" ? "do" : n !== null && n >= 10 ? String(n) : w[i]);
  }
  return out.join(" ");
}

// ---- stated constraints ----------------------------------------------------------------------------------------
export type Found = { maxTotal?: number; maxEta?: number; allergens: string[]; diet?: Diet; /** true when the user described themselves, not one dish */ dietIsPersonal?: boolean };

const ALLERGEN_WORD = "(peanuts?|groundnuts?|moongphali|mungfali|nuts?|tree nuts?|cashews?|almonds?|dairy|milk|doodh|lactose|gluten|wheat|soya?|eggs?|anda|shellfish|prawns?|shrimps?|seafood|fish|sesame|mustard)";
const LIST = `${ALLERGEN_WORD}(?:(?: (?:and|or|aur|ya) | )${ALLERGEN_WORD})*`;
const ALLERGEN_PATTERNS = [
  new RegExp(`\\b(?:no|without|avoid|skip|bina) (?:any |the )?(${LIST})\\b`, "g"),
  new RegExp(`\\b(${LIST}) (?:free|allergy|allergies|allergic|se allergy|ke bina|mat dalna|nahi chahiye|nahi)\\b`, "g"),
];
const ALLERGIC_TO = /\ballergic to ((?:\p{L}+ ?){1,8})/gu;

export function extractConstraints(text: string): Found {
  let s = digits(clean(text).replace(/₹/g, " ").replace(/\b(rs|rupees|rupaye|rupay|rupee|inr|bucks|रुपये|रुपए)\b/g, " ").replace(/\s+/g, " ").trim());
  const out: Found = { allergens: [] };
  const take = (re: RegExp) => { const m = re.exec(s); if (m) s = s.replace(m[0], " "); return m ? Number(m[1]) : undefined; };

  out.maxEta = take(/(?:in|within|under|less than|max|by|below)? ?(?:the next )?(\d{1,3}) ?(?:minutes?|mins?|minat|मिनट)(?: (?:mein|me|ke andar|max|में))?/)
    ?? (/\b(?:in|within|under) (?:half an hour|1 2 hour)\b|\baadhe ghante\b/.test(s) ? 30 : /\b(?:in|within|under) an hour\b|\bek ghante\b/.test(s) ? 60 : undefined);
  out.maxTotal = take(/(?:under|below|within|less than|max|maximum|up ?to|not more than|at most|budget(?: is| of)?|cheaper than) (\d{2,6})\b/) ?? take(/\b(\d{2,6}) (?:ke andar|se kam|ke neeche|ke niche|tak|max|maximum|or less|or under|budget|के अंदर|से कम|तक)/);

  const add = (words: string) => out.allergens.push(...words.replace(/\b(tree|soy|soya) (nuts?|milk)\b/g, "$1_$2").split(/ (?:and|or|aur|ya) | /).flatMap((w) => normalizeAllergen(w.replace("_", " "))));
  for (const re of ALLERGEN_PATTERNS) for (const m of s.matchAll(re)) if (!/\bnot $/.test(s.slice(0, m.index))) add(m[1]);
  for (const m of s.matchAll(ALLERGIC_TO)) {
    if (/\bnot $/.test(s.slice(0, m.index))) continue;
    for (const w of m[1].trim().split(" ")) {
      if (/^(and|or|aur|ya|any|all)$/.test(w)) continue;
      const known = normalizeAllergen(w);
      if (known.every((k) => LABELLED.includes(k) || ["fish", "sesame", "mustard"].includes(k))) out.allergens.push(...known);
      else break;
    }
  }

  const t = s.replace(/\bnon ?veg(etarian)?\b/g, " ");
  if (/\bvegan\b/.test(t)) { out.diet = "veg"; out.dietIsPersonal = /\b(im|i am|main)\b/.test(t); out.allergens.push("dairy", "egg"); }
  else if (/\bjain\b|जैन/.test(t)) out.diet = "jain";
  else if (/\beggetarian\b/.test(t)) out.diet = "eggetarian";
  else if (/\bvegetarian\b|\bpure veg\b|\bshakahari\b|\bveg (?:khana|food|only|meal|dinner|lunch|chahiye|hi)\b|\b(?:im|i am|only|sirf) veg\b|शाकाहारी|वेज खाना/.test(t)) out.diet = "veg";
  if (out.diet && /\b(?:im|i am|we are|main|mai|hum) (?:a |an |pure |strict )?(?:veg|vegetarian|jain|eggetarian|vegan)\b|मैं शाकाहारी/.test(t)) out.dietIsPersonal = true;
  out.allergens = [...new Set(out.allergens)].sort();
  return out;
}

// ---- commands --------------------------------------------------------------------------------------------------
export type Command =
  | { type: "view_cart" } | { type: "track" } | { type: "cancel" } | { type: "checkout" } | { type: "clear_cart" }
  | { type: "quantity"; quantity: number } | { type: "remove_last" } | { type: "remove"; what: string } | { type: "vague" } | { type: "usual" };

const strip = (s: string) => clean(s).replace(/\?/g, "").replace(/\b(please|genie|ji|bhai|yaar|ok|okay|hey|can you|could you|zara|now|abhi|प्लीज)\b/g, " ").replace(/\s+/g, " ").trim();
const NUM = `(\\d{1,2}|${Object.keys(NUMBERS).join("|")})`;
const COMMANDS: [RegExp, (m: RegExpExecArray) => Command | null][] = [
  [/^(whats|what is|show|show me|view|open|see|check|tell me)( whats)?( there)?( in| on)?( my| the)? (cart|basket)$|^(mere |meri |mera )?cart (dikhao|dikha do|mein kya hai|me kya hai|batao)$|^(मेरे )?कार्ट (दिखाओ|में क्या है)$|^cart$/, () => ({ type: "view_cart" })],
  [/^(where is|wheres|track|show|whats the status of|status of|check)( my| the)? (order|food|khana)( status)?$|^(mera |meri )?(order|khana) (kahan|kaha|kidhar)( tak)?( pahuncha| hai| pahuncha hai)?$|^(order )?(status|track)$|^order status$|^मेरा ऑर्डर कहाँ है$|^मेरा ऑर्डर कहां है$|^when will (it|my order|my food) (arrive|come|reach)$/, () => ({ type: "track" })],
  [/^cancel( it| that)?( my| the)?( last)?( order)?$|^(mera |meri )?order cancel( kar do| kardo| karo| kar dijiye)?$|^(मेरा )?ऑर्डर कैंसल( करो| कर दो)?$/, () => ({ type: "cancel" })],
  [/^(empty|clear)( my| the)? cart$|^cart (khali|clear|empty)( kar do| kardo| karo)?$|^start over$/, () => ({ type: "clear_cart" })],
  [/^(checkout|check out|place( the| my)? order|place it|order it|order kar do|order kardo|order karo|preview( the| my)?( order)?|confirm( the| my)? order|thats all|thats it|bas itna hi)$|^ऑर्डर कर दो$/, () => ({ type: "checkout" })],
  [new RegExp(`^(?:make (?:it|that|them)|change (?:it|that|the quantity) to|i want|get me|quantity) ${NUM}(?: of (?:them|those|that|it))?$|^${NUM} (?:kar do|kardo|karo|kar dijiye|chahiye|कर दो|करो)$|^(double) it$`), (m) => {
    const q = toNumber(m[1] ?? m[2] ?? m[3]);
    return q && q <= 50 ? { type: "quantity", quantity: q } : null;
  }],
  [/^(remove|delete|drop)( the)? last( one| item| dish)?$|^(last|aakhri|akhri) (wala|wali|one|item) (hata do|hatao|remove karo|nikal do)$/, () => ({ type: "remove_last" })],
  [/^(?:remove|delete|drop|take out)(?: the| that| my)? (.+?)(?: from(?: my| the)? cart)?$|^(.+?) (?:hata do|hatao|hata dena|nikal do|remove karo|remove kar do|हटा दो|हटाओ)$/, (m) => ({ type: "remove", what: (m[1] ?? m[2]).trim() })],
  [/^(?:my |the |mera |order |order my |get my |get me my )*usual(?: order| please| wala)?$|^same as last time$|^(?:repeat|reorder) (?:my )?last order$|^pichli baar wala$/, () => ({ type: "usual" })],
  [/^(?:i want |i would like |id like |get me |give me |order |order me |find me |suggest |mujhe )*(?:something|anything|some food|food|a meal|kuch|kuch bhi|khana)(?: (?:nice|good|tasty|yummy|great|delicious|interesting|different|accha|acha|achha|badhiya))?(?: (?:to eat|khana|khana hai|chahiye|for me|mangwa do|khilao|order kar do))?$|^(?:im|i am) hungry$|^bhook lagi hai$/, () => ({ type: "vague" })],
];
export function parseCommand(text: string): Command | null {
  const s = strip(text);
  for (const [re, make] of COMMANDS) { const m = re.exec(s); if (m) return make(m); }
  return null;
}
/** The user is asking to stop something, in any wording. The model may cancel an order only when this is true. */
export const mentionsCancel = (text: string) => /\b(cancel|stop|dont want|do not want|nahi chahiye|rok do|band karo)\b|कैंसल|नहीं चाहिए/.test(clean(text));
