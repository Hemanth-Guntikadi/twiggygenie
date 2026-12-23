/**
 * The only source of "now" for business rules. Tests call setClock(); the eval server sets CLOCK_START,
 * an ISO time from which the clock ticks normally, so results do not depend on when the run happens.
 */
let clock: (() => Date) | null = null;
const bootedAt = Date.now();

export function now(): Date {
  if (clock) return clock();
  const start = process.env.CLOCK_START;
  if (start) return new Date(new Date(start).getTime() + (Date.now() - bootedAt));
  return new Date();
}

export function setClock(fn: (() => Date) | null) {
  clock = fn;
}
