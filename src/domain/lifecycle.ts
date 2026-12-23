import { config } from "@/lib/config";

export const FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type Status = (typeof FLOW)[number] | "CANCELLED";
export type Schedule = { placedAt: Date; acceptedAt: Date; preparingAt: Date; outForDeliveryAt: Date; deliveredAt: Date; cancelledAt: Date | null };

const ACCEPT_AFTER_MIN = 1;
const PREPARE_AFTER_MIN = 5;

/** The whole timeline is fixed when the order is placed, so status survives restarts and speed changes. */
export function buildSchedule(placedAt: Date, prepMinutes: number, etaMinutes: number): Omit<Schedule, "cancelledAt"> {
  const at = (min: number) => new Date(placedAt.getTime() + (min * 60_000) / config.simulatorSpeed);
  const out = Math.max(prepMinutes, PREPARE_AFTER_MIN + 1);
  return { placedAt, acceptedAt: at(ACCEPT_AFTER_MIN), preparingAt: at(PREPARE_AFTER_MIN), outForDeliveryAt: at(out), deliveredAt: at(Math.max(etaMinutes, out + 1)) };
}

/** Everything that has happened by `now`, in order. The last entry is the current status. */
export function timeline(s: Schedule, now: Date): { status: Status; at: Date }[] {
  const steps: { status: Status; at: Date }[] = [
    { status: "PLACED", at: s.placedAt }, { status: "ACCEPTED", at: s.acceptedAt }, { status: "PREPARING", at: s.preparingAt },
    { status: "OUT_FOR_DELIVERY", at: s.outForDeliveryAt }, { status: "DELIVERED", at: s.deliveredAt },
  ];
  const end = s.cancelledAt && s.cancelledAt < now ? s.cancelledAt : now;
  const done = steps.filter((x, i) => i === 0 || x.at <= end);
  return s.cancelledAt ? [...done, { status: "CANCELLED", at: s.cancelledAt }] : done;
}
export const statusAt = (s: Schedule, now: Date): Status => timeline(s, now).at(-1)!.status;

export function canTransition(from: Status, to: Status): boolean {
  if (to === "CANCELLED") return from === "PLACED" || from === "ACCEPTED";
  const i = FLOW.indexOf(from as (typeof FLOW)[number]);
  return i >= 0 && FLOW[i + 1] === to;
}
