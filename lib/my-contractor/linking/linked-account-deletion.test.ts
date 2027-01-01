import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  IDENTITY_UNDO_ABORT,
  assertIdentityUndoAllowed,
  assertIdentityUndoScript,
  executableSql,
} from "./identity-undo-guard";
import {
  type AccountDeletionTombstone,
  type EqBuilder,
  type EqResult,
  type LinkedDeletionAdmin,
  type LinkedIdentity,
  type RestrictingIdentityState,
  applyDeletionPlan,
  assertionReplayDecision,
  deleteLinkedConsumerAccount,
  IDENTITY_TOMBSTONE_RPC_REQUIRED,
  planLinkedAccountDeletion,
  relinkDecision,
  tombstoneConsumeDecision,
} from "./linked-account-deletion";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const NOW = "2026-12-26T00:00:00.000Z";
const REVOKED_AT = "2026-12-01T00:00:00.000Z";
const LINKED_AT = "2026-11-01T00:00:00.000Z";

function readRepo(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

function link(overrides: Partial<LinkedIdentity> = {}): LinkedIdentity {
  return {
    askSub: "ask-subject",
    contractorUserId: USER_ID,
    method: "verified_ownership",
    sessionGeneration: 4,
    revokedAt: null,
    linkedAt: LINKED_AT,
    ...overrides,
  };
}

function emptyState(overrides: Partial<RestrictingIdentityState> = {}): RestrictingIdentityState {
  return {
    fkDeleteAction: "r",
    links: [],
    assertions: [],
    tombstones: [],
    tombstoneAssertions: [],
    savedUserIds: [USER_ID],
    authUserIds: [USER_ID],
    ...overrides,
  };
}

test("linked deletion tombstones before it removes the link or the auth user", () => {
  const row = link({ revokedAt: REVOKED_AT });
  const steps = planLinkedAccountDeletion({
    contractorUserId: USER_ID,
    nowIso: NOW,
    link: row,
    assertionJtis: ["assertion-jti"],
  });
  assert.deepEqual(
    steps.map((step) => step.op),
    [
      "insert_tombstone",
      "insert_tombstone_assertions",
      "delete_assertions",
      "delete_link",
      "delete_saved",
      "delete_auth_user",
    ],
  );
  const state = emptyState({
    links: [row],
    assertions: [{ jti: "assertion-jti", askSub: "ask-subject" }],
  });
  applyDeletionPlan(state, steps);
  assert.equal(state.links.length, 0);
  assert.equal(state.assertions.length, 0);
  assert.deepEqual(state.savedUserIds, []);
  assert.deepEqual(state.authUserIds, []);
  assert.equal(state.tombstones.length, 1);
  const tombstone = state.tombstones[0] as AccountDeletionTombstone;
  assert.equal(tombstone.formerContractorUserId, USER_ID);
  assert.equal(tombstone.revokedAt, REVOKED_AT);
  assert.equal(tombstone.reason, "account_deleted");
  assert.deepEqual([...tombstone.assertionJtis], ["assertion-jti"]);
  assert.equal(
    assertionReplayDecision(state, { jti: "assertion-jti", askSub: "ask-subject" }),
    "replay",
  );
  assert.equal(
    assertionReplayDecision(state, { jti: "other-jti", askSub: "ask-subject" }),
    "replay",
  );
  assert.equal(relinkDecision(state, "ask-subject"), "LINK_REVOKED");
});

test("an active link is revoked on the tombstone and a direct user delete is refused", () => {
  const row = link();
  const original = emptyState({
    links: [row],
    assertions: [{ jti: "assertion-jti", askSub: row.askSub }],
  });
  const blocked = structuredClone(original);
  assert.throws(
    () => applyDeletionPlan(blocked, [{ op: "delete_auth_user", contractorUserId: USER_ID }]),
    /fk_restrict/,
  );
  assert.equal(blocked.links.length, 1);
  assert.deepEqual(blocked.authUserIds, [USER_ID]);
  assert.equal(blocked.tombstones.length, 0);

  const deleted = structuredClone(original);
  applyDeletionPlan(
    deleted,
    planLinkedAccountDeletion({
      contractorUserId: USER_ID,
      nowIso: NOW,
      link: row,
      assertionJtis: ["assertion-jti"],
    }),
  );
  assert.equal(deleted.tombstones[0]?.revokedAt, NOW);
  assert.equal(
    assertionReplayDecision(deleted, { jti: "assertion-jti", askSub: "other-subject" }),
    "replay",
  );
});

test("deletion refuses to run when the foreign key is not ON DELETE RESTRICT", () => {
  const row = link();
  const state = emptyState({
    fkDeleteAction: "c",
    links: [row],
    assertions: [{ jti: "assertion-jti", askSub: row.askSub }],
  });
  const steps = planLinkedAccountDeletion({
    contractorUserId: USER_ID,
    nowIso: NOW,
    link: row,
    assertionJtis: ["assertion-jti"],
  });
  assert.throws(() => applyDeletionPlan(state, steps), /identity_fk_restrict_required/);
  assert.equal(state.links.length, 1);
  assert.equal(state.tombstones.length, 0);
  assert.deepEqual(state.authUserIds, [USER_ID]);
});

test("an unlinked account deletes without a tombstone", () => {
  const steps = planLinkedAccountDeletion({
    contractorUserId: USER_ID,
    nowIso: NOW,
    link: null,
    assertionJtis: [],
  });
  assert.deepEqual(
    steps.map((step) => step.op),
    ["delete_saved", "delete_auth_user"],
  );
  const state = emptyState();
  applyDeletionPlan(state, steps);
  assert.equal(state.tombstones.length, 0);
  assert.deepEqual(state.authUserIds, []);
});

test("identity drafts keep ON DELETE RESTRICT and the gate 3 tombstone has no auth.users foreign key", () => {
  const identity = executableSql(readRepo("schema/drafts/contractor-ask-linking-identity-NOT-APPLIED.sql"));
  const gate = executableSql(readRepo("schema/drafts/contractor-ask-linking-gate3-NOT-APPLIED.sql"));
  assert.match(identity, /to_regclass\('public\.network_auth_handoffs'\) IS NOT NULL/);
  assert.match(identity, /RAISE NOTICE 'public\.network_auth_handoffs absent/);
  assert.doesNotMatch(identity, /consume_network_auth_handoff/);
  assert.match(identity, /consumer_identity_links_contractor_user_id_fkey/);
  assert.match(identity, /ON DELETE RESTRICT/);
  assert.doesNotMatch(identity, /on\s+delete\s+cascade/i);
  assert.match(gate, /identity_fk_restrict_required/);
  assert.match(gate, /IS DISTINCT FROM 'r'/);
  assert.match(gate, /identity_replay_refused/);
  assert.match(gate, /LINK_REVOKED/);
  assert.match(gate, /ON DELETE RESTRICT/);
  assert.match(gate, /pg_catalog\.lower\(pg_catalog\.btrim\(/);
  assert.match(gate, /BEFORE INSERT OR UPDATE ON public\.consumed_assertions/);
  assert.match(gate, /BEFORE INSERT OR UPDATE ON public\.consumer_identity_links/);
  assert.doesNotMatch(gate, /BEFORE INSERT ON public\.consumed_assertions/);
  assert.doesNotMatch(gate, /BEFORE INSERT ON public\.consumer_identity_links/);
  assert.doesNotMatch(gate, /on\s+delete\s+cascade/i);
  assert.doesNotMatch(gate, /DROP CONSTRAINT[^;]*consumer_identity_links_contractor_user_id_fkey/i);
  const tombstoneTable = gate.slice(
    gate.indexOf("CREATE TABLE IF NOT EXISTS public.consumer_identity_tombstones"),
    gate.indexOf("CREATE TABLE IF NOT EXISTS public.consumer_identity_tombstone_assertions"),
  );
  assert.match(tombstoneTable, /former_contractor_user_id uuid NOT NULL/);
  assert.doesNotMatch(tombstoneTable, /references\s+auth\.users/i);
  assert.match(
    readRepo("schema/drafts/contractor-ask-linking-gate3-NOT-APPLIED.sql"),
    /STATUS: NOT APPLIED/,
  );
  assert.match(gate, /mth_internal\.auth_user_exists/);
  assert.match(
    gate,
    /REVOKE ALL ON FUNCTION mth_internal\.auth_user_exists\(uuid\) FROM PUBLIC, anon, authenticated/,
  );
  assert.match(
    gate,
    /GRANT EXECUTE ON FUNCTION mth_internal\.auth_user_exists\(uuid\) TO service_role/,
  );
  assert.match(gate, /mth_internal\.auth_email_exists\(p_email text\)/);
  assert.match(
    gate,
    /REVOKE ALL ON FUNCTION mth_internal\.auth_email_exists\(text\) FROM PUBLIC, anon, authenticated/,
  );
  assert.match(
    gate,
    /GRANT EXECUTE ON FUNCTION mth_internal\.auth_email_exists\(text\) TO service_role/,
  );
  assert.match(gate, /CREATE OR REPLACE FUNCTION public\.mth_auth_email_exists\(p_email text\)/);
  assert.match(
    gate,
    /REVOKE ALL ON FUNCTION public\.mth_auth_email_exists\(text\) FROM PUBLIC, anon, authenticated/,
  );
  assert.doesNotMatch(gate, /GRANT\s+SELECT\b/i);
  assert.doesNotMatch(gate, /GRANT\s+ALL\s+ON\s+TABLE\s+auth\.users/i);
  const linkFn = gate.slice(
    gate.indexOf("CREATE OR REPLACE FUNCTION public.mth_link_new_specialist_account"),
    gate.indexOf("CREATE OR REPLACE FUNCTION public.mth_tombstone_linked_identity"),
  );
  assert.match(linkFn, /mth_internal\.auth_user_exists\(p_contractor_user_id\)/);
  assert.match(linkFn, /foreign_key_violation/);
  assert.match(linkFn, /contractor_user_not_found/);
  assert.match(linkFn, /contractor_user_already_linked/);
  assert.doesNotMatch(linkFn, /FROM auth\.users/);
});

test("legacy identity undo aborts when any live or revoked identity row exists", () => {
  const sql = readRepo("schema/drafts/ROLLBACK-contractor-ask-linking-NOT-APPLIED.sql");
  assert.match(sql, /HARD GUARD/);
  assert.match(sql, /ON_ERROR_STOP/);
  assert.match(sql, /STATUS: NOT APPLIED/);
  assert.match(executableSql(sql), /to_regclass\('public\.network_auth_handoffs'\) IS NOT NULL/);
  assert.match(executableSql(sql), /RAISE NOTICE 'public\.network_auth_handoffs absent/);
  assertIdentityUndoScript(sql);
  const unwrapped = sql.replace(/^\s*BEGIN;\s*$/m, "").replace(/^\s*COMMIT;\s*$/m, "");
  assert.throws(() => assertIdentityUndoScript(unwrapped), /identity_undo_transaction_missing/);
  assert.throws(
    () => assertIdentityUndoAllowed({ links: 1, assertions: 0, tombstones: 0 }),
    new RegExp(IDENTITY_UNDO_ABORT),
  );
  assert.throws(
    () => assertIdentityUndoAllowed({ links: 0, assertions: 2, tombstones: 0 }),
    new RegExp(IDENTITY_UNDO_ABORT),
  );
  assert.throws(
    () => assertIdentityUndoAllowed({ links: 0, assertions: 0, tombstones: 1 }),
    new RegExp(IDENTITY_UNDO_ABORT),
  );
  assert.throws(
    () =>
      assertIdentityUndoAllowed({ links: 0, assertions: 0, tombstones: 0, tombstoneAssertions: 1 }),
    new RegExp(IDENTITY_UNDO_ABORT),
  );
  assert.doesNotThrow(() =>
    assertIdentityUndoAllowed({ links: 0, assertions: 0, tombstones: 0, tombstoneAssertions: 0 }),
  );
  assert.throws(
    () => assertIdentityUndoScript(`${sql}\nDROP TABLE public.consumer_identity_links;`),
    /identity_undo_destructive_sql/,
  );
  assert.throws(() => assertIdentityUndoScript("select 1;"), /identity_undo_guard_missing/);
});

test("account deletion delegates to the tombstone flow and does not weaken the foreign key", () => {
  const account = readRepo("actions/account.ts");
  const consume = readRepo("lib/my-contractor/linking/specialist-revocation-admin.ts");
  assert.match(account, /deleteLinkedConsumerAccount/);
  assert.doesNotMatch(account, /from\('consumed_assertions'\)/);
  assert.doesNotMatch(account, /on\s+delete\s+cascade/i);
  const consumeBody = consume.slice(
    consume.indexOf("async consumeAssertion"),
    consume.indexOf("async readLink"),
  );
  assert.ok(consumeBody.indexOf("ask_sub_key") >= 0);
  assert.ok(
    consumeBody.indexOf("normalizeIdentityToken") < 0 || consume.includes("normalizeIdentityToken"),
  );
  assert.ok(
    consumeBody.indexOf("consumer_identity_tombstones") <
      consumeBody.indexOf('from("consumed_assertions")'),
  );
  const deletion = readRepo("lib/my-contractor/linking/linked-account-deletion.ts");
  const deleter = deletion.slice(
    deletion.indexOf("export async function deleteLinkedConsumerAccount"),
    deletion.indexOf("function applyStepToState"),
  );
  assert.match(deleter, /throw new Error\(IDENTITY_TOMBSTONE_RPC_REQUIRED\)/);
  assert.equal(IDENTITY_TOMBSTONE_RPC_REQUIRED, "identity_tombstone_rpc_required");
  assert.doesNotMatch(deleter, /consumer_identity_links/);
  assert.doesNotMatch(deleter, /consumed_assertions/);
  assert.doesNotMatch(deleter, /consumer_identity_tombstones/);
});

function consumeDecision(overrides: Partial<Parameters<typeof tombstoneConsumeDecision>[0]> = {}) {
  return tombstoneConsumeDecision({
    askSub: "ask-subject",
    jti: "assertion-jti",
    subjectError: null,
    subjectRow: null,
    jtiError: null,
    jtiRow: null,
    ...overrides,
  });
}

test("tombstone refusal matches a trimmed lowercase ask_sub or jti", () => {
  const row = link({ askSub: " Ask-Subject " });
  const steps = planLinkedAccountDeletion({
    contractorUserId: USER_ID,
    nowIso: NOW,
    link: row,
    assertionJtis: [" Assertion-JTI "],
  });
  const tombstone = steps.find((step) => step.op === "insert_tombstone");
  assert.equal(
    tombstone?.op === "insert_tombstone" ? tombstone.tombstone.askSub : "",
    "ask-subject",
  );
  assert.deepEqual(
    tombstone?.op === "insert_tombstone" ? [...tombstone.tombstone.assertionJtis] : [],
    ["assertion-jti"],
  );
  const state = emptyState({
    links: [row],
    assertions: [{ jti: " Assertion-JTI ", askSub: " Ask-Subject " }],
  });
  applyDeletionPlan(state, steps);
  assert.equal(state.links.length, 0);
  assert.equal(
    assertionReplayDecision(state, { jti: "assertion-jti", askSub: "other-subject" }),
    "replay",
  );
  assert.equal(
    assertionReplayDecision(state, { jti: "fresh-jti", askSub: "ASK-SUBJECT" }),
    "replay",
  );
  assert.equal(relinkDecision(state, "  ask-subject"), "LINK_REVOKED");
  assert.equal(
    consumeDecision({
      askSub: " ASK-SUBJECT ",
      jti: "other-jti",
      subjectRow: { ask_sub: "ask-subject" },
    }),
    "replay",
  );
  assert.equal(
    consumeDecision({
      askSub: "other-subject",
      jti: " Assertion-Jti ",
      jtiRow: { jti: "assertion-jti" },
    }),
    "replay",
  );
  assert.equal(
    consumeDecision({
      subjectRow: { ask_sub: "different-subject" },
      jtiRow: { jti: "different-jti" },
    }),
    "clear",
  );
});

test("tombstone consume decision refuses a deleted subject or jti and ignores a missing draft", () => {
  assert.equal(consumeDecision({ subjectRow: { ask_sub: "ask-subject" } }), "replay");
  assert.equal(consumeDecision({ jtiRow: { jti: "assertion-jti" } }), "replay");
  assert.equal(consumeDecision(), "clear");
  assert.equal(
    consumeDecision({
      subjectError: {
        code: "42P01",
        message: 'relation "public.consumer_identity_tombstones" does not exist',
      },
    }),
    "absent",
  );
  assert.equal(
    consumeDecision({
      subjectError: {
        code: "PGRST204",
        message:
          "Could not find the 'ask_sub_key' column of 'consumer_identity_tombstones' in the schema cache",
      },
    }),
    "error",
  );
  assert.equal(
    consumeDecision({
      subjectError: { code: "57014", message: "canceling statement due to statement timeout" },
    }),
    "error",
  );
});

type Stored = {
  link: Record<string, unknown> | null;
  assertions: Record<string, unknown>[];
  tombstones: Record<string, unknown>[];
  tombstoneJtis: Record<string, unknown>[];
  userDeleted: boolean;
};

function deletionAdmin(options: {
  userId: string;
  rpc?: "missing" | "undefined_function" | "tombstoned" | "empty" | "restrict";
  link?: Record<string, unknown> | null;
  linkMissing?: boolean;
  assertions?: Record<string, unknown>[];
  tombstoneMissing?: boolean;
  failSavedDelete?: boolean;
  failDeleteUser?: boolean;
}): LinkedDeletionAdmin & { ops: string[]; stored: Stored } {
  const ops: string[] = [];
  const stored: Stored = {
    link: options.link === undefined ? null : options.link,
    assertions: [...(options.assertions ?? [])],
    tombstones: [],
    tombstoneJtis: [],
    userDeleted: false,
  };
  const selectEq = (table: string, column: string, value: string): EqBuilder => {
    const promise: Promise<EqResult> = Promise.resolve().then(() => {
      ops.push(`select:${table}`);
      if (
        options.linkMissing &&
        (table === "consumer_identity_links" || table === "consumed_assertions")
      ) {
        return {
          data: [],
          error: { code: "42P01", message: `relation "public.${table}" does not exist` },
        };
      }
      const rows =
        table === "consumer_identity_links"
          ? stored.link && stored.link[column] === value
            ? [stored.link]
            : []
          : table === "consumed_assertions"
            ? stored.assertions.filter((row) => row[column] === value)
            : table === "consumer_identity_tombstones"
              ? stored.tombstones.filter((row) => row[column] === value)
              : table === "consumer_identity_tombstone_assertions"
                ? stored.tombstoneJtis.filter((row) => row[column] === value)
                : [];
      return { data: rows, error: null };
    });
    return Object.assign(promise, {
      maybeSingle: async () => {
        const result = await promise;
        if (result.error) return { data: null, error: result.error };
        const rows = result.data as Record<string, unknown>[];
        return { data: rows[0] ?? null, error: null };
      },
    });
  };
  return {
    ops,
    stored,
    from(table: string) {
      return {
        select() {
          return { eq: (column: string, value: string) => selectEq(table, column, value) };
        },
        async insert(row) {
          ops.push(`insert:${table}`);
          const missing = table === "consumer_identity_tombstones" && options.tombstoneMissing;
          if (missing) {
            return {
              error: { code: "42P01", message: `relation "public.${table}" does not exist` },
            };
          }
          const rows = Array.isArray(row) ? [...row] : [row];
          const target =
            table === "consumer_identity_tombstones" ? stored.tombstones : stored.tombstoneJtis;
          const key = table === "consumer_identity_tombstones" ? "ask_sub" : "jti";
          for (const item of rows) {
            if (target.some((existing) => existing[key] === item[key]))
              return { error: { code: "23505", message: "duplicate key" } };
          }
          target.push(...rows.map((item) => ({ ...item })));
          return { error: null };
        },
        delete() {
          return {
            async eq(column: string, value: string) {
              ops.push(`delete:${table}`);
              if (options.failSavedDelete && table === "my_contractor_workspaces") {
                return { error: { message: "saved_delete_failed" } };
              }
              if (table === "consumed_assertions") {
                stored.assertions = stored.assertions.filter((row) => row[column] !== value);
              }
              if (
                table === "consumer_identity_links" &&
                stored.link &&
                stored.link[column] === value
              )
                stored.link = null;
              return { error: null };
            },
          };
        },
      };
    },
    async rpc(fn: string) {
      ops.push(`rpc:${fn}`);
      if (options.rpc === "restrict")
        return { data: null, error: { message: "identity_fk_restrict_required" } };
      if (options.rpc === "undefined_function") {
        return {
          data: null,
          error: {
            code: "42883",
            message:
              "function public.mth_tombstone_linked_identity(uuid, timestamptz) does not exist",
          },
        };
      }
      if (options.rpc === "empty") return { data: null, error: null };
      if (options.rpc === "tombstoned") {
        if (stored.link) {
          stored.tombstones.push({
            ask_sub: stored.link.ask_sub,
            former_contractor_user_id: stored.link.contractor_user_id,
          });
          for (const row of stored.assertions)
            stored.tombstoneJtis.push({ jti: row.jti, ask_sub: row.ask_sub });
          stored.assertions = [];
          stored.link = null;
        }
        return { data: options.link?.ask_sub ?? null, error: null };
      }
      return {
        data: null,
        error: {
          code: "PGRST202",
          message:
            "Could not find the function public.mth_tombstone_linked_identity in the schema cache",
        },
      };
    },
    auth: {
      admin: {
        async deleteUser(id: string) {
          ops.push("deleteUser");
          if (options.failDeleteUser) {
            return { error: { message: "delete_user_failed" } };
          }
          if (stored.link && stored.link.contractor_user_id === id) {
            return {
              error: {
                message:
                  'violates foreign key constraint "consumer_identity_links_contractor_user_id_fkey"',
              },
            };
          }
          stored.userDeleted = true;
          return { error: null };
        },
      },
    },
  };
}

function dbLink(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ask_sub: "ask-subject",
    contractor_user_id: USER_ID,
    method: "verified_ownership",
    session_generation: 4,
    revoked_at: REVOKED_AT,
    linked_at: LINKED_AT,
    ...overrides,
  };
}

test("admin deletion calls the tombstone rpc and then deletes the auth user", async () => {
  const admin = deletionAdmin({
    userId: USER_ID,
    rpc: "tombstoned",
    link: dbLink(),
    assertions: [{ jti: "assertion-jti", ask_sub: "ask-subject" }],
  });
  const result = await deleteLinkedConsumerAccount(admin, USER_ID, NOW);
  assert.deepEqual(result, { deleted: true, tombstoned: true });
  assert.equal(admin.ops[0], "rpc:mth_tombstone_linked_identity");
  assert.equal(
    admin.ops.some((op) => op.startsWith("insert:")),
    false,
  );
  assert.equal(admin.ops.includes("delete:consumer_identity_links"), false);
  assert.equal(admin.ops.includes("delete:consumed_assertions"), false);
  const deleteUser = admin.ops.indexOf("deleteUser");
  assert.ok(deleteUser > 0);
  assert.equal(admin.stored.link, null);
  assert.equal(admin.stored.userDeleted, true);
  assert.equal(
    consumeDecision({
      subjectRow: admin.stored.tombstones[0] ?? null,
    }),
    "replay",
  );
  assert.equal(
    consumeDecision({
      subjectRow: null,
      jtiRow: admin.stored.tombstoneJtis[0] ?? null,
    }),
    "replay",
  );
  assert.equal(admin.ops.includes("delete:my_contractor_workspaces"), false);
  assert.ok(deleteUser > 0);
});

test("a missing tombstone rpc fails closed and a non-RESTRICT foreign key keeps the account", async () => {
  for (const rpc of ["missing", "undefined_function"] as const) {
    const missing = deletionAdmin({
      userId: USER_ID,
      rpc,
      link: dbLink({ revoked_at: null }),
      assertions: [{ jti: "assertion-jti", ask_sub: "ask-subject" }],
    });
    await assert.rejects(
      deleteLinkedConsumerAccount(missing, USER_ID, NOW),
      new RegExp(IDENTITY_TOMBSTONE_RPC_REQUIRED),
    );
    assert.equal(missing.stored.userDeleted, false);
    assert.ok(missing.stored.link);
    assert.equal(
      missing.ops.some((op) => op.startsWith("insert:") || op.startsWith("delete:")),
      false,
    );
    assert.equal(missing.ops.includes("deleteUser"), false);
  }

  const restrict = deletionAdmin({ userId: USER_ID, rpc: "restrict", link: dbLink() });
  await assert.rejects(
    deleteLinkedConsumerAccount(restrict, USER_ID, NOW),
    /identity_fk_restrict_required/,
  );
  assert.equal(restrict.ops.includes("deleteUser"), false);
  assert.ok(restrict.stored.link);
});

test("an empty tombstone rpc deletes an unlinked auth user and does not delete the link twice", async () => {
  const closed = deletionAdmin({ userId: USER_ID, linkMissing: true });
  await assert.rejects(
    deleteLinkedConsumerAccount(closed, USER_ID, NOW),
    new RegExp(IDENTITY_TOMBSTONE_RPC_REQUIRED),
  );
  assert.equal(closed.stored.userDeleted, false);

  const unlinked = deletionAdmin({ userId: USER_ID, rpc: "empty", linkMissing: true });
  const missingDraft = await deleteLinkedConsumerAccount(unlinked, USER_ID, NOW);
  assert.deepEqual(missingDraft, { deleted: true, tombstoned: false });
  assert.equal(unlinked.stored.userDeleted, true);
  assert.equal(
    unlinked.ops.some((op) => op.startsWith("insert:")),
    false,
  );

  const rpc = deletionAdmin({
    userId: USER_ID,
    rpc: "tombstoned",
    link: dbLink(),
    assertions: [{ jti: "assertion-jti", ask_sub: "ask-subject" }],
  });
  const tombstoned = await deleteLinkedConsumerAccount(rpc, USER_ID, NOW);
  assert.deepEqual(tombstoned, { deleted: true, tombstoned: true });
  assert.equal(rpc.ops.includes("delete:consumer_identity_links"), false);
  assert.equal(rpc.stored.userDeleted, true);
  assert.equal(rpc.stored.link, null);
  assert.equal(
    consumeDecision({
      subjectRow: rpc.stored.tombstones[0] ?? null,
    }),
    "replay",
  );
});

test("an auth-user delete failure after the tombstone rpc leaves the workspace tombstone in place", async () => {
  const admin = deletionAdmin({
    userId: USER_ID,
    rpc: "tombstoned",
    link: dbLink(),
    assertions: [{ jti: "assertion-jti", ask_sub: "ask-subject" }],
    failDeleteUser: true,
  });
  await assert.rejects(deleteLinkedConsumerAccount(admin, USER_ID, NOW), /delete_user_failed/);
  assert.equal(admin.stored.userDeleted, false);
  assert.equal(admin.ops.includes("delete:my_contractor_workspaces"), false);
  assert.equal(admin.ops[0], "rpc:mth_tombstone_linked_identity");
  assert.equal(admin.stored.link, null);
});
