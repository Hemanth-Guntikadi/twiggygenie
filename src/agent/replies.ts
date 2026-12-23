import type { Output } from "@/mcp/schemas";
import type { Lang } from "./phrases";

/** Fixed wording for everything where a wrong number would matter. Prices and times come from tool results only. */
type Cart = Output<"view_cart">;
const items = (c: Pick<Cart, "items">) => c.items.map((i) => `${i.quantity} × ${i.name}`).join(", ");
const pick = (l: Lang, en: string, hinglish: string, hi: string) => (l === "en" ? en : l === "hi" ? hi : hinglish);

export const say = {
  preview: (l: Lang, p: Output<"preview_order">) => pick(l,
    `${items(p)} from ${p.restaurant!.name}. Total ₹${p.total}, arriving in about ${p.eta_minutes} minutes. Shall I place the order?`,
    `${p.restaurant!.name} se ${items(p)}. Total ₹${p.total}, lagbhag ${p.eta_minutes} minute mein aa jayega. Order kar doon?`,
    `${p.restaurant!.name} से ${items(p)}। कुल ₹${p.total}, लगभग ${p.eta_minutes} मिनट में आ जाएगा। ऑर्डर कर दूँ?`),
  secondConfirm: (l: Lang, total: number) => pick(l,
    `This is a large order: ₹${total}, above ₹2,000. Nothing is ordered yet. Please confirm once more: shall I place it?`,
    `Yeh bada order hai: ₹${total}, ₹2,000 se zyada. Abhi order nahi hua hai. Ek baar aur confirm karein: order kar doon?`,
    `यह बड़ा ऑर्डर है: ₹${total}, ₹2,000 से ज़्यादा। अभी ऑर्डर नहीं हुआ है। एक बार और कन्फर्म करें: ऑर्डर कर दूँ?`),
  overBudget: (l: Lang, total: number, budget: number) => pick(l,
    `That comes to ₹${total}, which is ₹${total - budget} over your ₹${budget} budget. Are you fine with that, or should I find something cheaper?`,
    `Yeh ₹${total} ka hai, aapke ₹${budget} budget se ₹${total - budget} zyada. Chalega, ya kuch sasta dhoondhoon?`,
    `यह ₹${total} का है, आपके ₹${budget} के बजट से ₹${total - budget} ज़्यादा। चलेगा, या कुछ सस्ता ढूँढूँ?`),
  tooSlow: (l: Lang, eta: number, max: number) => pick(l,
    `That would take about ${eta} minutes, longer than the ${max} you asked for. Shall I look for something faster?`,
    `Isme lagbhag ${eta} minute lagenge, aapke ${max} minute se zyada. Kuch jaldi wala dhoondhoon?`,
    `इसमें लगभग ${eta} मिनट लगेंगे, आपके ${max} मिनट से ज़्यादा। कुछ जल्दी वाला ढूँढूँ?`),
  placed: (l: Lang, o: Output<"place_order">) => pick(l,
    `Done! Your order from ${o.restaurant.name} is placed. ₹${o.total}, about ${o.eta_minutes} minutes. I'll post updates here.`,
    `Ho gaya! ${o.restaurant.name} se aapka order place ho gaya. ₹${o.total}, lagbhag ${o.eta_minutes} minute. Updates yahin milenge.`,
    `हो गया! ${o.restaurant.name} से आपका ऑर्डर हो गया। ₹${o.total}, लगभग ${o.eta_minutes} मिनट। अपडेट यहीं मिलेंगे।`),
  notPlaced: (l: Lang) => pick(l, "Okay, I haven't ordered anything. Your cart is still here if you want to change it.", "Theek hai, order nahi kiya. Cart waise hi hai, kuch badalna ho to boliye.", "ठीक है, ऑर्डर नहीं किया। कार्ट वैसा ही है, कुछ बदलना हो तो बताइए।"),
  askAgain: (l: Lang) => pick(l, 'I want to be sure before ordering. Please say "yes, order it" or "no".', 'Order se pehle pakka karna hai. "Haan, order kar do" ya "nahi" boliye.', "ऑर्डर से पहले पक्का करना है। “हाँ, ऑर्डर कर दो” या “नहीं” बोलिए।"),
  cart: (l: Lang, c: Cart) => c.items.length
    ? pick(l, `Your cart from ${c.restaurant!.name}: ${items(c)}. Total ₹${c.total}, about ${c.eta_minutes} minutes.`, `Aapke cart mein ${c.restaurant!.name} se: ${items(c)}. Total ₹${c.total}, lagbhag ${c.eta_minutes} minute.`, `आपके कार्ट में ${c.restaurant!.name} से: ${items(c)}। कुल ₹${c.total}, लगभग ${c.eta_minutes} मिनट।`)
    : pick(l, "Your cart is empty. What would you like to eat?", "Aapka cart khali hai. Kya khaana chahenge?", "आपका कार्ट खाली है। क्या खाना चाहेंगे?"),
  order: (l: Lang, o: Output<"track_order">) => {
    const s = {
      PLACED: ["placed, waiting for the restaurant", "place ho gaya, restaurant ke jawab ka intezaar hai", "हो गया है, रेस्टोरेंट के जवाब का इंतज़ार है"], ACCEPTED: ["accepted by the restaurant", "restaurant ne accept kar liya", "रेस्टोरेंट ने स्वीकार कर लिया"],
      PREPARING: ["being prepared", "ban raha hai", "बन रहा है"], OUT_FOR_DELIVERY: ["out for delivery", "raaste mein hai", "रास्ते में है"], DELIVERED: ["delivered. Enjoy", "deliver ho gaya. Enjoy", "पहुँच गया। आनंद लें"], CANCELLED: ["cancelled", "cancel ho gaya", "कैंसल हो गया"],
    }[o.status];
    const left = o.minutes_remaining ? pick(l, `, about ${o.minutes_remaining} minutes left`, `, lagbhag ${o.minutes_remaining} minute baaki`, `, लगभग ${o.minutes_remaining} मिनट बाकी`) : "";
    return pick(l, `Your ${o.restaurant.name} order is ${s[0]}${left}.`, `${o.restaurant.name} wala order ${s[1]}${left}.`, `${o.restaurant.name} वाला ऑर्डर ${s[2]}${left}।`);
  },
  twoOfWhat: (l: Lang, n: number) => pick(l, `Your cart is empty, so I'm not sure what to make ${n}. Which dish would you like?`, `Cart khali hai. ${n} kiska karna hai? Kaunsi dish chahiye?`, `कार्ट खाली है। ${n} किसका करना है? कौन सी डिश चाहिए?`),
  whichItem: (l: Lang, c: Cart, n?: number) => pick(l, `Which one${n ? ` should be ${n}` : ""}: ${c.items.map((i) => i.name).join(" or ")}?`, `Kaunsa${n ? ` ${n} karna hai` : ""}: ${c.items.map((i) => i.name).join(" ya ")}?`, `कौन सा${n ? ` ${n} करना है` : ""}: ${c.items.map((i) => i.name).join(" या ")}?`),
  whatKind: (l: Lang) => pick(l, "Happy to help! What are you in the mood for: something spicy, something light, or a dessert?", "Zaroor! Kya mann hai: kuch teekha, kuch halka, ya kuch meetha?", "ज़रूर! क्या मन है: कुछ तीखा, कुछ हल्का, या कुछ मीठा?"),
  /** Written by code because a model tends to offer dishes that no search returned. */
  noMatch: (l: Lang, r: Output<"search_restaurants">) => {
    const miss: Record<string, [string, string, string]> = {
      text: ["a different dish", "alag dish", "अलग डिश"], cuisine: ["another cuisine", "doosra cuisine", "दूसरा कुज़ीन"], price: ["over the price limit", "budget se upar", "बजट से ऊपर"], eta: ["slower", "thoda late", "थोड़ा देर से"],
      spice: ["a different spice level", "teekhapan alag", "तीखापन अलग"], rating: ["a lower-rated restaurant", "rating kam", "रेटिंग कम"], several: ["not quite what you asked", "thoda alag", "थोड़ा अलग"],
    };
    const options = r.closest.slice(0, 2).map((d) => `${d.name} · ${d.restaurant_name} (₹${d.price}, ${d.eta_minutes} min, ${miss[d.misses][l === "en" ? 0 : l === "hi" ? 2 : 1]})`);
    const why = r.hidden_by_diet_or_allergens
      ? pick(l, "What matches isn't safe for your diet or allergies, so I left it out.", "Jo mila woh aapki diet ya allergy ke liye theek nahi, isliye hata diya.", "जो मिला वह आपकी डाइट या एलर्जी के लिए ठीक नहीं, इसलिए हटा दिया।")
      : pick(l, "I couldn't find an exact match that's open near you.", "Bilkul waisa kuch abhi nahi mila.", "बिल्कुल वैसा कुछ अभी नहीं मिला।");
    if (!options.length) return `${why} ${pick(l, "Would you like something else?", "Kuch aur dekhein?", "कुछ और देखें?")}`;
    return `${why} ${pick(l, "Closest", "Sabse kareeb", "सबसे क़रीब")}: ${options.join(pick(l, " or ", " ya ", " या "))}. ${pick(l, options.length > 1 ? "Would you like one of these?" : "Would you like that?", "Inme se kuch chalega?", "इनमें से कुछ चलेगा?")}`;
  },
  noted: (l: Lang, list: string[]) => pick(l, `Noted: ${list.join(", ")}. `, `Note kar liya: ${list.join(", ")}. `, `नोट कर लिया: ${list.join(", ")}। `),
  busy: (l: Lang) => pick(l, "I'm getting a lot of requests right now. Nothing was ordered. Please try again in a minute.", "Abhi bahut requests aa rahi hain. Kuch order nahi hua. Ek minute baad phir try karein.", "अभी बहुत अनुरोध आ रहे हैं। कुछ ऑर्डर नहीं हुआ। एक मिनट बाद फिर कोशिश करें।"),
  failed: (l: Lang) => pick(l, "Sorry, I couldn't finish that. Nothing was ordered. Please try again.", "Sorry, yeh nahi ho paya. Kuch order nahi hua. Phir se try karein.", "माफ़ कीजिए, यह नहीं हो पाया। कुछ ऑर्डर नहीं हुआ। फिर कोशिश करें।"),
};

const ERRORS: Record<string, [string, string, string]> = {
  ALLERGEN_BLOCKED: ["I can't add that: it contains something you're allergic to.", "Yeh nahi le sakte: isme aapki allergy wali cheez hai.", "यह नहीं ले सकते: इसमें आपकी एलर्जी वाली चीज़ है।"],
  DIET_BLOCKED: ["I can't add that: it doesn't fit your diet.", "Yeh aapki diet ke hisaab se nahi hai.", "यह आपकी डाइट के हिसाब से नहीं है।"],
  RESTAURANT_CLOSED: ["That restaurant is closed right now.", "Woh restaurant abhi band hai.", "वह रेस्टोरेंट अभी बंद है।"],
  CANNOT_CANCEL: ["The kitchen has already started or the order is finished, so it can't be cancelled.", "Kitchen ne shuru kar diya hai ya order poora ho gaya, ab cancel nahi ho sakta.", "रसोई शुरू हो चुकी है या ऑर्डर पूरा हो गया, अब कैंसल नहीं हो सकता।"],
  NOT_FOUND: ["I couldn't find an order.", "Koi order nahi mila.", "कोई ऑर्डर नहीं मिला।"],
};
export const errorText = (l: Lang, code: string, message: string) => {
  const e = ERRORS[code];
  return e ? e[l === "en" ? 0 : l === "hi" ? 2 : 1] : message;
};
