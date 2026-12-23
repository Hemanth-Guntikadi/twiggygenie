function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number, got "${raw}"`);
  return n;
}

/** Read lazily so tests and scripts can set the environment first. */
export const config = {
  get travelSpeedKmph() { return int("TRAVEL_SPEED_KMPH", 30) || 30; },
  /** The dataset defines no fees, so both default to zero. */
  get deliveryFee() { return Math.round(int("DELIVERY_FEE", 0)); },
  get taxPercent() { return int("TAX_PERCENT", 0); },
  get confirmationTtlMs() { return int("CONFIRMATION_TTL_SECONDS", 300) * 1000; },
  get highValueLimit() { return int("HIGH_VALUE_LIMIT", 2000); },
  /** 1 = real time; 6 = a 30 minute delivery finishes in 5 minutes. */
  get simulatorSpeed() { return int("SIMULATOR_SPEED", 6) || 1; },
  /** is_open=false always closes a restaurant. This also applies its open_hours. */
  get enforceOpenHours() { return process.env.ENFORCE_OPEN_HOURS !== "false"; },
  get geminiModel() { return process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"; },
};
