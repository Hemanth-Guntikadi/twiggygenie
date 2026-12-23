import { config } from "@/lib/config";

/** Minutes since midnight in India. IST is UTC+5:30 all year. */
export function istMinutes(at: Date): number {
  return Math.floor(at.getTime() / 60_000 + 330) % 1440;
}

export function withinHours(openHours: string, at: Date): boolean {
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(openHours.trim());
  if (!m) return false;
  const [open, close] = [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
  const t = istMinutes(at);
  return open < close ? t >= open && t < close : t >= open || t < close; // the second case runs past midnight
}

export function isOpenAt(r: { isOpen: boolean; openHours: string }, at: Date): boolean {
  return r.isOpen && (!config.enforceOpenHours || withinHours(r.openHours, at));
}
