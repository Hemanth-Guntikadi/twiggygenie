/** Pure helpers for voice, kept apart from the browser APIs so they can be unit tested. */

export function speechText(text: string, lang: "en" | "hinglish" | "hi"): string {
  const rupees = lang === "hi" ? "रुपये" : "rupees";
  const s = text.replace(/₹\s?(\d+(?:,\d+)*)/g, `$1 ${rupees}`).replace(/ × /g, " ").replace(/\((Regular|Large|Combo|Special)\)/g, "$1").replace(/[*_#`|]/g, " ").replace(/\s+/g, " ").trim();
  if (s.length <= 260) return s;
  // Long answers are shortened to whole sentences; the final question is always kept.
  const parts = s.match(/[^.!?।]+[.!?।]+/g) ?? [s];
  const last = parts.length > 1 ? parts.at(-1)! : "";
  let out = "";
  for (const p of parts.slice(0, last ? -1 : undefined)) { if ((out + p + last).length > 260) break; out += p; }
  return (out + last).trim() || s.slice(0, 260);
}

/** Commands about the voice itself never reach the agent. */
export function localCommand(text: string): "stop" | "repeat" | null {
  const s = text.toLowerCase().replace(/[^\p{L}\p{M} ]/gu, "").trim();
  if (/^(stop|stop it|stop talking|quiet|be quiet|chup|chup raho|bas|bas karo|रुको|बस|चुप)$/.test(s)) return "stop";
  if (/^(repeat|repeat that|say that again|say it again|again|phir se bolo|phir se|dobara bolo|dobara|फिर से बोलो|फिर से|दोबारा)$/.test(s)) return "repeat";
  return null;
}

export type VoiceLike = { lang: string; name: string; localService?: boolean };
export function pickVoice<V extends VoiceLike>(voices: V[], lang: "en" | "hinglish" | "hi"): V | null {
  const norm = (v: V) => v.lang.replace("_", "-").toLowerCase();
  for (const want of lang === "hi" ? ["hi-in", "hi"] : ["en-in", "hi-in", "en-gb", "en"]) {
    const v = voices.find((x) => norm(x) === want) ?? voices.find((x) => norm(x).startsWith(want));
    if (v) return v;
  }
  return null;
}

/** 16-bit mono WAV. Browsers record WebM or MP4, which Gemini does not list as accepted audio. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Uint8Array(buf);
}
