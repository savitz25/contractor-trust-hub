/** Client-generated key for one Create protected project attempt. */
export const PROJECT_CREATE_IDEMPOTENCY_HEADER = "idempotency-key";

const KEY = /^[A-Za-z0-9_-]{8,128}$/;

export function normalizeProjectCreateIdempotencyKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim();
  return KEY.test(key) ? key : null;
}

export function newProjectCreateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `create_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}
