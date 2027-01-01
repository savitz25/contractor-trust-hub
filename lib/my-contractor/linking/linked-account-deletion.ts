/**
 * Linked consumer deletion for Pre-Linking Gate 3.
 * consumer_identity_links.contractor_user_id stays ON DELETE RESTRICT. Nothing here
 * changes that foreign key to ON DELETE CASCADE.
 * A linked delete calls mth_tombstone_linked_identity. That function tombstones
 * the link and removes it in one transaction. There is no PostgREST fallback.
 * Saved rows and the auth user are deleted only after that call succeeds.
 * ask_sub and assertion jti comparisons trim and lowercase both sides.
 */
export const IDENTITY_TOMBSTONE_RPC = "mth_tombstone_linked_identity";
export const IDENTITY_TOMBSTONE_RPC_REQUIRED = "identity_tombstone_rpc_required";

export type IdentityMethod = "verified_ownership" | "new_specialist_account";

export type LinkedIdentity = {
  askSub: string;
  contractorUserId: string;
  method: IdentityMethod;
  sessionGeneration: number;
  revokedAt: string | null;
  linkedAt: string;
};

export type AccountDeletionTombstone = {
  askSub: string;
  formerContractorUserId: string;
  method: IdentityMethod;
  sessionGeneration: number;
  linkedAt: string;
  revokedAt: string;
  deletedAt: string;
  reason: "account_deleted";
  assertionJtis: readonly string[];
};

export type DeletionStep =
  | { op: "insert_tombstone"; tombstone: AccountDeletionTombstone }
  | { op: "insert_tombstone_assertions"; askSub: string; jtis: readonly string[] }
  | { op: "delete_assertions"; askSub: string }
  | { op: "delete_link"; contractorUserId: string }
  | { op: "delete_saved"; contractorUserId: string }
  | { op: "delete_auth_user"; contractorUserId: string };

export type QueryError = { code?: string; message?: string } | null;

export type EqResult = { data: unknown; error: QueryError };

export type EqBuilder = PromiseLike<EqResult> & {
  maybeSingle: () => Promise<EqResult>;
};

export type LinkedDeletionAdmin = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => EqBuilder;
    };
    insert: (
      row: Record<string, unknown> | readonly Record<string, unknown>[],
    ) => Promise<{ error: QueryError }>;
    delete: () => {
      eq: (column: string, value: string) => Promise<{ error: QueryError }>;
    };
  };
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: QueryError }>;
  auth: {
    admin: {
      deleteUser: (id: string) => Promise<{ error: { message?: string } | null }>;
    };
  };
};

export type RestrictingIdentityState = {
  /** Postgres fk delete action. 'r' is RESTRICT. Any other action is refused. */
  fkDeleteAction: "r" | "c" | "a" | "n";
  links: LinkedIdentity[];
  assertions: { jti: string; askSub: string }[];
  tombstones: AccountDeletionTombstone[];
  tombstoneAssertions: { jti: string; askSub: string }[];
  savedUserIds: string[];
  authUserIds: string[];
};

const ASK_SUB = /^[^\s@]{1,200}$/;

/** Tombstone comparisons use this form so case or surrounding space cannot bypass a refusal. */
export function normalizeIdentityToken(value: string): string {
  return value.trim().toLowerCase();
}

export function identityIlikeExact(value: string): string {
  return normalizeIdentityToken(value).replace(/[\\%_]/g, (character) => `\\${character}`);
}

function sameIdentityToken(left: string, right: string): boolean {
  return normalizeIdentityToken(left) === normalizeIdentityToken(right);
}

export function isMissingIdentityColumn(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204";
}

export function isMissingDbRelation(
  error: { code?: string; message?: string } | null | undefined,
  relation: string,
): boolean {
  if (!error) return false;
  if (isMissingIdentityColumn(error)) return false;
  const message = error.message ?? "";
  const namesRelation = message.toLowerCase().includes(relation.toLowerCase());
  if (!namesRelation) return false;
  return error.code === "42P01" || error.code === "PGRST205";
}

/**
 * Contractor prod has no public.network_auth_handoffs, and the linking drafts do
 * not create it. A missing relation is a no-op. Any other handoff error stays
 * a failure.
 */
export function contractorHandoffInvalidationCount(
  data: unknown,
  error: { code?: string; message?: string } | null | undefined,
): number {
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return 0;
    throw error;
  }
  return Array.isArray(data) ? data.length : 0;
}

export function isMissingTombstoneRpc(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  if (error.code === "PGRST202" || error.code === "42883") return true;
  return (
    /mth_tombstone_linked_identity/i.test(message) &&
    /does not exist|schema cache|could not find the function/i.test(message)
  );
}

export function planLinkedAccountDeletion(input: {
  contractorUserId: string;
  nowIso: string;
  link: LinkedIdentity | null;
  assertionJtis: readonly string[];
}): DeletionStep[] {
  if (!input.contractorUserId || !input.nowIso) throw new Error("identity_link_delete_failed");
  const steps: DeletionStep[] = [];
  if (input.link) {
    if (input.link.contractorUserId !== input.contractorUserId)
      throw new Error("identity_link_delete_failed");
    const tombstone = tombstoneForLink(input.link, input.assertionJtis, input.nowIso);
    steps.push({ op: "insert_tombstone", tombstone });
    if (tombstone.assertionJtis.length > 0) {
      steps.push({
        op: "insert_tombstone_assertions",
        askSub: tombstone.askSub,
        jtis: tombstone.assertionJtis,
      });
    }
    steps.push({ op: "delete_assertions", askSub: tombstone.askSub });
    steps.push({ op: "delete_link", contractorUserId: input.contractorUserId });
  }
  steps.push({ op: "delete_saved", contractorUserId: input.contractorUserId });
  steps.push({ op: "delete_auth_user", contractorUserId: input.contractorUserId });
  return steps;
}

export function tombstoneForLink(
  link: LinkedIdentity,
  assertionJtis: readonly string[],
  nowIso: string,
): AccountDeletionTombstone {
  const askSub = normalizeIdentityToken(link.askSub);
  if (!ASK_SUB.test(askSub) || !/^[0-9a-f-]{36}$/i.test(link.contractorUserId)) {
    throw new Error("identity_link_delete_failed");
  }
  if (link.method !== "verified_ownership" && link.method !== "new_specialist_account") {
    throw new Error("identity_link_delete_failed");
  }
  if (!Number.isInteger(link.sessionGeneration) || link.sessionGeneration < 0) {
    throw new Error("identity_link_delete_failed");
  }
  if (!link.linkedAt || !nowIso) throw new Error("identity_link_delete_failed");
  const jtis = [...new Set(assertionJtis.map((jti) => normalizeIdentityToken(jti)))];
  for (const jti of jtis) {
    if (!ASK_SUB.test(jti)) throw new Error("identity_link_delete_failed");
  }
  return {
    askSub,
    formerContractorUserId: link.contractorUserId,
    method: link.method,
    sessionGeneration: link.sessionGeneration,
    linkedAt: link.linkedAt,
    revokedAt: link.revokedAt ?? nowIso,
    deletedAt: nowIso,
    reason: "account_deleted",
    assertionJtis: jtis,
  };
}

/**
 * In-memory contract store. delete of auth.users raises fk_restrict while a
 * link row still references that user, and the whole plan rolls back.
 * fkDeleteAction other than RESTRICT ('r') is refused before any write.
 */
export function applyDeletionPlan(
  state: RestrictingIdentityState,
  steps: readonly DeletionStep[],
): void {
  if (state.fkDeleteAction !== "r") throw new Error("identity_fk_restrict_required");
  const snapshot = structuredClone(state);
  try {
    for (const step of steps) applyStepToState(state, step);
  } catch (error) {
    state.fkDeleteAction = snapshot.fkDeleteAction;
    state.links = snapshot.links;
    state.assertions = snapshot.assertions;
    state.tombstones = snapshot.tombstones;
    state.tombstoneAssertions = snapshot.tombstoneAssertions;
    state.savedUserIds = snapshot.savedUserIds;
    state.authUserIds = snapshot.authUserIds;
    throw error;
  }
}

export function assertionReplayDecision(
  state: Pick<RestrictingIdentityState, "assertions" | "tombstones" | "tombstoneAssertions">,
  input: { jti: string; askSub: string },
): "new" | "replay" {
  if (state.tombstones.some((row) => sameIdentityToken(row.askSub, input.askSub))) return "replay";
  if (
    state.tombstones.some((row) =>
      row.assertionJtis.some((jti) => sameIdentityToken(jti, input.jti)),
    )
  )
    return "replay";
  if (state.tombstoneAssertions.some((row) => sameIdentityToken(row.jti, input.jti)))
    return "replay";
  if (state.assertions.some((row) => sameIdentityToken(row.jti, input.jti))) return "replay";
  return "new";
}

export function relinkDecision(
  state: Pick<RestrictingIdentityState, "links" | "tombstones">,
  askSub: string,
): "allowed" | "LINK_REVOKED" {
  if (state.tombstones.some((row) => sameIdentityToken(row.askSub, askSub))) return "LINK_REVOKED";
  if (state.links.some((row) => sameIdentityToken(row.askSub, askSub) && row.revokedAt != null))
    return "LINK_REVOKED";
  return "allowed";
}

export function tombstoneConsumeDecision(input: {
  askSub: string;
  jti: string;
  subjectError: QueryError;
  subjectRow: unknown;
  jtiError: QueryError;
  jtiRow: unknown;
}): "replay" | "clear" | "absent" | "error" {
  if (input.subjectError) {
    if (isMissingDbRelation(input.subjectError, "consumer_identity_tombstones")) return "absent";
    return "error";
  }
  if (rowTokenMatches(input.subjectRow, "ask_sub", input.askSub)) return "replay";
  if (input.jtiError) {
    if (isMissingDbRelation(input.jtiError, "consumer_identity_tombstone_assertions"))
      return "clear";
    return "error";
  }
  if (rowTokenMatches(input.jtiRow, "jti", input.jti)) return "replay";
  return "clear";
}

function rowTokenMatches(row: unknown, field: string, expected: string): boolean {
  if (!row || typeof row !== "object") return false;
  const stored = (row as Record<string, unknown>)[field];
  return typeof stored === "string" && sameIdentityToken(stored, expected);
}

/**
 * Tombstone and unlink happen only inside mth_tombstone_linked_identity.
 * A missing function (PGRST202 or 42883) fails closed. It does not read or
 * delete identity rows through separate PostgREST calls.
 */
export async function deleteLinkedConsumerAccount(
  admin: LinkedDeletionAdmin,
  userId: string,
  nowIso: string,
): Promise<{ deleted: true; tombstoned: boolean }> {
  if (!userId || !nowIso) throw new Error("identity_link_delete_failed");
  const rpc = await admin.rpc(IDENTITY_TOMBSTONE_RPC, {
    p_contractor_user_id: userId,
    p_now: nowIso,
  });
  if (rpc.error) {
    if ((rpc.error.message ?? "").includes("identity_fk_restrict_required")) {
      throw new Error("identity_fk_restrict_required");
    }
    if (isMissingTombstoneRpc(rpc.error)) throw new Error(IDENTITY_TOMBSTONE_RPC_REQUIRED);
    throw new Error("identity_link_delete_failed");
  }
  const tombstoned = typeof rpc.data === "string" && rpc.data.length > 0;
  // Leave my_contractor_workspaces in place. The delete action writes a payload
  // tombstone first, and a hard delete here would drop that guard if the later
  // auth-user delete fails. auth.users ON DELETE CASCADE removes the row only
  // after deleteUser succeeds.
  const removed = await admin.auth.admin.deleteUser(userId);
  if (removed.error) throw new Error(removed.error.message ?? "identity_link_delete_failed");
  return { deleted: true, tombstoned };
}

function applyStepToState(state: RestrictingIdentityState, step: DeletionStep): void {
  if (step.op === "insert_tombstone") {
    const existing = state.tombstones.find((row) =>
      sameIdentityToken(row.askSub, step.tombstone.askSub),
    );
    if (existing && existing.formerContractorUserId !== step.tombstone.formerContractorUserId) {
      throw new Error("identity_link_delete_failed");
    }
    if (!existing) state.tombstones.push(structuredClone(step.tombstone));
    return;
  }
  if (step.op === "insert_tombstone_assertions") {
    for (const jti of step.jtis) {
      const existing = state.tombstoneAssertions.find((row) => sameIdentityToken(row.jti, jti));
      if (existing && !sameIdentityToken(existing.askSub, step.askSub))
        throw new Error("identity_link_delete_failed");
      if (!existing) state.tombstoneAssertions.push({ jti, askSub: step.askSub });
    }
    return;
  }
  if (step.op === "delete_assertions") {
    state.assertions = state.assertions.filter(
      (row) => !sameIdentityToken(row.askSub, step.askSub),
    );
    return;
  }
  if (step.op === "delete_link") {
    const link = state.links.find((row) => row.contractorUserId === step.contractorUserId);
    if (link && state.assertions.some((row) => sameIdentityToken(row.askSub, link.askSub)))
      throw new Error("fk_restrict");
    state.links = state.links.filter((row) => row.contractorUserId !== step.contractorUserId);
    return;
  }
  if (step.op === "delete_saved") {
    state.savedUserIds = state.savedUserIds.filter((id) => id !== step.contractorUserId);
    return;
  }
  if (state.links.some((row) => row.contractorUserId === step.contractorUserId))
    throw new Error("fk_restrict");
  state.authUserIds = state.authUserIds.filter((id) => id !== step.contractorUserId);
}
