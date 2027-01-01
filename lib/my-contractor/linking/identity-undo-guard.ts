/**
 * Hard stop for the legacy identity undo script.
 * Running that script while any link, consumed assertion, or account-deletion
 * tombstone exists would destroy replay evidence. The SQL file wraps the
 * guard and any later statements in BEGIN ... COMMIT, so a raised
 * identity_undo_aborted aborts that transaction even without ON_ERROR_STOP.
 * Destructive drops stay commented.
 */
export const IDENTITY_UNDO_ABORT = "identity_undo_aborted: live linked or revoked rows exist";

export type IdentityUndoCounts = {
  links: number;
  assertions: number;
  tombstones: number;
  tombstoneAssertions?: number;
};

export function assertIdentityUndoAllowed(counts: IdentityUndoCounts): void {
  const tombstoneAssertions = counts.tombstoneAssertions ?? 0;
  if (
    counts.links > 0 ||
    counts.assertions > 0 ||
    counts.tombstones > 0 ||
    tombstoneAssertions > 0
  ) {
    throw new Error(IDENTITY_UNDO_ABORT);
  }
  if (
    [counts.links, counts.assertions, counts.tombstones, tombstoneAssertions].some(
      (count) => count < 0,
    )
  ) {
    throw new Error(IDENTITY_UNDO_ABORT);
  }
}

/** Executable SQL with line comments and block comments removed. */
export function executableSql(sql: string): string {
  const withoutBlock = sql.replace(/\/\*[\s\S]*?\*\//g, "");
  return withoutBlock
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
}

/**
 * The undo script must contain the runtime abort and must not contain a live
 * DROP or ON DELETE CASCADE. Commented historical drops do not count.
 */
export function assertIdentityUndoScript(sql: string): void {
  if (!sql.includes(IDENTITY_UNDO_ABORT)) throw new Error("identity_undo_guard_missing");
  const live = executableSql(sql);
  if (!live.includes(IDENTITY_UNDO_ABORT)) throw new Error("identity_undo_guard_missing");
  if (!/consumer_identity_links/.test(live)) throw new Error("identity_undo_guard_incomplete");
  if (!/consumed_assertions/.test(live)) throw new Error("identity_undo_guard_incomplete");
  if (!/consumer_identity_tombstones/.test(live)) throw new Error("identity_undo_guard_incomplete");
  if (!/consumer_identity_tombstone_assertions/.test(live))
    throw new Error("identity_undo_guard_incomplete");
  if (/drop\s+table/i.test(live)) throw new Error("identity_undo_destructive_sql");
  if (/on\s+delete\s+cascade/i.test(live)) throw new Error("identity_undo_destructive_sql");
  const lines = live
    .split(/\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const abortAt = lines.findIndex((line) => line.includes(IDENTITY_UNDO_ABORT));
  if (
    lines[0] !== "BEGIN;" ||
    lines[lines.length - 1] !== "COMMIT;" ||
    abortAt <= 0 ||
    abortAt >= lines.length - 1
  ) {
    throw new Error("identity_undo_transaction_missing");
  }
}
