export const ERROR_CODES = [
  "ALLERGEN_BLOCKED", "DIET_BLOCKED", "RESTAURANT_CLOSED", "OVER_BUDGET", "ETA_EXCEEDED",
  "CONFIRMATION_INVALID", "CONFIRMATION_EXPIRED", "CART_CHANGED", "HIGH_VALUE_CONFIRMATION_REQUIRED",
  "CART_RESTAURANT_CONFLICT", "CART_EMPTY", "OUT_OF_DELIVERY_AREA", "NOT_FOUND", "CANNOT_CANCEL",
  "INVALID_INPUT", "UNAUTHORIZED", "CONFLICT", "RATE_LIMITED", "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

const STATUS: Partial<Record<ErrorCode, number>> = {
  NOT_FOUND: 404, UNAUTHORIZED: 401, INVALID_INPUT: 400, RATE_LIMITED: 429, INTERNAL: 500,
};

/** A business-rule failure with a stable code, shared by the REST API and the MCP tools. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly nextStep: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
  get status() { return STATUS[this.code] ?? 409; }
  toJSON() {
    return { error: { code: this.code, message: this.message, next_step: this.nextStep, ...(Object.keys(this.details).length ? { details: this.details } : {}) } };
  }
}
