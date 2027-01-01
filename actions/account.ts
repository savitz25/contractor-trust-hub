"use server";

import { markAccountPlanRelease } from "@/lib/my-contractor/account-plan-release.server";
import { countsFromWorkspace, type ContractorAccountCounts } from "@/lib/my-contractor/account-activity";
import {
  assertCallerId,
  callerOwnedRows,
  firstExportReadError,
} from "@/lib/my-contractor/account-data";
import { cloudTableAbsent, cloudWriteDecision } from "@/lib/my-contractor/account-upload";
import { WORKSPACE_TABLE, type MyContractorState } from "@/lib/my-contractor/types";
import { isWorkspaceTombstone } from "@/lib/my-contractor/workspace-tombstone";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClientIfConfigured } from "@/lib/supabase/server";
import {
  deleteLinkedConsumerAccount,
  type LinkedDeletionAdmin,
} from "@/lib/my-contractor/linking/linked-account-deletion";

type Denied = {
  ok: false;
  error:
    | "Sign in required"
    | "account_mismatch"
    | "export_read_failed"
    | "delete_failed"
    | "delete_partial"
    | "stale_after_delete"
    | "upsert_failed"
    | "table_missing"
    | "recreate_required";
};

type RpcWrite = {
  accepted?: boolean;
  deletion_generation?: number;
  deleted_at?: string | null;
};

function rpcWrite(data: unknown): RpcWrite {
  if (!data || typeof data !== "object") return {};
  return data as RpcWrite;
}

async function boundSession(
  expectedAccountId?: string | null,
): Promise<{ ok: true; userId: string } | Denied> {
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };
  const { data } = await supabase.auth.getUser();
  let userId: string;
  try {
    userId = assertCallerId(data.user?.id ?? "");
  } catch {
    return { ok: false, error: "Sign in required" };
  }
  const bound = cloudWriteDecision(userId, expectedAccountId);
  if (!bound.ok) {
    return {
      ok: false,
      error: bound.error === "account_mismatch" ? "account_mismatch" : "Sign in required",
    };
  }
  return { ok: true, userId };
}

export async function exportContractorAccountAction(
  expectedAccountId?: string | null,
): Promise<
  { ok: true; cloud: "absent" | "present"; exportedAt: string; workspace: unknown } | Denied
> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };

  const read = await supabase
    .from(WORKSPACE_TABLE)
    .select("*")
    .eq("user_id", session.userId)
    .maybeSingle();

  if (read.error) {
    if (cloudTableAbsent(read.error)) {
      return { ok: true, cloud: "absent", exportedAt: new Date().toISOString(), workspace: null };
    }
    if (firstExportReadError([{ label: "workspace", error: read.error }])) {
      return { ok: false, error: "export_read_failed" };
    }
  }

  const rows = callerOwnedRows(read.data ? [read.data] : [], session.userId);
  return {
    ok: true,
    cloud: "present",
    exportedAt: new Date().toISOString(),
    workspace: rows[0] ?? null,
  };
}

export async function deleteContractorAccountAction(
  expectedAccountId?: string | null,
): Promise<{ ok: true; cloud: "absent" | "present" } | Denied> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };

  let admin;
  try {
    admin = createAdminClient();
    const checked = await admin.auth.admin.getUserById(session.userId);
    if (checked.error || !checked.data.user) {
      return { ok: false, error: "delete_failed" };
    }
  } catch {
    return { ok: false, error: "delete_failed" };
  }

  const removed = await supabase.rpc("contractor_delete_workspace");
  if (removed.error && !cloudTableAbsent(removed.error)) {
    return { ok: false, error: "delete_failed" };
  }

  try {
    await deleteLinkedConsumerAccount(
      admin as unknown as LinkedDeletionAdmin,
      session.userId,
      new Date().toISOString(),
    );
  } catch {
    return { ok: false, error: "delete_partial" };
  }
  await supabase.auth.signOut();
  await markAccountPlanRelease();
  return { ok: true, cloud: "present" };
}

export async function upsertContractorWorkspaceAction(
  expectedAccountId: string | null | undefined,
  payload: MyContractorState,
  expectedGeneration: number,
): Promise<{ ok: true; deletionGeneration: number } | Denied> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };
  if (payload.owner && payload.owner !== session.userId) {
    return { ok: false, error: "account_mismatch" };
  }
  if (isWorkspaceTombstone(payload)) {
    return { ok: false, error: "upsert_failed" };
  }

  const written = await supabase.rpc("contractor_save_workspace", {
    p_payload: payload,
    p_expected_generation: expectedGeneration,
  });
  if (written.error) {
    if (cloudTableAbsent(written.error)) return { ok: false, error: "table_missing" };
    return { ok: false, error: "upsert_failed" };
  }
  const result = rpcWrite(written.data);
  if (!result.accepted) {
    return {
      ok: false,
      error: result.deleted_at ? "recreate_required" : "stale_after_delete",
    };
  }
  return { ok: true, deletionGeneration: result.deletion_generation ?? expectedGeneration };
}

export async function recreateContractorWorkspaceAction(
  expectedAccountId: string | null | undefined,
  payload: MyContractorState,
  expectedGeneration: number,
): Promise<{ ok: true; deletionGeneration: number } | Denied> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };
  if (payload.owner && payload.owner !== session.userId) {
    return { ok: false, error: "account_mismatch" };
  }
  if (isWorkspaceTombstone(payload)) {
    return { ok: false, error: "upsert_failed" };
  }

  const written = await supabase.rpc("contractor_recreate_workspace", {
    p_payload: payload,
    p_expected_generation: expectedGeneration,
  });
  if (written.error) {
    return { ok: false, error: "upsert_failed" };
  }
  const result = rpcWrite(written.data);
  if (!result.accepted) {
    return { ok: false, error: "stale_after_delete" };
  }
  return { ok: true, deletionGeneration: result.deletion_generation ?? expectedGeneration };
}

export async function contractorAccountActivityAction(
  expectedAccountId?: string | null,
): Promise<{ ok: true; cloud: "absent" | "present"; counts: ContractorAccountCounts | null } | Denied> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };

  const read = await supabase
    .from(WORKSPACE_TABLE)
    .select("payload, user_id")
    .eq("user_id", session.userId)
    .maybeSingle();

  if (read.error) {
    if (cloudTableAbsent(read.error)) return { ok: true, cloud: "absent", counts: null };
    return { ok: true, cloud: "present", counts: null };
  }
  const rows = callerOwnedRows(read.data ? [read.data] : [], session.userId);
  return { ok: true, cloud: "present", counts: countsFromWorkspace(rows[0]?.payload ?? null) };
}
