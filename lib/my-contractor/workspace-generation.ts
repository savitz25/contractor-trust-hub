import { isOpaqueAccountId } from "@/lib/my-contractor/device-partition";

export function workspaceGenerationKey(accountId: string): string {
  return `cth-contractor-workspace-generation:user:${accountId}`;
}

export function workspaceDeletedKey(accountId: string): string {
  return `cth-contractor-workspace-deleted:user:${accountId}`;
}

export function readWorkspaceGeneration(accountId: string): number {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return 0;
  try {
    const raw = localStorage.getItem(workspaceGenerationKey(accountId));
    const value = raw == null ? 0 : Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
}

export function writeWorkspaceGeneration(accountId: string, generation: number): void {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(workspaceGenerationKey(accountId), String(generation));
  } catch {
    // A later pull can record the generation again.
  }
}

export function workspaceDeletionSeen(accountId: string): boolean {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(workspaceDeletedKey(accountId)) === "1";
  } catch {
    return false;
  }
}

export function markWorkspaceDeletionSeen(accountId: string, generation: number): void {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return;
  writeWorkspaceGeneration(accountId, generation);
  try {
    localStorage.setItem(workspaceDeletedKey(accountId), "1");
  } catch {
    // The next pull still sees the server tombstone.
  }
}

export function clearWorkspaceDeletionSeen(accountId: string): void {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(workspaceDeletedKey(accountId));
  } catch {
    // ignore
  }
}
