/**
 * Signed-in research workspace sync.
 * Guest: device localStorage only.
 * Signed-in: user-scoped local cache + optional Supabase workspace blob.
 * Cloud table may be absent — fail soft.
 */

import { cloudTableAbsent, workspaceEligibleForCloud } from "@/lib/my-contractor/account-upload";
import { activeAccountPartition, isOpaqueAccountId } from "@/lib/my-contractor/device-partition";
import { readAccountEpoch } from "@/lib/my-contractor/plan-owner";
import {
  getMyContractorStorageUserId,
  isMyContractorStateEmpty,
  loadState,
  replaceStateFromRemote,
  wipeLocalAccountResearch,
} from "@/lib/my-contractor/storage";
import { WORKSPACE_TABLE, type MyContractorState } from "@/lib/my-contractor/types";
import {
  markWorkspaceDeletionSeen,
  readWorkspaceGeneration,
  workspaceDeletionSeen,
  writeWorkspaceGeneration,
} from "@/lib/my-contractor/workspace-generation";
import { rowIsDeleted } from "@/lib/my-contractor/workspace-tombstone";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export type SyncPullResult =
  | "applied_remote"
  | "kept_local"
  | "pushed_local"
  | "empty"
  | "skipped"
  | "error";

export type SyncPushResult = "ok" | "skipped" | "error";

function asWorkspacePayload(raw: unknown): MyContractorState | null {
  if (!raw || typeof raw !== "object") return null;
  const state = raw as MyContractorState;
  if (!Array.isArray(state.saved) || !state.projectsStore) return null;
  return state;
}

function syncStillBound(userId: string, epoch: string): boolean {
  return (
    getMyContractorStorageUserId() === userId &&
    activeAccountPartition() === userId &&
    readAccountEpoch() === epoch
  );
}

export async function pullMyContractorWorkspace(userId: string): Promise<SyncPullResult> {
  if (!isOpaqueAccountId(userId)) return "skipped";
  if (getMyContractorStorageUserId() !== userId) return "skipped";
  const expectedUserId = userId;
  const epoch = readAccountEpoch();

  const supabase = createBrowserSupabaseClient();
  if (!supabase) return "skipped";

  try {
    const { data, error } = await supabase
      .from(WORKSPACE_TABLE)
      .select("payload, client_updated_at, user_id, deletion_generation, deleted_at")
      .eq("user_id", expectedUserId)
      .maybeSingle();

    if (!syncStillBound(expectedUserId, epoch)) return "skipped";

    if (error) {
      if (cloudTableAbsent(error)) return "skipped";
      return "error";
    }
    if (data?.user_id && data.user_id !== expectedUserId) return "skipped";

    const remoteGeneration =
      typeof data?.deletion_generation === "number" ? data.deletion_generation : 0;
    if (data) writeWorkspaceGeneration(expectedUserId, remoteGeneration);

    if (data && rowIsDeleted(data)) {
      wipeLocalAccountResearch(expectedUserId);
      markWorkspaceDeletionSeen(expectedUserId, remoteGeneration);
      return "empty";
    }

    const local = loadState();
    const localTs = local.updatedAt || "";
    const remotePayload = data ? asWorkspacePayload(data.payload) : null;
    const remoteTs = typeof data?.client_updated_at === "string" ? data.client_updated_at : "";

    if (remotePayload && remoteTs && (!localTs || remoteTs > localTs)) {
      const ok = replaceStateFromRemote(
        expectedUserId,
        { ...remotePayload, owner: expectedUserId, updatedAt: remotePayload.updatedAt || remoteTs },
        remoteTs,
      );
      return ok ? "applied_remote" : "error";
    }

    if (isMyContractorStateEmpty(local) && remotePayload) {
      const ok = replaceStateFromRemote(
        expectedUserId,
        { ...remotePayload, owner: expectedUserId, updatedAt: remotePayload.updatedAt || remoteTs },
        remoteTs || remotePayload.updatedAt,
      );
      return ok ? "applied_remote" : "error";
    }

    if (!isMyContractorStateEmpty(local) && localTs && (!remotePayload || localTs > remoteTs)) {
      if (workspaceDeletionSeen(userId)) return "kept_local";
      if (!workspaceEligibleForCloud(local.owner, userId)) return "kept_local";
      const push = await pushMyContractorWorkspace(userId, local);
      return push === "ok" ? "pushed_local" : push === "skipped" ? "kept_local" : "error";
    }

    if (isMyContractorStateEmpty(local) && !remotePayload) return "empty";
    return "kept_local";
  } catch {
    return "error";
  }
}

const inFlightPushes = new Set<Promise<SyncPushResult>>();

export async function pushMyContractorWorkspace(
  userId: string,
  state?: MyContractorState,
  epoch: string = readAccountEpoch(),
): Promise<SyncPushResult> {
  if (!isOpaqueAccountId(userId)) return "skipped";
  if (
    pushBlockedUntilEdit ||
    deleteInProgress ||
    workspaceDeletionSeen(userId) ||
    !syncStillBound(userId, epoch)
  ) {
    return "skipped";
  }

  const payload = state ?? loadState();
  if (!workspaceEligibleForCloud(payload.owner, userId)) return "skipped";
  const expectedGeneration = readWorkspaceGeneration(userId);

  const run = (async (): Promise<SyncPushResult> => {
    try {
      const { upsertContractorWorkspaceAction } = await import("@/actions/account");
      const result = await upsertContractorWorkspaceAction(userId, payload, expectedGeneration);
      if (!result.ok) {
        if (result.error === "stale_after_delete" || result.error === "recreate_required") {
          return "skipped";
        }
        return result.error === "table_missing" ? "skipped" : "error";
      }
      writeWorkspaceGeneration(userId, result.deletionGeneration);
      return "ok";
    } catch {
      return "error";
    }
  })();
  inFlightPushes.add(run);
  try {
    return await run;
  } finally {
    inFlightPushes.delete(run);
  }
}

export async function recreateMyContractorWorkspace(userId: string): Promise<SyncPushResult> {
  if (!isOpaqueAccountId(userId)) return "skipped";
  if (!syncStillBound(userId, readAccountEpoch())) return "skipped";
  if (!workspaceDeletionSeen(userId)) return "skipped";
  const payload = loadState();
  const expectedGeneration = readWorkspaceGeneration(userId);
  try {
    const { recreateContractorWorkspaceAction } = await import("@/actions/account");
    const result = await recreateContractorWorkspaceAction(userId, payload, expectedGeneration);
    if (!result.ok) return "error";
    writeWorkspaceGeneration(userId, result.deletionGeneration);
    const { clearWorkspaceDeletionSeen } = await import("@/lib/my-contractor/workspace-generation");
    clearWorkspaceDeletionSeen(userId);
    pushBlockedUntilEdit = false;
    return "ok";
  } catch {
    return "error";
  }
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pushBlockedUntilEdit = false;
let deleteInProgress = false;
let pushResultListener: ((result: SyncPushResult) => void) | null = null;

export function registerMyContractorCloudPushResult(
  listener: ((result: SyncPushResult) => void) | null,
): void {
  pushResultListener = listener;
}

export function cancelMyContractorCloudPush(): void {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
}

export function blockMyContractorCloudPushUntilEdit(): void {
  cancelMyContractorCloudPush();
  pushBlockedUntilEdit = true;
}

export async function quiesceMyContractorCloudPushForDelete(): Promise<void> {
  deleteInProgress = true;
  blockMyContractorCloudPushUntilEdit();
  if (inFlightPushes.size > 0) await Promise.all([...inFlightPushes]);
}

export function finishMyContractorCloudPushDelete(): void {
  deleteInProgress = false;
  pushBlockedUntilEdit = true;
}

export function scheduleMyContractorCloudPush(userId: string, state: MyContractorState): void {
  if (!userId || deleteInProgress) return;
  pushBlockedUntilEdit = false;
  const epoch = readAccountEpoch();
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (pushBlockedUntilEdit || deleteInProgress || !syncStillBound(userId, epoch)) {
      pushResultListener?.("skipped");
      return;
    }
    void pushMyContractorWorkspace(userId, state, epoch).then((result) => {
      pushResultListener?.(result);
    });
  }, 800);
}
