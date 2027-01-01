/**
 * Who this tab's workspace belongs to.
 * A missing label is an unknown owner. It is not guest research.
 */

import { activeAccountPartition, isOpaqueAccountId } from "@/lib/my-contractor/device-partition";

export const IDENTITY_PENDING_KEY = "cth-contractor-identity-pending";
export const IDENTITY_CHECKED_KEY = "cth-contractor-identity-checked";
export const ACCOUNT_EPOCH_KEY = "cth-contractor-account-epoch";

export type PlanOwnerLabel = "guest" | string;

export function normalizePlanOwner(value: unknown): PlanOwnerLabel | undefined {
  if (value === "guest") return "guest";
  if (typeof value === "string" && isOpaqueAccountId(value)) return value;
  return undefined;
}

export function markIdentityCheckPending(): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(IDENTITY_PENDING_KEY, "1");
  } catch {
    // The next save stays unlabelled until a later check can record itself.
  }
}

export function markIdentityCheckFinished(): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(IDENTITY_CHECKED_KEY, "1");
    sessionStorage.removeItem(IDENTITY_PENDING_KEY);
  } catch {
    // ignore
  }
}

export function readAccountEpoch(): string {
  if (typeof sessionStorage === "undefined") return "0";
  try {
    return sessionStorage.getItem(ACCOUNT_EPOCH_KEY) || "0";
  } catch {
    return "0";
  }
}

export function bumpAccountEpoch(): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    const next = String((Number(readAccountEpoch()) || 0) + 1);
    sessionStorage.setItem(ACCOUNT_EPOCH_KEY, next);
  } catch {
    // ignore
  }
}

export function staleAccountWrite(owner: unknown): boolean {
  const label = normalizePlanOwner(owner);
  if (!label || label === "guest") return false;
  return label !== activeAccountPartition();
}

export function identityCheckFinished(): boolean {
  if (typeof sessionStorage === "undefined") return false;
  try {
    return sessionStorage.getItem(IDENTITY_CHECKED_KEY) === "1";
  } catch {
    return false;
  }
}

export function identityCheckPending(): boolean {
  if (typeof sessionStorage === "undefined") return false;
  try {
    return (
      sessionStorage.getItem(IDENTITY_PENDING_KEY) === "1" &&
      sessionStorage.getItem(IDENTITY_CHECKED_KEY) !== "1"
    );
  } catch {
    return false;
  }
}
