import { newProjectId } from "./build-project";
import { normalizeProjectCreateIdempotencyKey } from "./idempotency";

export const PROJECT_CREATE_TTL_MS = 10 * 60 * 1000;
export const PROJECT_CREATE_MAX_ENTRIES = 500;

type StoredCreate = {
  projectId: string;
  expiresAt: number;
};

const creates = new Map<string, StoredCreate>();

function storeKey(userId: string, idempotencyKey: string): string {
  return `${userId}\0${idempotencyKey}`;
}

function evictExpired(now: number): void {
  for (const [key, entry] of creates) {
    if (entry.expiresAt <= now) creates.delete(key);
  }
}

function evictOverflow(maxEntries: number): void {
  while (creates.size > maxEntries) {
    const oldest = creates.keys().next().value;
    if (oldest === undefined) break;
    creates.delete(oldest);
  }
}

export function resetServerProjectCreates(): void {
  creates.clear();
}

export function serverProjectCreateCount(): number {
  return creates.size;
}

export function createSignedInProjectId(input: {
  userId: string;
  idempotencyKey: unknown;
  now?: number;
  ttlMs?: number;
  maxEntries?: number;
}):
  | { ok: true; projectId: string; replayed: boolean }
  | { ok: false; error: "idempotency_key_required" | "sign_in_required" } {
  if (!input.userId) return { ok: false, error: "sign_in_required" };
  const idempotencyKey = normalizeProjectCreateIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey) return { ok: false, error: "idempotency_key_required" };

  const now = input.now ?? Date.now();
  const ttlMs = input.ttlMs ?? PROJECT_CREATE_TTL_MS;
  const maxEntries = input.maxEntries ?? PROJECT_CREATE_MAX_ENTRIES;
  evictExpired(now);

  const key = storeKey(input.userId, idempotencyKey);
  const existing = creates.get(key);
  if (existing && existing.expiresAt > now) {
    creates.delete(key);
    creates.set(key, existing);
    return { ok: true, projectId: existing.projectId, replayed: true };
  }

  const projectId = newProjectId();
  creates.set(key, { projectId, expiresAt: now + ttlMs });
  evictOverflow(maxEntries);
  return { ok: true, projectId, replayed: false };
}
