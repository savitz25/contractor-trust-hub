import {
  ACCOUNT_PLAN_RELEASE_COOKIE,
  ACCOUNT_PLAN_RELEASE_ID_KEY,
} from "@/lib/my-contractor/account-plan-release-cookie";
import {
  activeAccountPartition,
  clearAccountPartition,
  isOpaqueAccountId,
  rememberAccountPartition,
} from "@/lib/my-contractor/device-partition";
import {
  bumpAccountEpoch,
  markIdentityCheckFinished,
  markIdentityCheckPending,
} from "@/lib/my-contractor/plan-owner";
import { flushPendingAccountWrites, setMyContractorStorageIdentity } from "@/lib/my-contractor/storage";
import { blockMyContractorCloudPushUntilEdit, cancelMyContractorCloudPush } from "@/lib/my-contractor/sync";

export { markIdentityCheckFinished, markIdentityCheckPending };

/** Sign-out, expiry, and account change all come through here. */
export function handleContractorAuthIdentity(nextAccountId: string | null): {
  mode: "guest" | "signed_in";
  seededFromGuest: boolean;
} {
  const previous = activeAccountPartition();
  const next = isOpaqueAccountId(nextAccountId) ? nextAccountId : null;
  const result = setMyContractorStorageIdentity(next);
  if (previous !== next) {
    cancelMyContractorCloudPush();
    bumpAccountEpoch();
  }
  rememberAccountPartition(next);
  markIdentityCheckFinished();
  flushPendingAccountWrites(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("cth-my-contractor-store"));
    window.dispatchEvent(new Event("cth-saved-change"));
  }
  return result;
}

export function applyExternalAuthStorageEvent(
  key: string | null,
  newValue: string | null,
): boolean {
  if (!key || newValue) return false;
  if (!key.startsWith("sb-") || !key.includes("auth")) return false;
  handleContractorAuthIdentity(null);
  return true;
}

export function applyServerAccountPlanRelease(
  cookieHeader: string,
  clearCookie: () => void,
): boolean {
  const marker = `${ACCOUNT_PLAN_RELEASE_COOKIE}=1`;
  const present = cookieHeader.split(";").some((part) => part.trim() === marker);
  if (!present) return false;
  clearCookie();
  return true;
}

export function rememberReleasedAccount(accountId: string): void {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(ACCOUNT_PLAN_RELEASE_ID_KEY, accountId);
  } catch {
    // The cookie still wakes other tabs.
  }
}

export function releasedAccountMatchesActive(): boolean {
  if (typeof localStorage === "undefined") return true;
  try {
    const id = localStorage.getItem(ACCOUNT_PLAN_RELEASE_ID_KEY);
    if (!isOpaqueAccountId(id)) return true;
    return id === activeAccountPartition();
  } catch {
    return false;
  }
}

export function clearReleasedAccountMarker(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(ACCOUNT_PLAN_RELEASE_ID_KEY);
  } catch {
    // ignore
  }
}

export function releaseAccountPartition(accountId: string): void {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return;
  clearAccountPartition(localStorage, accountId);
  blockMyContractorCloudPushUntilEdit();
  bumpAccountEpoch();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("cth-my-contractor-store"));
  }
}
