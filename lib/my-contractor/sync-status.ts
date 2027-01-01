import type { SyncPullResult, SyncPushResult } from "@/lib/my-contractor/sync";

export type WorkspaceSyncStatus = "idle" | "syncing" | "synced" | "local_only" | "error";

/** Pull is synced only when the cloud workspace was actually read or written. */
export function syncStatusFromPull(result: SyncPullResult): WorkspaceSyncStatus {
  if (result === "error") return "error";
  if (result === "skipped" || result === "kept_local") return "local_only";
  if (result === "applied_remote" || result === "pushed_local" || result === "empty") return "synced";
  return "local_only";
}

/** Push is synced only after the write confirms. */
export function syncStatusFromPush(result: SyncPushResult): WorkspaceSyncStatus {
  if (result === "ok") return "synced";
  if (result === "error") return "error";
  return "local_only";
}

export function workspaceStorageCopy(status: WorkspaceSyncStatus, signedIn: boolean): string {
  if (!signedIn) return "Saved on this device only.";
  if (status === "syncing") return "Saving to your account…";
  if (status === "synced") return "Saved to your account.";
  if (status === "error") return "Saved on this device only. Account sync did not complete.";
  return "Saved on this device only.";
}
