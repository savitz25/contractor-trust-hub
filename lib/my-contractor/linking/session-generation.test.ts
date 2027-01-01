import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  CONTRACTOR_ACCESS_JWT_MAX_SECONDS,
  classifyIdentityLinkRead,
  customerResearchDecision,
  customerResearchDecisionFromLink,
  identityStoreMissing,
  identityStoreUnavailable,
  linkReadWhenIdentityReaderUnavailable,
  planVerifiedOwnershipUnlink,
  recordSessionGeneration,
  researchMutationAllowed,
  stripFederatedAppMetadata,
  unappliedDraftSessionIsActive,
  type ConsumerLinkState,
} from "./session-generation";

const activeVerified: ConsumerLinkState = {
  method: "verified_ownership",
  revoked: false,
  sessionGeneration: 2,
  revokedBeforeAt: 1_700,
};

test("a short token bound is recorded and is not the revocation mechanism", () => {
  assert.equal(CONTRACTOR_ACCESS_JWT_MAX_SECONDS, 600);
  const minted = recordSessionGeneration({ provider: "email" }, 2);
  assert.equal(minted.session_generation, 2);
  assert.equal(minted.provider, "email");
  assert.deepEqual(
    researchMutationAllowed({
      jwtExpiresInSeconds: 60,
      claimGeneration: 2,
      linkGeneration: 2,
      linkPresent: true,
      linkRevoked: true,
    }),
    { ok: false, reason: "revoked" },
  );
});

test("native Move sign-in is allowed with no link and after verified unlink", () => {
  assert.deepEqual(customerResearchDecision({}), { ok: true, reason: "ALLOW" });
  assert.deepEqual(customerResearchDecision(null), { ok: true, reason: "ALLOW" });
  assert.deepEqual(customerResearchDecision({ provider: "email" }), { ok: true, reason: "ALLOW" });
  assert.deepEqual(customerResearchDecisionFromLink({ provider: "email" }, null), {
    ok: true,
    reason: "ALLOW",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink({ provider: "email" }, { ...activeVerified, revoked: true }),
    { ok: true, reason: "ALLOW" },
  );
  assert.deepEqual(customerResearchDecisionFromLink({ provider: "email" }, activeVerified), {
    ok: true,
    reason: "ALLOW",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { provider: "email", mth_federated: null, session_generation: null },
      null,
    ),
    { ok: true, reason: "ALLOW" },
  );
});

test("an unreadable, ambiguous, or failed link read is denied for native and federated sessions", () => {
  for (const link of ["malformed", "ambiguous", "query_failed", "store_unavailable"] as const) {
    assert.equal(customerResearchDecisionFromLink({ provider: "email" }, link).ok, false, link);
    assert.equal(
      customerResearchDecisionFromLink({ mth_federated: true, session_generation: 2 }, link).ok,
      false,
      link,
    );
  }
  assert.deepEqual(customerResearchDecisionFromLink({ provider: "email" }, "ambiguous"), {
    ok: false,
    reason: "LINK_AMBIGUOUS",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { mth_federated: true, session_generation: 2 },
      "query_failed",
    ),
    { ok: false, reason: "LINK_QUERY_FAILED" },
  );
  assert.deepEqual(customerResearchDecisionFromLink({ mth_federated: "true" }, null), {
    ok: false,
    reason: "LINK_MISSING",
  });
  assert.deepEqual(customerResearchDecisionFromLink("not-json", null), {
    ok: false,
    reason: "LINK_MISSING",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink({ mth_federated: true, session_generation: 2 }, null),
    { ok: false, reason: "LINK_MISSING" },
  );
});

test("link query classification fails closed without a database connection", () => {
  const row = {
    method: "verified_ownership",
    revoked_at: "2026-12-20T00:00:00.000Z",
    session_generation: 2,
    revoked_before_at: "2026-12-20T00:00:00.000Z",
  };
  assert.equal(classifyIdentityLinkRead({ data: null, error: null }), null);
  assert.equal(
    classifyIdentityLinkRead({
      data: null,
      error: { code: "42P01", message: 'relation "public.consumer_identity_links" does not exist' },
    }),
    "store_not_installed",
  );
  assert.equal(
    classifyIdentityLinkRead({ data: null, error: { code: "PGRST205", message: "schema cache" } }),
    "store_unavailable",
  );
  assert.equal(
    classifyIdentityLinkRead({ data: null, error: { code: "PGRST116", message: "multiple rows" } }),
    "ambiguous",
  );
  assert.equal(classifyIdentityLinkRead({ data: [row, row], error: null }), "ambiguous");
  assert.equal(
    classifyIdentityLinkRead({
      data: null,
      error: { code: "57014", message: "canceling statement" },
    }),
    "query_failed",
  );
  assert.equal(
    classifyIdentityLinkRead({
      data: { method: "email_match", session_generation: 1 },
      error: null,
    }),
    "malformed",
  );
  assert.equal(
    classifyIdentityLinkRead({ data: { ...row, revoked_before_at: "not-a-time" }, error: null }),
    "malformed",
  );
  const readable = classifyIdentityLinkRead({ data: row, error: null });
  assert.equal(typeof readable, "object");
  assert.equal(customerResearchDecisionFromLink({ provider: "email" }, readable).ok, true);
  assert.equal(
    customerResearchDecisionFromLink({ mth_federated: true, session_generation: 2 }, readable).ok,
    false,
  );
});

test("an identity-store error does not accept a revoked specialist session as native", () => {
  const revokedShell: ConsumerLinkState = {
    method: "new_specialist_account",
    revoked: true,
    sessionGeneration: 4,
    revokedBeforeAt: 1_800,
  };
  const relationMissing = {
    code: "42P01",
    message: 'relation "public.consumer_identity_links" does not exist',
  };
  const bareMissing = { code: "42P01", message: "does not exist" };
  const missingColumn = {
    code: "42703",
    message: "column consumer_identity_links.revoked_before_at does not exist",
  };
  const columnCodedAsRelation = {
    code: "42P01",
    message: "column consumer_identity_links.revoked_before_at does not exist",
  };
  const schemaCache = { code: "PGRST204", message: "Could not query the schema cache" };
  assert.equal(identityStoreMissing(relationMissing), true);
  assert.equal(identityStoreMissing(bareMissing), false);
  assert.equal(identityStoreMissing(missingColumn), false);
  assert.equal(identityStoreMissing(columnCodedAsRelation), false);
  assert.equal(identityStoreUnavailable(missingColumn), true);
  assert.equal(identityStoreUnavailable(columnCodedAsRelation), true);
  assert.equal(identityStoreUnavailable(schemaCache), true);
  assert.equal(identityStoreUnavailable(relationMissing), false);
  assert.equal(
    classifyIdentityLinkRead({ data: null, error: relationMissing }),
    "store_not_installed",
  );
  assert.equal(classifyIdentityLinkRead({ data: null, error: bareMissing }), "query_failed");
  assert.equal(classifyIdentityLinkRead({ data: null, error: missingColumn }), "store_unavailable");
  assert.equal(classifyIdentityLinkRead({ data: null, error: schemaCache }), "store_unavailable");
  assert.equal(
    classifyIdentityLinkRead({ data: null, error: { code: "PGRST205", message: "schema cache" } }),
    "store_unavailable",
  );
  assert.deepEqual(customerResearchDecisionFromLink({ provider: "email" }, "store_not_installed"), {
    ok: true,
    reason: "ALLOW",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { provider: "email", mth_provision_ask_sub: "ask-subject" },
      "store_not_installed",
    ),
    { ok: false, reason: "LINK_MISSING" },
  );
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { provider: "email", mth_provision_ask_sub: "ask-subject" },
      null,
    ),
    { ok: false, reason: "LINK_MISSING" },
  );
  assert.deepEqual(customerResearchDecisionFromLink({ provider: "email" }, "store_unavailable"), {
    ok: false,
    reason: "LINK_STORE_UNAVAILABLE",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { mth_federated: true, session_generation: 4 },
      "store_unavailable",
    ),
    { ok: false, reason: "LINK_STORE_UNAVAILABLE" },
  );
  assert.equal(linkReadWhenIdentityReaderUnavailable(), "store_unavailable");
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { provider: "email" },
      linkReadWhenIdentityReaderUnavailable(),
    ),
    { ok: false, reason: "LINK_STORE_UNAVAILABLE" },
  );
  assert.deepEqual(customerResearchDecisionFromLink({ provider: "email" }, revokedShell), {
    ok: false,
    reason: "LINK_REVOKED",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { provider: "email", mth_provision_ask_sub: "ask-subject" },
      { ...revokedShell, revoked: false },
    ),
    { ok: false, reason: "SESSION_GENERATION_MISMATCH" },
  );
  const identitySql = readFileSync(
    new URL(
      "../../../schema/drafts/contractor-ask-linking-identity-NOT-APPLIED.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.equal(identitySql.includes("mth_internal.mth_session_is_active"), true);
  assert.equal(identitySql.includes("mth_provision_ask_sub"), true);
  const sessionSource = readFileSync(new URL("./session-generation.ts", import.meta.url), "utf8");
  assert.equal(sessionSource.includes("linkReadWhenIdentityReaderUnavailable"), true);
  assert.equal(sessionSource.includes("export function isFederatedMetadata"), true);
});

test("the unapplied session predicate fails closed for a stale generation and a provision stamp", () => {
  const active = { revoked: false, sessionGeneration: 1, revokedBeforeAt: 1_700 };
  assert.equal(
    unappliedDraftSessionIsActive({ appMetadata: { provider: "email" }, link: null, iat: 1_800 }),
    true,
  );
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: { provider: "email", mth_provision_ask_sub: "ask-subject" },
      link: null,
      iat: 1_800,
    }),
    false,
  );
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: { mth_federated: true, session_generation: 0 },
      link: { revoked: true, sessionGeneration: 1, revokedBeforeAt: 1_800 },
      iat: 1_900,
    }),
    false,
  );
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: { mth_federated: true, session_generation: 0 },
      link: active,
      iat: 1_800,
    }),
    false,
  );
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: { mth_federated: true, session_generation: 1 },
      link: active,
      iat: 1_800,
    }),
    true,
  );
});

test("a federated claim without a matching active link is denied", () => {
  assert.deepEqual(customerResearchDecision({ mth_federated: true, session_generation: 2 }), {
    ok: false,
    reason: "LINK_MISSING",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink({ mth_federated: true, session_generation: 2 }, null),
    { ok: false, reason: "LINK_MISSING" },
  );
  assert.deepEqual(
    customerResearchDecisionFromLink({ mth_federated: true, session_generation: 2 }, "malformed"),
    { ok: false, reason: "LINK_UNREADABLE" },
  );
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { mth_federated: true, session_generation: 2 },
      { ...activeVerified, revoked: true },
      1_800,
    ),
    { ok: false, reason: "LINK_REVOKED" },
  );
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { mth_federated: true, session_generation: 1 },
      activeVerified,
      1_800,
    ),
    { ok: false, reason: "SESSION_GENERATION_MISMATCH" },
  );
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { mth_federated: true, session_generation: 2 },
      activeVerified,
      1_699,
    ),
    { ok: false, reason: "SESSION_REVOKED_BEFORE_IAT" },
  );
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { mth_federated: true, session_generation: 2 },
      activeVerified,
      1_700,
    ),
    { ok: true, reason: "ALLOW" },
  );
});

test("an unlinked provisioned shell is denied and an active one is allowed", () => {
  const shell: ConsumerLinkState = {
    method: "new_specialist_account",
    revoked: true,
    sessionGeneration: 1,
    revokedBeforeAt: 1_800,
  };
  assert.deepEqual(customerResearchDecisionFromLink({ provider: "email" }, shell), {
    ok: false,
    reason: "LINK_REVOKED",
  });
  assert.deepEqual(
    customerResearchDecisionFromLink({ provider: "email" }, { ...shell, revoked: false }),
    { ok: true, reason: "ALLOW" },
  );
});

test("unlink strips federated metadata, keeps the tombstone, and does not delete saved research", () => {
  const planned = planVerifiedOwnershipUnlink({ sessionGeneration: 4 }, "2026-12-20T00:00:00.000Z");
  assert.equal(planned.revokedAt, "2026-12-20T00:00:00.000Z");
  assert.equal(planned.sessionGeneration, 5);
  assert.equal(planned.deletesSavedResearch, false);
  const stripped = stripFederatedAppMetadata({
    provider: "email",
    providers: ["email"],
    mth_federated: true,
    session_generation: 4,
    mth_provision_ask_sub: "ask-subject",
  });
  assert.deepEqual(stripped, { provider: "email", providers: ["email"] });
});
