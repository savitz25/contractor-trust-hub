/**
 * Device research is split by an opaque account id.
 * Guest research stays on the existing Contractor keys.
 * Signed-in research stays on `{guestKey}:user:{userId}`.
 * An email is rejected. Sign-out hides the account key and does not delete guest research.
 */

import {
  PASSPORT_GUEST_KEY,
  PROJECTS_GUEST_KEY,
  SAVED_GUEST_KEY,
  WORKSPACE_GUEST_KEY,
  passportUserStoreKey,
  projectsUserStoreKey,
  savedUserStoreKey,
  workspaceUserStoreKey,
} from "@/lib/my-contractor/types";

export const ACTIVE_PARTITION_KEY = "cth-active-account-partition";
export const GUEST_PARTITION = "guest";
export const IMPORT_ATTEMPT_KEY = "cth:my-contractor:import-attempts:v1";

export const CLASS_G_STORAGE_KEYS = [
  SAVED_GUEST_KEY,
  PROJECTS_GUEST_KEY,
  WORKSPACE_GUEST_KEY,
  PASSPORT_GUEST_KEY,
] as const;

const OPAQUE_ACCOUNT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isOpaqueAccountId(value: string | null | undefined): value is string {
  return typeof value === "string" && OPAQUE_ACCOUNT_ID.test(value) && !value.includes("@");
}

export function accountSavedKey(accountId: string): string {
  if (!isOpaqueAccountId(accountId)) throw new Error("partition_rejected");
  return savedUserStoreKey(accountId);
}

export function accountProjectsKey(accountId: string): string {
  if (!isOpaqueAccountId(accountId)) throw new Error("partition_rejected");
  return projectsUserStoreKey(accountId);
}

export function accountWorkspaceKey(accountId: string): string {
  if (!isOpaqueAccountId(accountId)) throw new Error("partition_rejected");
  return workspaceUserStoreKey(accountId);
}

export function accountPassportKey(accountId: string): string {
  if (!isOpaqueAccountId(accountId)) throw new Error("partition_rejected");
  return passportUserStoreKey(accountId);
}

export function controlStorageKey(base: string, accountId: string): string {
  if (!isOpaqueAccountId(accountId)) throw new Error("partition_rejected");
  if (base.includes("@")) throw new Error("partition_rejected");
  return `${base}:user:${accountId}`;
}

export function rememberAccountPartition(userId: string | null): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    if (isOpaqueAccountId(userId)) sessionStorage.setItem(ACTIVE_PARTITION_KEY, userId);
    else sessionStorage.removeItem(ACTIVE_PARTITION_KEY);
  } catch {
    // Session storage can be blocked. Account rows then stay unread.
  }
}

export function activeAccountPartition(): string | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(ACTIVE_PARTITION_KEY);
    return isOpaqueAccountId(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function clearAccountPartition(
  storage: { removeItem: (key: string) => void },
  accountId: string,
): void {
  if (!isOpaqueAccountId(accountId)) throw new Error("partition_rejected");
  storage.removeItem(accountSavedKey(accountId));
  storage.removeItem(accountProjectsKey(accountId));
  storage.removeItem(accountWorkspaceKey(accountId));
  storage.removeItem(accountPassportKey(accountId));
  storage.removeItem(`cth:my-contractor:v1:user:${accountId}:updatedAt`);
  storage.removeItem(controlStorageKey(IMPORT_ATTEMPT_KEY, accountId));
}

export function readAccountScopedItem(base: string, accountId: string): string | null {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(controlStorageKey(base, accountId));
  } catch {
    return null;
  }
}

export function writeAccountScopedItem(base: string, accountId: string, value: string): void {
  if (!isOpaqueAccountId(accountId)) throw new Error("partition_rejected");
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(controlStorageKey(base, accountId), value);
}

export function activeSavedKey(): string {
  const account = activeAccountPartition();
  return account ? accountSavedKey(account) : SAVED_GUEST_KEY;
}

export function activeProjectsKey(): string {
  const account = activeAccountPartition();
  return account ? accountProjectsKey(account) : PROJECTS_GUEST_KEY;
}

export function activeWorkspaceKey(): string {
  const account = activeAccountPartition();
  return account ? accountWorkspaceKey(account) : WORKSPACE_GUEST_KEY;
}

export function activePassportKey(): string {
  const account = activeAccountPartition();
  return account ? accountPassportKey(account) : PASSPORT_GUEST_KEY;
}
