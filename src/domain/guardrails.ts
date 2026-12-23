export type Diet = "veg" | "eggetarian" | "nonveg" | "jain";
export type VegType = "veg" | "egg" | "nonveg";
export type DishFacts = { name: string; vegType: VegType; jainFriendly: boolean; allergens: string[]; allergensKnown: boolean };

/** Allergens the dataset labels. "fish" is not among them although it sells fish, hence NAME_HINTS. */
export const LABELLED = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

const SYNONYMS: Record<string, string[]> = {
  peanut: ["peanut", "groundnut", "moongphali", "mungfali", "moongfali", "mungphali", "singdana", "shengdana"],
  tree_nut: ["tree nut", "treenut", "nut", "cashew", "kaju", "almond", "badam", "walnut", "akhrot", "pistachio", "pista", "hazelnut", "dry fruit"],
  dairy: ["dairy", "milk", "doodh", "paneer", "cheese", "butter", "makhan", "ghee", "curd", "dahi", "yogurt", "yoghurt", "cream", "malai", "lactose", "khoya"],
  gluten: ["gluten", "wheat", "maida", "atta", "gehu", "gehun", "barley", "rye", "sooji", "suji", "rava", "celiac", "coeliac"],
  soy: ["soy", "soya", "soybean", "soyabean", "tofu"],
  egg: ["egg", "anda", "ande"],
  shellfish: ["shellfish", "prawn", "shrimp", "crab", "lobster", "jhinga", "crustacean"],
  fish: ["fish", "machli", "machhli", "macchi"],
  sesame: ["sesame", "til", "gingelly"],
  mustard: ["mustard", "sarson", "rai"],
};
const LOOKUP = new Map(Object.entries(SYNONYMS).flatMap(([k, v]) => v.map((s) => [s, k] as const)));

/** "Groundnuts" -> ["peanut"], "nuts" -> peanut and tree_nut, "seafood" -> fish and shellfish. Unknown words are kept. */
export function normalizeAllergen(input: string): string[] {
  const s = input.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").replace(/ (allergy|allergies|products?|free)$/, "");
  if (!s || ["none", "no", "nil", "na", "n/a"].includes(s)) return [];
  if (s === "nuts" || s === "nut" || s === "any nuts") return ["peanut", "tree_nut"];
  if (s === "seafood" || s === "sea food") return ["fish", "shellfish"];
  const hit = LOOKUP.get(s) ?? LOOKUP.get(s.replace(/s$/, "")) ?? LOOKUP.get(s.replace(/es$/, ""));
  return [hit ?? s.replace(/ /g, "_")];
}
export const normalizeAllergens = (list: string[]) => [...new Set(list.flatMap(normalizeAllergen))].sort();

/** What a dish's own name says it contains. Used to catch labels that are missing or contradict the name. */
const NAME_HINTS: [string, RegExp][] = [
  ["peanut", /\b(peanuts?|groundnuts?|chikki|kung pao|dabeli)\b/i],
  ["tree_nut", /\b(cashews?|kaju|almonds?|badam|pista|pistachio|walnuts?)\b/i],
  ["dairy", /\b(paneer|cheese|butter|makhani|malai|rasmalai|custard|kheer|lassi|dahi|raita|curd|cream|gulab jamun|milk|ghee)\b/i],
  ["gluten", /\b(naan|roti|paratha|bhature|pav|puri|noodles|upma|rava|brownie|cake|bread|roll|dabeli|kulcha|samosa|burger|pizza|pasta)\b/i],
  ["soy", /\b(soya?|tofu|manchurian|schezwan|hakka|kung pao)\b/i],
  ["egg", /\b(eggs?|anda|omelette?)\b/i],
  ["shellfish", /\b(prawns?|shrimps?|crabs?|lobsters?|jhinga)\b/i],
  ["fish", /\b(fish|surmai|pomfret|rohu|machli|bangda)\b/i],
];
const NONVEG_NAME = /\b(chicken|mutton|lamb|fish|prawns?|shrimps?|crabs?|keema|rogan josh|beef|pork|gosht)\b/i;
const EGG_NAME = /\b(eggs?|anda|omelette?)\b/i;

export function dishAllergens(d: DishFacts): string[] {
  return [...new Set([...d.allergens, ...NAME_HINTS.filter(([, re]) => re.test(d.name)).map(([a]) => a)])].sort();
}

export function allergenConflicts(d: DishFacts, userAllergens: string[]): string[] {
  if (!userAllergens.length) return [];
  if (!d.allergensKnown) return userAllergens;
  const has = dishAllergens(d);
  const name = d.name.toLowerCase();
  return userAllergens.filter((a) => has.includes(a) || name.includes(a.replace(/_/g, " ")));
}

/** Allergens nobody labels in this catalogue: we can only check them by dish name, so previews warn about them. */
export const unlabelledAllergens = (userAllergens: string[]) => userAllergens.filter((a) => !LABELLED.includes(a));

export function effectiveVegType(d: DishFacts): VegType {
  if (d.vegType === "nonveg" || NONVEG_NAME.test(d.name)) return "nonveg";
  if (d.vegType === "egg" || EGG_NAME.test(d.name)) return "egg";
  return "veg";
}

export function dietAllows(diet: Diet, d: DishFacts): boolean {
  const t = effectiveVegType(d);
  switch (diet) {
    case "nonveg": return true;
    case "eggetarian": return t !== "nonveg";
    case "veg": return t === "veg";
    case "jain": return t === "veg" && d.jainFriendly;
  }
}

/** Every diet that must hold: a stated diet is added to the profile's, so it can only tighten. */
export const dietsAllow = (diets: Diet[], d: DishFacts) => diets.every((x) => dietAllows(x, d));
