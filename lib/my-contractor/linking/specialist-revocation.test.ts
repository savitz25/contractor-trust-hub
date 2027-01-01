import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { supabaseAuthCookieNames } from "../../supabase/auth-cookies";
import { contractorHandoffInvalidationCount } from "./linked-account-deletion";
import { customerResearchDecisionFromLink, type ConsumerLinkState } from "./session-generation";
import {
  appMetadataWriteForGoTrueMerge,
  executeSpecialistRevocation,
  executeSpecialistRevocationFromRequest,
  productionRevokeVerifier,
  type RevocationCommand,
  type RevocationPorts,
  type SpecialistLinkRecord,
} from "./specialist-revocation";

const NOW = "2026-12-20T00:00:00.000Z";
const EXPIRES = "2026-12-20T00:01:00.000Z";

function verifiedLink(): SpecialistLinkRecord {
  return {
    askSub: "ask-subject",
    contractorUserId: "move-user",
    method: "verified_ownership",
    sessionGeneration: 4,
    revokedAt: null,
    appMetadata: {
      provider: "email",
      providers: ["email"],
      portal_role: "owner",
      mth_federated: true,
      session_generation: 4,
      mth_provision_ask_sub: "ask-subject",
    },
  };
}

function shellLink(): SpecialistLinkRecord {
  return {
    ...verifiedLink(),
    method: "new_specialist_account",
  };
}

function command(overrides: Partial<RevocationCommand> = {}): RevocationCommand {
  return {
    askSub: "ask-subject",
    jti: "revoke-1",
    nowIso: NOW,
    unlink: true,
    assertionExpiresAt: EXPIRES,
    ...overrides,
  };
}

function harness(
  link: SpecialistLinkRecord | null,
  options: {
    consume?: "new" | "replay" | "throw";
    read?: "throw";
    writeLink?: "throw";
    writeMetadata?: "throw" | "throw-once";
    signOut?: "throw" | "throw-once";
    handoff?: "throw";
  } = {},
) {
  const calls: string[] = [];
  const consumed = new Set<string>();
  let stored = link;
  let metadata: Record<string, unknown> | null = link?.appMetadata ?? null;
  let metadataFailures = 0;
  let signOutFailures = 0;
  const ports: RevocationPorts = {
    async consumeAssertion(input) {
      calls.push("consume");
      if (options.consume === "throw") throw new Error("consume");
      if (options.consume === "replay" || consumed.has(input.jti)) return "replay";
      consumed.add(input.jti);
      return "new";
    },
    async readLink() {
      calls.push("read");
      if (options.read === "throw") throw new Error("read");
      return stored;
    },
    async writeLink(update) {
      calls.push("writeLink");
      if (options.writeLink === "throw") throw new Error("write");
      if (!stored) throw new Error("missing");
      if (stored.revokedAt) throw new Error("revoked link is not rewritten");
      stored = {
        ...stored,
        sessionGeneration: update.sessionGeneration,
        revokedAt: update.revokedAt,
        appMetadata: metadata ?? stored.appMetadata,
      };
    },
    async writeMetadata(_contractorUserId, next) {
      calls.push("writeMetadata");
      if (
        options.writeMetadata === "throw" ||
        (options.writeMetadata === "throw-once" && metadataFailures === 0)
      ) {
        metadataFailures += 1;
        throw new Error("metadata");
      }
      metadata = next;
      if (stored) stored = { ...stored, appMetadata: next };
    },
    async globalSignOut() {
      calls.push("signOut");
      if (
        options.signOut === "throw" ||
        (options.signOut === "throw-once" && signOutFailures === 0)
      ) {
        signOutFailures += 1;
        throw new Error("signout");
      }
    },
    async invalidateHandoffs() {
      calls.push("handoffs");
      if (options.handoff === "throw") throw new Error("handoff");
      return 1;
    },
  };
  return {
    calls,
    ports,
    stored: () => stored,
    metadata: () => metadata,
  };
}

test("verified unlink clears federated metadata, revokes the link, and does not delete saved research", async () => {
  const state = harness(verifiedLink());
  const result = await executeSpecialistRevocation(command(), state.ports);
  assert.deepEqual(state.calls, [
    "consume",
    "read",
    "writeLink",
    "writeMetadata",
    "signOut",
    "handoffs",
  ]);
  assert.deepEqual(result, {
    ok: true,
    clearAuthCookies: true,
    sessionGeneration: 5,
    savedResearchDeleted: false,
  });
  assert.equal(state.stored()?.revokedAt, NOW);
  assert.equal(state.stored()?.sessionGeneration, 5);
  assert.deepEqual(state.metadata(), {
    provider: "email",
    providers: ["email"],
    portal_role: "owner",
  });
  const oldSession = customerResearchDecisionFromLink(
    { mth_federated: true, session_generation: 4 },
    { method: "verified_ownership", revoked: true, sessionGeneration: 5, revokedBeforeAt: 1_800 },
  );
  assert.deepEqual(oldSession, { ok: false, reason: "LINK_REVOKED" });
  const nativeSignIn = customerResearchDecisionFromLink(state.metadata(), {
    method: "verified_ownership",
    revoked: true,
    sessionGeneration: 5,
    revokedBeforeAt: 1_800,
  });
  assert.deepEqual(nativeSignIn, { ok: true, reason: "ALLOW" });
});

test("a shell unlink keeps the federated marker and a later native-looking read stays denied", async () => {
  const state = harness(shellLink());
  const result = await executeSpecialistRevocation(command({ jti: "revoke-shell" }), state.ports);
  assert.equal(result.ok, true);
  assert.equal(result.savedResearchDeleted, false);
  assert.equal(state.metadata()?.mth_federated, true);
  assert.equal(state.metadata()?.session_generation, 5);
  assert.equal(state.metadata()?.mth_provision_ask_sub, "ask-subject");
  assert.equal(state.metadata()?.provider, "email");
  const revoked: ConsumerLinkState = {
    method: "new_specialist_account",
    revoked: true,
    sessionGeneration: 5,
    revokedBeforeAt: 1_800,
  };
  assert.deepEqual(customerResearchDecisionFromLink({ provider: "email" }, revoked), {
    ok: false,
    reason: "LINK_REVOKED",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink({ mth_federated: true, session_generation: 4 }, revoked),
    { ok: false, reason: "LINK_REVOKED" },
  );
});

test("sign-out bumps generation without clearing the link or stripping metadata", async () => {
  const state = harness(verifiedLink());
  const result = await executeSpecialistRevocation(
    command({ unlink: false, jti: "signout-1" }),
    state.ports,
  );
  assert.equal(result.ok, true);
  assert.equal(state.stored()?.revokedAt, null);
  assert.equal(state.stored()?.sessionGeneration, 5);
  assert.equal(state.metadata()?.mth_federated, true);
  assert.equal(state.metadata()?.mth_provision_ask_sub, "ask-subject");
  assert.equal(state.metadata()?.session_generation, 5);
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { mth_federated: true, session_generation: 4 },
      {
        method: "verified_ownership",
        revoked: false,
        sessionGeneration: 5,
        revokedBeforeAt: 1_800,
      },
      1_900,
    ),
    { ok: false, reason: "SESSION_GENERATION_MISMATCH" },
  );
});

test("replay, an already revoked link, and a failed link write do not continue", async () => {
  const replay = harness(verifiedLink(), { consume: "replay" });
  assert.deepEqual(await executeSpecialistRevocation(command(), replay.ports), {
    ok: false,
    reason: "replayed",
    savedResearchDeleted: false,
  });
  assert.deepEqual(replay.calls, ["consume"]);

  const revoked = harness({ ...verifiedLink(), revokedAt: NOW });
  const kept = await executeSpecialistRevocation(
    command({ jti: "again", unlink: false }),
    revoked.ports,
  );
  assert.equal(kept.ok, false);
  if (!kept.ok) assert.equal(kept.reason, "link_revoked");
  assert.deepEqual(revoked.calls, ["consume", "read"]);
  assert.equal(revoked.stored()?.revokedAt, NOW);
  assert.equal(revoked.metadata()?.mth_federated, true);

  const failed = harness(verifiedLink(), { writeLink: "throw" });
  const writeFail = await executeSpecialistRevocation(command({ jti: "write-fail" }), failed.ports);
  assert.equal(writeFail.ok, false);
  if (!writeFail.ok) assert.equal(writeFail.reason, "link_write_failed");
  assert.deepEqual(failed.calls, ["consume", "read", "writeLink"]);

  const unread = harness(verifiedLink(), { read: "throw" });
  const unreadResult = await executeSpecialistRevocation(command({ jti: "unread" }), unread.ports);
  assert.equal(unreadResult.ok, false);
  if (!unreadResult.ok) assert.equal(unreadResult.reason, "link_unreadable");
  assert.deepEqual(unread.calls, ["consume", "read"]);

  const missing = harness(null);
  const missingResult = await executeSpecialistRevocation(
    command({ jti: "missing" }),
    missing.ports,
  );
  assert.equal(missingResult.ok, false);
  if (!missingResult.ok) assert.equal(missingResult.reason, "link_missing");
  const claimsResult = await executeSpecialistRevocation(
    command({ jti: "", askSub: "ask-subject" }),
    missing.ports,
  );
  assert.equal(claimsResult.ok, false);
  if (!claimsResult.ok) assert.equal(claimsResult.reason, "claims_rejected");
  assert.equal(missing.calls.includes("writeMetadata"), false);
});

test("a metadata failure still signs out and invalidates handoffs", async () => {
  const state = harness(verifiedLink(), { writeMetadata: "throw" });
  const result = await executeSpecialistRevocation(command({ jti: "meta-fail" }), state.ports);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "metadata_write_failed");
    assert.equal(result.clearAuthCookies, true);
    assert.equal(result.savedResearchDeleted, false);
  }
  assert.deepEqual(state.calls, [
    "consume",
    "read",
    "writeLink",
    "writeMetadata",
    "signOut",
    "handoffs",
  ]);
  const signedOut = harness(verifiedLink(), { signOut: "throw" });
  const signOut = await executeSpecialistRevocation(
    command({ jti: "signout-fail" }),
    signedOut.ports,
  );
  assert.equal(signOut.ok, false);
  if (!signOut.ok) assert.equal(signOut.reason, "sign_out_failed");
  assert.equal(signedOut.calls.at(-1), "handoffs");
});

test("an interrupted verified unlink can be recovered without restoring federated access or deleting research", async () => {
  const state = harness(verifiedLink(), { writeMetadata: "throw-once" });
  const interrupted = await executeSpecialistRevocation(command({ jti: "partial" }), state.ports);
  assert.equal(interrupted.ok, false);
  if (!interrupted.ok) {
    assert.equal(interrupted.reason, "metadata_write_failed");
    assert.equal(interrupted.clearAuthCookies, true);
    assert.equal(interrupted.savedResearchDeleted, false);
  }
  assert.equal(state.stored()?.revokedAt, NOW);
  assert.equal(state.stored()?.sessionGeneration, 5);
  assert.equal(state.metadata()?.mth_federated, true);
  assert.equal(state.calls.filter((call) => call === "writeLink").length, 1);

  const replay = await executeSpecialistRevocation(command({ jti: "partial" }), state.ports);
  assert.deepEqual(replay, { ok: false, reason: "replayed", savedResearchDeleted: false });

  const recovered = await executeSpecialistRevocation(command({ jti: "recover-1" }), state.ports);
  assert.deepEqual(recovered, {
    ok: true,
    clearAuthCookies: true,
    sessionGeneration: 5,
    savedResearchDeleted: false,
  });
  assert.equal(state.stored()?.revokedAt, NOW);
  assert.equal(state.stored()?.sessionGeneration, 5);
  assert.equal(state.calls.filter((call) => call === "writeLink").length, 1);
  assert.equal(state.metadata()?.mth_federated, undefined);
  assert.equal(state.metadata()?.session_generation, undefined);
  assert.equal(state.metadata()?.mth_provision_ask_sub, undefined);
  assert.equal(state.metadata()?.provider, "email");
  const revokedLink: ConsumerLinkState = {
    method: "verified_ownership",
    revoked: true,
    sessionGeneration: 5,
    revokedBeforeAt: 1_800,
  };
  assert.deepEqual(
    customerResearchDecisionFromLink({ mth_federated: true, session_generation: 4 }, revokedLink),
    { ok: false, reason: "LINK_REVOKED" },
  );
  assert.deepEqual(customerResearchDecisionFromLink(state.metadata(), revokedLink), {
    ok: true,
    reason: "ALLOW",
  });

  const repeated = await executeSpecialistRevocation(command({ jti: "recover-2" }), state.ports);
  assert.deepEqual(repeated, {
    ok: true,
    clearAuthCookies: true,
    sessionGeneration: 5,
    savedResearchDeleted: false,
  });
  assert.equal(state.calls.filter((call) => call === "writeLink").length, 1);
  assert.equal(state.metadata()?.mth_federated, undefined);
  assert.equal(state.stored()?.revokedAt, NOW);
});

test("an interrupted shell unlink recovery keeps the revoked shell denied", async () => {
  const state = harness(shellLink(), { signOut: "throw-once" });
  const interrupted = await executeSpecialistRevocation(
    command({ jti: "shell-partial" }),
    state.ports,
  );
  assert.equal(interrupted.ok, false);
  if (!interrupted.ok) assert.equal(interrupted.reason, "sign_out_failed");
  assert.equal(interrupted.savedResearchDeleted, false);
  const recovered = await executeSpecialistRevocation(
    command({ jti: "shell-recover" }),
    state.ports,
  );
  assert.equal(recovered.ok, true);
  assert.equal(recovered.savedResearchDeleted, false);
  assert.equal(state.stored()?.revokedAt, NOW);
  assert.equal(state.stored()?.sessionGeneration, 5);
  assert.equal(state.calls.filter((call) => call === "writeLink").length, 1);
  assert.equal(state.metadata()?.mth_federated, true);
  assert.equal(state.metadata()?.session_generation, 5);
  assert.equal(state.metadata()?.mth_provision_ask_sub, "ask-subject");
  const revoked: ConsumerLinkState = {
    method: "new_specialist_account",
    revoked: true,
    sessionGeneration: 5,
    revokedBeforeAt: 1_800,
  };
  assert.deepEqual(customerResearchDecisionFromLink({ provider: "email" }, revoked), {
    ok: false,
    reason: "LINK_REVOKED",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink({ mth_federated: true, session_generation: 5 }, revoked),
    { ok: false, reason: "LINK_REVOKED" },
  );
});

test("the same assertion jti cannot revoke twice", async () => {
  const state = harness(verifiedLink());
  const first = await executeSpecialistRevocation(command({ jti: "once" }), state.ports);
  const second = await executeSpecialistRevocation(command({ jti: "once" }), state.ports);
  assert.equal(first.ok, true);
  assert.deepEqual(second, { ok: false, reason: "replayed", savedResearchDeleted: false });
  assert.equal(state.calls.filter((call) => call === "writeLink").length, 1);
});

test("revoke succeeds with 200 when the handoffs table is missing, and other errors still return 503", async () => {
  const missing = harness(verifiedLink());
  missing.ports.invalidateHandoffs = async () =>
    contractorHandoffInvalidationCount(null, {
      code: "PGRST205",
      message: "Could not find the table 'public.network_auth_handoffs' in the schema cache",
    });
  const missingResult = await executeSpecialistRevocationFromRequest({
    body: {},
    verifier: async () => ({ ok: true, command: command({ jti: "missing-handoffs" }) }),
    ports: missing.ports,
  });
  assert.equal(missingResult.status, 200);
  assert.equal(missingResult.body.ok, true);
  assert.equal(missingResult.body.reason, "revoked");

  const postgresMissing = harness(verifiedLink());
  postgresMissing.ports.invalidateHandoffs = async () =>
    contractorHandoffInvalidationCount(null, {
      code: "42P01",
      message: 'relation "public.network_auth_handoffs" does not exist',
    });
  const postgresResult = await executeSpecialistRevocationFromRequest({
    body: {},
    verifier: async () => ({ ok: true, command: command({ jti: "missing-handoffs-pg" }) }),
    ports: postgresMissing.ports,
  });
  assert.equal(postgresResult.status, 200);

  const other = harness(verifiedLink());
  other.ports.invalidateHandoffs = async () =>
    contractorHandoffInvalidationCount(null, {
      code: "42501",
      message: "permission denied for table network_auth_handoffs",
    });
  const otherResult = await executeSpecialistRevocationFromRequest({
    body: {},
    verifier: async () => ({ ok: true, command: command({ jti: "handoff-denied" }) }),
    ports: other.ports,
  });
  assert.equal(otherResult.status, 503);
  assert.equal(otherResult.body.ok, false);
  assert.equal(otherResult.body.reason, "handoff_failed");
});

test("a does-not-exist message with a different or empty code still returns 503", async () => {
  for (const [jti, error] of [
    [
      "handoff-p0001",
      {
        code: "P0001",
        message: "referenced network_auth_handoffs session does not exist",
      },
    ],
    [
      "handoff-empty-code",
      {
        message: 'relation "public.network_auth_handoffs" does not exist',
      },
    ],
    [
      "handoff-schema-cache-text",
      {
        code: "57014",
        message: "canceling statement; network_auth_handoffs schema cache timeout",
      },
    ],
  ] as const) {
    const state = harness(verifiedLink());
    state.ports.invalidateHandoffs = async () => contractorHandoffInvalidationCount(null, error);
    const result = await executeSpecialistRevocationFromRequest({
      body: {},
      verifier: async () => ({ ok: true, command: command({ jti }) }),
      ports: state.ports,
    });
    assert.equal(result.status, 503);
    assert.equal(result.body.ok, false);
    assert.equal(result.body.reason, "handoff_failed");
  }
});

test("a missing production verifier does not call revocation ports", async () => {
  let called = false;
  const ports: RevocationPorts = {
    async consumeAssertion() {
      called = true;
      return "new";
    },
    async readLink() {
      called = true;
      return null;
    },
    async writeLink() {
      called = true;
    },
    async writeMetadata() {
      called = true;
    },
    async globalSignOut() {
      called = true;
    },
    async invalidateHandoffs() {
      called = true;
      return 0;
    },
  };
  const blocked = await executeSpecialistRevocationFromRequest({
    body: { assertion: "x", signature: "y", nonceCookie: "z" },
    verifier: productionRevokeVerifier({}),
    ports,
  });
  assert.equal(blocked.status, 404);
  assert.equal(blocked.body.reason, "production_verifier_not_configured");
  assert.equal(blocked.clearAuthCookies, false);
  assert.equal(called, false);
  const rejected = await executeSpecialistRevocationFromRequest({
    body: {},
    verifier: async () => ({ ok: false, status: 403, reason: "signature_rejected" }),
    ports,
  });
  assert.equal(rejected.status, 403);
  assert.equal(called, false);
});

test("a production verifier accepts only a production-audience revoke assertion", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicSpki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const now = 1_766_188_800_000;
  const nonce = "browser-nonce";
  const { createHash } = await import("node:crypto");
  const claims = {
    aud: "https://www.contractortrusthub.com",
    centralExp: now + 60_000,
    contract: "mth-specialist-identity/1",
    email: "",
    emailVerified: false,
    exp: now + 60_000,
    iat: now,
    jti: "revoke-live-shape",
    keyId: "mth-specialist-identity/1",
    nonceHash: createHash("sha256").update(nonce).digest("hex"),
    purpose: "contractor.session:revoke",
    sub: "ask-subject",
    unlink: true,
  };
  const assertion = JSON.stringify(claims);
  const signature = sign(null, Buffer.from(assertion), privateKey).toString("base64");
  const verifier = productionRevokeVerifier(
    { MTH_SPECIALIST_IDENTITY_VERIFY_KEY: publicSpki },
    now,
  );
  assert.ok(verifier);
  const accepted = await verifier({ assertion, signature, nonceCookie: nonce });
  assert.equal(accepted.ok, true);
  if (accepted.ok) assert.equal(accepted.command.unlink, true);
  const synthetic = { ...claims, aud: "https://synthetic.contractortrusthub.test" };
  const syntheticBody = JSON.stringify(synthetic);
  const syntheticSignature = sign(null, Buffer.from(syntheticBody), privateKey).toString("base64");
  const refused = await verifier({
    assertion: syntheticBody,
    signature: syntheticSignature,
    nonceCookie: nonce,
  });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.reason, "audience_rejected");
});

test("GoTrue metadata writes null out removed federated keys and revocation stays wired", () => {
  assert.deepEqual(appMetadataWriteForGoTrueMerge({ provider: "email", providers: ["email"] }), {
    provider: "email",
    providers: ["email"],
    mth_federated: null,
    session_generation: null,
    mth_provision_ask_sub: null,
  });
  const kept = appMetadataWriteForGoTrueMerge({
    provider: "email",
    mth_federated: true,
    session_generation: 5,
    mth_provision_ask_sub: "ask-subject",
  });
  assert.equal(kept.mth_federated, true);
  assert.equal(kept.session_generation, 5);
  const route = readFileSync(
    new URL("../../../app/api/specialist-identity/revoke/route.ts", import.meta.url),
    "utf8",
  );
  const admin = readFileSync(new URL("./specialist-revocation-admin.ts", import.meta.url), "utf8");
  const executor = readFileSync(new URL("./specialist-revocation.ts", import.meta.url), "utf8");
  assert.equal(route.includes("executeSpecialistRevocationFromRequest"), true);
  assert.equal(route.includes("productionRevocationPorts"), true);
  assert.equal(route.includes("supabaseAuthCookieNames"), true);
  assert.equal(route.includes("specialist-identity-test-only-key"), false);
  assert.equal(executor.includes("stripFederatedAppMetadata"), true);
  assert.equal(executor.includes("planVerifiedOwnershipUnlink"), true);
  assert.equal(admin.includes("mth_revoke_contractor_sessions"), true);
  assert.equal(admin.includes("consumed_assertions"), true);
  assert.equal(admin.includes("network_auth_handoffs"), true);
  assert.equal(admin.includes("appMetadataWriteForGoTrueMerge"), true);
  assert.equal(admin.includes("specialist-identity-test-only-key"), false);
  assert.deepEqual(
    supabaseAuthCookieNames([
      "sb-project-auth-token",
      "sb-project-auth-token.0",
      "other",
      "sb-project-extra",
    ]),
    ["sb-project-auth-token", "sb-project-auth-token.0"],
  );
});
