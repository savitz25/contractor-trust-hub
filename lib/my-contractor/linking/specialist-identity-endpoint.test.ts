import assert from "node:assert/strict";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  SYNTHETIC_TEST_PRIVATE_PKCS8,
  SYNTHETIC_TEST_PUBLIC_SPKI,
} from "./specialist-identity-test-only-key";
import {
  CONTRACTOR_ACCESS_JWT_MAX_SECONDS,
  postSpecialistConsume,
  postSpecialistSessionRevoke,
  rememberVerifiedLink,
  resetSyntheticContractorIdentity,
  selectExistingByEmail,
  specialistSession,
} from "./specialist-identity-endpoint";

const PRIVATE = SYNTHETIC_TEST_PRIVATE_PKCS8;
const PUBLIC = SYNTHETIC_TEST_PUBLIC_SPKI;
const ENV = { MTH_SPECIALIST_IDENTITY_SYNTHETIC: "local-test" };

function consume(input: unknown, env: Record<string, string | undefined> = ENV) {
  return postSpecialistConsume(input, env, PUBLIC);
}

function revokeWithKey(input: unknown, env: Record<string, string | undefined> = ENV) {
  return postSpecialistSessionRevoke(input, env, PUBLIC);
}
const NOW = 1_700_000_000_000;
const COOKIE = "cookie-value";

function nonceHash(cookie: string): string {
  return createHash("sha256").update(cookie).digest("hex");
}

function signed(overrides: Record<string, unknown> = {}) {
  const claims = {
    aud: "https://synthetic.contractortrusthub.test",
    centralExp: NOW + 60 * 60 * 1000,
    contract: "mth-specialist-identity/1",
    email: "",
    emailVerified: false,
    exp: NOW + 60_000,
    iat: NOW,
    jti: "jti-1",
    keyId: "mth-specialist-identity/1",
    nonceHash: nonceHash(COOKIE),
    purpose: "contractor.workspace:continue",
    sub: "central-a",
    unlink: false,
    ...overrides,
  };
  const body = JSON.stringify(claims);
  const key = createPrivateKey({
    key: Buffer.from(PRIVATE, "base64"),
    format: "der",
    type: "pkcs8",
  });
  return {
    assertion: body,
    signature: sign(null, Buffer.from(body), key).toString("base64"),
    nonceCookie: COOKIE,
    now: NOW,
  };
}

test("a missing verification key does not accept the synthetic signature", () => {
  resetSyntheticContractorIdentity();
  const refused = postSpecialistConsume(signed(), ENV);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.reason, "signature_rejected");
  const revoked = postSpecialistSessionRevoke(signed({ purpose: "contractor.session:revoke" }), ENV);
  assert.equal(revoked.status, 403);
  assert.equal(revoked.body.reason, "signature_rejected");
});

test("production identity modules do not embed the synthetic key material", () => {
  const endpoint = readFileSync(
    new URL("./specialist-identity-endpoint.ts", import.meta.url),
    "utf8",
  );
  const production = readFileSync(
    new URL("./specialist-identity-production.ts", import.meta.url),
    "utf8",
  );
  const consumeRoute = readFileSync(
    new URL("../../../app/api/specialist-identity/consume/route.ts", import.meta.url),
    "utf8",
  );
  const revokeRoute = readFileSync(
    new URL("../../../app/api/specialist-identity/revoke/route.ts", import.meta.url),
    "utf8",
  );
  for (const source of [endpoint, production, consumeRoute, revokeRoute]) {
    assert.equal(source.includes(SYNTHETIC_TEST_PRIVATE_PKCS8), false);
    assert.equal(source.includes(SYNTHETIC_TEST_PUBLIC_SPKI), false);
    assert.equal(source.includes("specialist-identity-test-only-key"), false);
  }
});

test("a verified new customer is created, a collision is not linked, and an unverified email is refused", () => {
  resetSyntheticContractorIdentity();
  assert.equal(selectExistingByEmail().reason, "email_lookup_refused");
  assert.equal(selectExistingByEmail().selectedSpecialistSubject, null);
  const unverified = consume(
    signed({ jti: "jti-unverified", email: "same@example.com", emailVerified: false }),
    ENV,
  );
  assert.equal(unverified.status, 403);
  assert.equal(unverified.body.reason, "email_unverified");
  assert.equal(
    consume(signed({ jti: "jti-unverified", email: "same@example.com", emailVerified: true }), ENV)
      .body.reason,
    "replayed",
  );
  const collision = consume(
    {
      ...signed({ jti: "jti-collision", email: "same@example.com", emailVerified: true }),
      existingSpecialistSubjectForEmail: "move-existing",
    },
    ENV,
  );
  assert.equal(collision.status, 403);
  assert.equal(collision.body.reason, "proof_required");
  assert.equal(collision.body.accountOutcome, "proof_screen");
  assert.equal(collision.body.specialistSubject, null);
  assert.equal(collision.body.registrationRequired, false);
  assert.equal(collision.body.specialistLoginRequired, true);
  const opened = consume(
    signed({ jti: "jti-new", email: "same@example.com", emailVerified: true }),
    ENV,
  );
  assert.equal(opened.status, 200);
  assert.match(
    String(opened.body.specialistSubject),
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );
  assert.equal(opened.body.provisionOrder, "user_then_link");
  assert.notEqual(opened.body.specialistSubject, "new:central-a");
  assert.notEqual(opened.body.specialistSubject, "move-existing");
  assert.equal(opened.body.registrationRequired, false);
  assert.equal(opened.body.specialistLoginRequired, false);
  assert.equal(opened.body.accountOutcome, "new_specialist_account");
  assert.equal(opened.body.emailLookup, "refused");
  assert.equal(
    opened.body.appMetadata &&
      (opened.body.appMetadata as { session_generation: number }).session_generation,
    0,
  );
  const accessWindow = Number(opened.body.contractorAccessExpiresAt) - NOW;
  assert.ok(accessWindow <= CONTRACTOR_ACCESS_JWT_MAX_SECONDS * 1000);
  assert.equal(
    consume(signed({ jti: "jti-new", email: "same@example.com", emailVerified: true }), ENV).body
      .reason,
    "replayed",
  );
  assert.equal(
    consume(signed({ jti: "jti-prod", email: "same@example.com", emailVerified: true }), {
      VERCEL_ENV: "production",
      MTH_SPECIALIST_IDENTITY_SYNTHETIC: "local-test",
    }).status,
    404,
  );
});

test("central sign-out refuses the next session before the signed pass expires", () => {
  resetSyntheticContractorIdentity();
  const opened = consume(
    signed({ jti: "jti-open", email: "new@example.com", emailVerified: true }),
    ENV,
  );
  assert.equal(opened.status, 200);
  const sessionId = String(opened.body.sessionId);
  assert.equal(specialistSession(sessionId, NOW + 2_000).ok, true);
  const revoke = signed({
    jti: "jti-revoke",
    purpose: "contractor.session:revoke",
    unlink: false,
    exp: NOW + 60_000,
    centralExp: NOW + 60_000,
  });
  assert.equal(revokeWithKey({ ...revoke, now: NOW + 2_000 }, ENV).status, 200);
  assert.deepEqual(specialistSession(sessionId, NOW + 2_000), { ok: false, reason: "revoked" });
  assert.ok(NOW + 60 * 60 * 1000 > NOW + 2_000);
  const again = consume(
    signed({ jti: "jti-next", email: "new@example.com", emailVerified: true }),
    ENV,
  );
  assert.equal(again.status, 403);
  assert.equal(again.body.reason, "signed_out");
  const fresh = consume(
    {
      ...signed({ jti: "jti-fresh", email: "new@example.com", emailVerified: true }),
      freshCentralSignIn: true,
    },
    ENV,
  );
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.specialistSubject, opened.body.specialistSubject);
  assert.match(
    String(fresh.body.specialistSubject),
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );
  assert.equal(fresh.body.sessionGeneration, 1);
  assert.equal(specialistSession(sessionId, NOW + 2_000).ok, false);
});

test("unlink blocks a later session and a verified link is not replaced by email", () => {
  resetSyntheticContractorIdentity();
  rememberVerifiedLink("central-b", "move-b");
  const opened = consume(
    {
      ...signed({ sub: "central-b", jti: "jti-b", email: "same@example.com", emailVerified: true }),
      existingSpecialistSubjectForEmail: "move-other",
    },
    ENV,
  );
  assert.equal(opened.body.specialistSubject, "move-b");
  assert.equal(opened.body.accountOutcome, "linked");
  const unlink = signed({
    sub: "central-b",
    jti: "jti-unlink",
    purpose: "contractor.session:revoke",
    unlink: true,
    exp: NOW + 60_000,
    centralExp: NOW + 60_000,
  });
  revokeWithKey(unlink, ENV);
  const blocked = consume(
    {
      ...signed({
        sub: "central-b",
        jti: "jti-after",
        email: "same@example.com",
        emailVerified: true,
      }),
      freshCentralSignIn: true,
      existingSpecialistSubjectForEmail: "move-other",
    },
    ENV,
  );
  assert.equal(blocked.body.reason, "revoked");
  assert.notEqual(blocked.body.specialistSubject, "move-other");
});
