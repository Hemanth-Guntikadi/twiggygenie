import { expect, it } from "vitest";
import { encodeWav, localCommand, pickVoice, speechText } from "@/voice/logic";

it("speaks amounts as words and shortens long answers but keeps the question", () => {
  expect(speechText("2 × Masala Dosa (Large). Total ₹1,686, soon. Shall I order?", "en")).toBe("2 Masala Dosa Large. Total 1,686 rupees, soon. Shall I order?");
  const long = speechText(`${"This is a sentence about a dish. ".repeat(20)}Shall I order?`, "en");
  expect(long.length).toBeLessThanOrEqual(260);
  expect(long).toMatch(/Shall I order\?$/);
});
it("handles stop and repeat locally, and nothing else", () => {
  expect(["Stop.", "chup", "repeat that", "phir se bolo", "cancel my order", "stop my order", "yes"].map(localCommand)).toEqual(["stop", "stop", "repeat", "repeat", null, null, null]);
});
it("prefers Indian voices", () => {
  const v = ["en-US", "hi_IN", "en-GB", "en-IN"].map((lang) => ({ lang, name: lang }));
  expect([pickVoice(v, "en")?.lang, pickVoice(v, "hi")?.lang, pickVoice(v.slice(0, 1), "en")?.lang, pickVoice([], "en")]).toEqual(["en-IN", "hi_IN", "en-US", null]);
});
it("writes a valid WAV header", () => {
  const w = encodeWav(new Float32Array([0, 1, -1]), 16_000);
  expect(w.length).toBe(50);
  expect(String.fromCharCode(...w.slice(0, 4), ...w.slice(8, 12))).toBe("RIFFWAVE");
  expect(new DataView(w.buffer).getInt16(46, true)).toBe(32767);
});
