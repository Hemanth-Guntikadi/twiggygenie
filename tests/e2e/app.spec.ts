import { expect, type Page, test } from "@playwright/test";

/** These paths need no language model, so they run in CI without an API key. */
async function signUp(page: Page, diet = "veg") {
  await page.goto("/");
  await page.getByLabel("Name", { exact: true }).fill("Asha Rao");
  await page.getByLabel("Email").fill(`e2e-${Date.now()}-${Math.random()}@example.com`);
  await page.getByLabel("Password").fill("long enough password");
  await page.getByLabel("Diet").selectOption(diet);
  await page.getByText("Peanut", { exact: true }).click();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: /in the mood for, Asha/ })).toBeVisible();
}
const say = async (page: Page, text: string) => { await page.getByLabel("Message Genie").fill(text); await page.getByRole("button", { name: "Send" }).click(); };
const addDosa = async (page: Page) => { await expect(await page.request.put("/api/cart", { data: { dish_id: "D0001", quantity: 1 } })).toBeOK(); };

test("sign up, preview, confirm, and watch the order arrive", async ({ page }) => {
  await signUp(page);
  await addDosa(page);
  await say(page, "make it two");
  const card = page.getByRole("region", { name: "Order preview" });
  await expect(card).toContainText("₹686");
  await say(page, "ok");
  await expect(page.getByText(/I want to be sure before ordering/)).toBeVisible();
  expect((await (await page.request.get("/api/orders")).json()).orders).toHaveLength(0);
  await say(page, "yes, order it");
  await expect(page.getByRole("region", { name: "Order status" })).toBeVisible();
  await expect(page.getByText(/^Chaat Hub 1: (Accepted|Preparing|On the way)$/).first()).toBeVisible({ timeout: 20_000 }); // pushed over SSE
  await page.reload();
  await expect(page.getByText("yes, order it", { exact: true })).toBeVisible(); // history survives
});

test("the page has no accessible-name gaps and fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signUp(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const b of await page.getByRole("button").all()) expect(((await b.getAttribute("aria-label")) ?? (await b.innerText())).trim()).not.toBe("");
});

test("tokens made in settings work on /mcp until revoked", async ({ page, request }) => {
  await signUp(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Token name").fill("Cursor");
  await page.getByRole("button", { name: "Create token" }).click();
  const token = await page.locator("code", { hasText: /^twg_/ }).innerText();
  const list = () => request.post("/mcp", { headers: { authorization: `Bearer ${token}` }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
  expect((await (await list()).json()).result.tools).toHaveLength(8);
  await page.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("No tokens yet.")).toBeVisible();
  expect((await list()).status()).toBe(401);
});

test("a friend adds a dish from the shared link", async ({ page, browser }) => {
  await signUp(page);
  await addDosa(page);
  await page.reload();
  await page.getByRole("button", { name: "Order with friends" }).click();
  const url = (await page.getByText(/Friends can add dishes/).innerText()).match(/http\S+/)![0];
  const friend = await (await browser.newContext()).newPage();
  await friend.goto(url);
  await friend.getByLabel("Your name").fill("Ravi");
  await friend.getByRole("button", { name: /^Add / }).nth(3).click();
  await expect(friend.getByText("· Ravi")).toBeVisible();
});

/** A stand-in for the browser's speech engine: the test decides what was "heard" and records what is spoken. */
const fakeSpeech = () => {
  const w = window as any;
  w.spoken = []; w.overlap = false;
  let listening = false;
  w.SpeechRecognition = w.webkitSpeechRecognition = class {
    start() { listening = true; if (w.speechSynthesis.speaking) w.overlap = true; w.hear = (text: string, confidence = 0.9) => { this.onresult?.({ results: [Object.assign([{ transcript: text, confidence }], { isFinal: true })] }); this.end(); }; w.deny = () => { this.onerror?.({ error: "not-allowed" }); this.end(); }; }
    abort() { this.end(); }
    end() { if (listening) { listening = false; this.onend?.(); } }
    onresult: any; onerror: any; onend: any;
  };
  Object.defineProperty(w, "SpeechSynthesisUtterance", { value: class { constructor(public text: string) {} } });
  Object.defineProperty(w, "speechSynthesis", { value: { speaking: false, getVoices: () => [], cancel() { this.speaking = false; }, speak(u: any) { if (listening) w.overlap = true; this.speaking = true; w.spoken.push(u.text); setTimeout(() => { this.speaking = false; u.onend?.(); }, 100); } } });
};
const hear = async (page: Page, text: string, confidence?: number) => {
  await expect(page.getByText("Listening…")).toBeVisible();
  await page.evaluate(([t, c]) => (window as any).hear(t, c), [text, confidence] as const);
};

test("orders hands-free by voice and never on an unclear yes", async ({ page }) => {
  await page.addInitScript(fakeSpeech);
  await signUp(page);
  await addDosa(page);
  await page.getByLabel("Hands-free").check();
  await hear(page, "do kar do");
  await expect(page.getByText(/Order kar doon\?/).first()).toBeVisible();
  await hear(page, "haan", 0.2);
  await expect(page.getByText(/pakka karna hai/)).toBeVisible();
  expect((await (await page.request.get("/api/orders")).json()).orders).toHaveLength(0);
  await hear(page, "haan, order kar do");
  await expect(page.getByText(/^Ho gaya!/)).toBeVisible();
  const { spoken, overlap } = await page.evaluate(() => ({ spoken: (window as any).spoken as string[], overlap: (window as any).overlap }));
  expect(spoken[0]).toContain("686 rupees");
  expect(overlap).toBe(false); // the mic is never on while Genie speaks
  await hear(page, "stop");
  await expect(page.getByLabel("Hands-free")).not.toBeChecked();
});

test("a denied microphone leaves typing available", async ({ page }) => {
  await page.addInitScript(fakeSpeech);
  await signUp(page);
  await page.getByRole("button", { name: "Speak your order" }).click();
  await page.evaluate(() => (window as any).deny());
  await expect(page.getByText(/Microphone access is off/)).toBeVisible();
  await say(page, "what's in my cart");
  await expect(page.getByText(/Your cart is empty/)).toBeVisible();
});
