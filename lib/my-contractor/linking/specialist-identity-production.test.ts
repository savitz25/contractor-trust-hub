import assert from "node:assert/strict";
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  PRODUCTION_ASK_ISSUER,
  PRODUCTION_CONTRACTOR_AUDIENCE,
  productionLinkingStatus,
  redeemProductionSpecialistAssertion,
  type ProductionConsumePorts,
} from "./specialist-identity-production";

const NOW = 1_700_000_000_000;
const COOKIE = "cookie-value";

function pair() {
  const generated = generateKeyPairSync("ed25519");
  return {
    privatePkcs8: generated.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    publicSpki: generated.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
}

function nonceHash(cookie: string): string {
  return createHash("sha256").update(cookie).digest("hex");
}

function signed(publicSpki: string, privatePkcs8: string, overrides: Record<string, unknown> = {}) {
  const claims = {
    aud: PRODUCTION_CONTRACTOR_AUDIENCE,
    centralExp: NOW + 60 * 60 * 1000,
    contract: "mth-specialist-identity/1",
    email: "person@example.com",
    emailVerified: true,
    exp: NOW + 60_000,
    iat: NOW,
    iss: PRODUCTION_ASK_ISSUER,
    jti: "jti-real",
    keyId: "mth-specialist-identity/1",
    nonceHash: nonceHash(COOKIE),
    purpose: "contractor.workspace:continue",
    sub: "ask-subject",
    unlink: false,
    ...overrides,
  };
  const body = JSON.stringify(claims);
  const key = createPrivateKey({
    key: Buffer.from(privatePkcs8, "base64"),
    format: "der",
    type: "pkcs8",
  });
  return {
    assertion: body,
    signature: sign(null, Buffer.from(body), key).toString("base64"),
    nonceCookie: COOKIE,
  };
}

function ports(seed?: {
  tombstone?: "clear" | "replay" | "error";
  link?: "clear" | "absent" | "revoked" | "error";
  email?: "absent" | "exists" | "error";
  provision?: "ready" | "revoked" | "email_exists" | "error";
}): ProductionConsumePorts & { seen: string[]; provisionCalls: number; emailCalls: number } {
  const seen: string[] = [];
  let provisionCalls = 0;
  let emailCalls = 0;
  let linked = seed?.link !== "absent";
  const store = {
    seen,
    get provisionCalls() {
      return provisionCalls;
    },
    get emailCalls() {
      return emailCalls;
    },
    async tombstoneDecision() {
      return seed?.tombstone ?? "clear";
    },
    async linkRevocation() {
      if (seed?.link === "revoked" || seed?.link === "error") return seed.link;
      return linked ? "clear" : "absent";
    },
    async matchingContractorAccount() {
      emailCalls += 1;
      return seed?.email ?? "absent";
    },
    async provisionFirstAccount() {
      provisionCalls += 1;
      const outcome = seed?.provision ?? "ready";
      if (outcome === "ready") linked = true;
      return outcome;
    },
    async consumeJti(_askSub: string, jti: string) {
      if (seen.includes(jti)) return "replay";
      seen.push(jti);
      return "new";
    },
  };
  return store;
}

function enabled(publicSpki: string) {
  return {
    CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true",
    MTH_SPECIALIST_IDENTITY_VERIFY_KEY: publicSpki,
  };
}

test("synthetic mode off with a real Ed25519 key redeems a production assertion", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  assert.equal(productionLinkingStatus(env).ok, true);
  const store = ports();
  const result = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8),
    env,
    store,
    NOW,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.redeemed, true);
  assert.equal(result.body.askSub, "ask-subject");
  assert.equal(result.body.sessionExpiresAt, NOW + 60 * 60 * 1000);
  assert.equal(result.body.contractorAccessExpiresAt, NOW + 600 * 1000);
  assert.ok(Number(result.body.contractorAccessExpiresAt) <= Number(result.body.sessionExpiresAt));
  assert.equal(store.provisionCalls, 0);
  assert.deepEqual(store.seen, ["jti-real"]);
  const production = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-prod" }),
    { ...env, VERCEL_ENV: "production" },
    ports(),
    NOW,
  );
  assert.equal(production.status, 200);
  assert.notEqual(production.body.reason, "synthetic_disabled");
});

test("synthetic mode off fails closed when the linking flag or verification key is missing", async () => {
  const keys = pair();
  const store = ports();
  const missingFlag = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8),
    { MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki },
    store,
    NOW,
  );
  assert.equal(missingFlag.status, 404);
  assert.equal(missingFlag.body.reason, "linking_disabled");
  const missingKey = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8),
    { CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true" },
    store,
    NOW,
  );
  assert.equal(missingKey.status, 503);
  assert.equal(missingKey.body.reason, "linking_unconfigured");
  const invalidKey = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8),
    { CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true", MTH_SPECIALIST_IDENTITY_VERIFY_KEY: "not-a-key" },
    store,
    NOW,
  );
  assert.equal(invalidKey.status, 503);
  assert.equal(invalidKey.body.reason, "linking_unconfigured");
  assert.equal(store.seen.length, 0);
  assert.equal(store.provisionCalls, 0);
});

test("a replayed jti or a revoked ask_sub is refused", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const assertion = signed(keys.publicSpki, keys.privatePkcs8);
  const store = ports();
  assert.equal((await redeemProductionSpecialistAssertion(assertion, env, store, NOW)).status, 200);
  const replay = await redeemProductionSpecialistAssertion(assertion, env, store, NOW);
  assert.equal(replay.status, 401);
  assert.equal(replay.body.reason, "replayed");
  const tombstoned = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-tombstone" }),
    env,
    ports({ tombstone: "replay" }),
    NOW,
  );
  assert.equal(tombstoned.status, 401);
  assert.equal(tombstoned.body.reason, "replayed");
  const revoked = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-revoked", sub: "revoked-subject" }),
    env,
    ports({ link: "revoked" }),
    NOW,
  );
  assert.equal(revoked.status, 401);
  assert.equal(revoked.body.reason, "revoked");
  const wrongNonce = await redeemProductionSpecialistAssertion(
    {
      ...signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-nonce" }),
      nonceCookie: "other-cookie",
    },
    env,
    ports(),
    NOW,
  );
  assert.equal(wrongNonce.status, 403);
  assert.equal(wrongNonce.body.reason, "browser_mismatch");
});

test("an expired or invalid centralExp is rejected and does not open an account", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const store = ports({ link: "absent" });
  const expired = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, {
      jti: "jti-central-expired",
      centralExp: NOW - 120_000,
    }),
    env,
    store,
    NOW,
  );
  assert.equal(expired.status, 403);
  assert.equal(expired.body.reason, "expired");
  const invalid = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-central-invalid", centralExp: "later" }),
    env,
    store,
    NOW,
  );
  assert.equal(invalid.status, 403);
  assert.equal(invalid.body.reason, "claims_rejected");
  assert.equal(store.provisionCalls, 0);
  assert.equal(store.emailCalls, 0);
  assert.deepEqual(store.seen, []);
});

test("a first-time user is provisioned only after the assertion checks, and an existing email is not linked", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const created = ports({ link: "absent", email: "absent" });
  const opened = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-first", sub: "ask-first" }),
    env,
    created,
    NOW,
  );
  assert.equal(opened.status, 200);
  assert.equal(opened.body.accountOutcome, "new_specialist_account");
  assert.equal(created.provisionCalls, 1);
  assert.equal(created.emailCalls, 1);
  assert.deepEqual(created.seen, ["jti-first"]);
  const collision = ports({ link: "absent", email: "exists" });
  const blocked = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, {
      jti: "jti-email",
      sub: "ask-email",
      email: "taken@example.com",
    }),
    env,
    collision,
    NOW,
  );
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.reason, "proof_required");
  assert.equal(blocked.body.accountOutcome, "proof_screen");
  assert.equal(blocked.body.specialistLoginRequired, true);
  assert.equal(blocked.body.createsConsumerAccount, false);
  assert.equal(blocked.body.emailLookup, "refused");
  assert.equal(collision.provisionCalls, 0);
  assert.deepEqual(collision.seen, []);
  const replayStore = ports({ link: "absent" });
  const assertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-replay-first",
    sub: "ask-replay",
  });
  assert.equal(
    (await redeemProductionSpecialistAssertion(assertion, env, replayStore, NOW)).status,
    200,
  );
  const replay = await redeemProductionSpecialistAssertion(assertion, env, replayStore, NOW);
  assert.equal(replay.status, 401);
  assert.equal(replay.body.reason, "replayed");
  assert.equal(replayStore.provisionCalls, 1);
});

test("production redeem provisions through the existing flow and does not read auth.users", () => {
  const admin = readFileSync(new URL("./specialist-revocation-admin.ts", import.meta.url), "utf8");
  const consume = admin.slice(
    admin.indexOf("export function productionConsumePorts"),
    admin.length,
  );
  assert.match(consume, /provisionSpecialist/);
  assert.match(consume, /mth_auth_email_exists/);
  assert.match(consume, /mth_acquire_provision_lease/);
  assert.match(consume, /mth_link_new_specialist_account/);
  assert.match(consume, /session_generation: 0/);
  assert.match(consume, /productionSessionIssuePorts/);
  assert.match(consume, /generateLink/);
  assert.doesNotMatch(consume, /from\(["']auth\.users["']\)/);
  assert.doesNotMatch(consume, /SELECT[\s\S]{0,80}auth\.users/i);
  const route = readFileSync(
    new URL("../../../app/api/specialist-identity/consume/route.ts", import.meta.url),
    "utf8",
  );
  assert.equal(route.includes("Date.now()"), true);
  assert.equal(route.includes("centralSessionExpiresAt"), false);
  assert.equal(route.includes("issueConsumeSession"), true);
});

test("a Move-audience assertion is rejected and the Contractor flag is the only linking gate", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const moved = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, {
      aud: "https://www.movetrusthub.com",
      jti: "jti-move-aud",
    }),
    env,
    ports({ link: "absent" }),
    NOW,
  );
  assert.equal(moved.status, 403);
  assert.equal(moved.body.reason, "audience_rejected");
  const moveFlagOnly = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-move-flag" }),
    {
      MY_TRUSTHUB_SPECIALIST_HANDOFF_ENABLED: "true",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki,
    },
    ports(),
    NOW,
  );
  assert.equal(moveFlagOnly.status, 404);
  assert.equal(moveFlagOnly.body.reason, "linking_disabled");
  const flagOne = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-flag-one" }),
    {
      CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "1",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki,
    },
    ports(),
    NOW,
  );
  assert.equal(flagOne.status, 404);
  assert.equal(flagOne.body.reason, "linking_disabled");
  const production = readFileSync(
    new URL("./specialist-identity-production.ts", import.meta.url),
    "utf8",
  );
  assert.equal(production.includes("MY_TRUSTHUB_SPECIALIST_HANDOFF_ENABLED"), false);
  assert.equal(production.includes("CONTRACTOR_SPECIALIST_HANDOFF_ENABLED"), true);
  assert.equal(production.includes("https://www.contractortrusthub.com"), true);
  assert.equal(production.includes("https://www.movetrusthub.com"), false);
  assert.equal(production.includes("https://www.insurancetrusthub.com"), false);
  assert.equal(production.includes("contractor.workspace:continue"), true);
});

test("an Insurance-audience assertion is rejected", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const insured = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, {
      aud: "https://www.insurancetrusthub.com",
      jti: "jti-insurance-aud",
    }),
    env,
    ports({ link: "absent" }),
    NOW,
  );
  assert.equal(insured.status, 403);
  assert.equal(insured.body.reason, "audience_rejected");
});

test("Lender, Senior, and Investor audiences are rejected", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  for (const [aud, jti] of [
    ["https://www.lendertrusthub.com", "jti-lender-aud"],
    ["https://www.seniortrusthub.com", "jti-senior-aud"],
    ["https://www.investortrusthub.com", "jti-investor-aud"],
  ] as const) {
    const refused = await redeemProductionSpecialistAssertion(
      signed(keys.publicSpki, keys.privatePkcs8, { aud, jti }),
      env,
      ports({ link: "absent" }),
      NOW,
    );
    assert.equal(refused.status, 403);
    assert.equal(refused.body.reason, "audience_rejected");
  }
});

test("flag off returns 404 linking_disabled", async () => {
  const keys = pair();
  const denied = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-flag-off" }),
    { MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki },
    ports(),
    NOW,
  );
  assert.equal(denied.status, 404);
  assert.equal(denied.body.reason, "linking_disabled");
});

test("a missing verify key returns 503 linking_unconfigured", async () => {
  const keys = pair();
  const denied = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-missing-key" }),
    { CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true" },
    ports(),
    NOW,
  );
  assert.equal(denied.status, 503);
  assert.equal(denied.body.reason, "linking_unconfigured");
});

test("an invalid verify key returns 503 linking_unconfigured", async () => {
  const keys = pair();
  const denied = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-invalid-key" }),
    { CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true", MTH_SPECIALIST_IDENTITY_VERIFY_KEY: "not-a-key" },
    ports(),
    NOW,
  );
  assert.equal(denied.status, 503);
  assert.equal(denied.body.reason, "linking_unconfigured");
});
