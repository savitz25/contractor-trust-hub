import assert from "node:assert/strict";
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { HANDOFF_ERROR_COPY, handoffErrorCopy } from "./handoff-error-copy";
import {
  PRODUCTION_ASK_ISSUER,
  PRODUCTION_CONTRACTOR_AUDIENCE,
  type ProductionConsumePorts,
} from "./specialist-identity-production";
import type { ConsumeSessionIssuePorts } from "./specialist-identity-session";
import {
  ASK_HANDOFF_ORIGIN,
  ASK_MINT_URL,
  HANDOFF_NONCE_COOKIE,
  arriveSpecialistHandoff,
  beginSpecialistHandoff,
  handoffNonceHash,
} from "./specialist-identity-handoff";

const NOW = 1_700_000_000_000;
const COOKIE = "cookie-value";
const CONTRACTOR_USER = "11111111-1111-4111-8111-111111111111";
const AUTH_COOKIE = "sb-jhjztnisugdsuliriajp-auth-token";

function pair() {
  const generated = generateKeyPairSync("ed25519");
  return {
    privatePkcs8: generated.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    publicSpki: generated.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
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
    jti: "jti-handoff",
    keyId: "mth-specialist-identity/1",
    nonceHash: createHash("sha256").update(COOKIE).digest("hex"),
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
  };
}

function ports(seed?: {
  link?: "clear" | "absent" | "revoked" | "error";
  email?: "absent" | "exists" | "error";
}): ProductionConsumePorts & { seen: string[]; provisionCalls: number } {
  const seen: string[] = [];
  let provisionCalls = 0;
  let linked = seed?.link !== "absent";
  return {
    seen,
    get provisionCalls() {
      return provisionCalls;
    },
    async tombstoneDecision() {
      return "clear";
    },
    async linkRevocation() {
      if (seed?.link === "revoked" || seed?.link === "error") return seed.link;
      return linked ? "clear" : "absent";
    },
    async matchingContractorAccount() {
      return seed?.email ?? "absent";
    },
    async provisionFirstAccount() {
      provisionCalls += 1;
      linked = true;
      return "ready";
    },
    async consumeJti(_askSub: string, jti: string) {
      if (seen.includes(jti)) return "replay";
      seen.push(jti);
      return "new";
    },
  };
}

function sessionPorts(): ConsumeSessionIssuePorts {
  return {
    async loadActiveLink() {
      return {
        ok: true,
        link: {
          contractorUserId: CONTRACTOR_USER,
          sessionGeneration: 0,
          appMetadata: { session_generation: 0 },
        },
      };
    },
    async writeAppMetadata() {
      return "ok";
    },
    async mintAndVerify(input) {
      return {
        ok: true,
        cookies: [{ name: AUTH_COOKIE, value: "signed-jwt" }],
        userId: input.contractorUserId,
        sessionGeneration: input.sessionGeneration,
      };
    },
  };
}

function enabled(publicSpki: string, extra: Record<string, string | undefined> = {}) {
  return {
    CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true",
    MTH_SPECIALIST_IDENTITY_VERIFY_KEY: publicSpki,
    ...extra,
  };
}

function arriveRequest(input: {
  assertion: string;
  signature: string;
  nonce: string;
  cookie?: string | null;
  origin?: string | null;
}) {
  const headers = new Headers({ "content-type": "application/x-www-form-urlencoded" });
  if (input.origin !== null) headers.set("origin", input.origin ?? ASK_HANDOFF_ORIGIN);
  if (input.cookie) headers.set("cookie", `${HANDOFF_NONCE_COOKIE}=${input.cookie}`);
  return new Request("https://www.contractortrusthub.com/api/specialist-identity/arrive", {
    method: "POST",
    headers,
    body: new URLSearchParams({
      assertion: input.assertion,
      signature: input.signature,
      nonce: input.nonce,
    }),
  });
}

function nonceCleared(cookies: Array<{ name: string; value: string; options?: Record<string, unknown> }>) {
  const cleared = cookies.find((cookie) => cookie.name === HANDOFF_NONCE_COOKIE);
  assert.equal(cleared?.value, "");
  assert.equal(cleared?.options?.maxAge, 0);
  assert.equal(cleared?.options?.httpOnly, true);
  assert.equal(cleared?.options?.secure, true);
  assert.equal(cleared?.options?.sameSite, "none");
  assert.equal(cleared?.options?.path, "/");
  assert.equal(cleared?.options?.domain, undefined);
}

test("begin stays closed unless the handoff flag is exactly true", () => {
  for (const env of [{}, { CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "1" }, { CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "TRUE" }]) {
    const disabled = beginSpecialistHandoff({
      requestUrl: "https://www.contractortrusthub.com/api/specialist-identity/begin?return=ask",
      env,
      nonce: "should-not-be-used",
    });
    assert.equal(disabled.status, 303);
    assert.match(disabled.location, /\/my-contractor\/handoff-error\?reason=linking_disabled/);
    assert.equal(disabled.cookies.length, 0);
    assert.equal(disabled.headers["Cache-Control"], "no-store");
  }
  const keys = pair();
  const wrongReturn = beginSpecialistHandoff({
    requestUrl: "https://www.contractortrusthub.com/api/specialist-identity/begin",
    env: {
      CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki,
    },
  });
  assert.match(wrongReturn.location, /reason=claims_rejected/);
  assert.equal(wrongReturn.cookies.length, 0);

  for (const verifyKey of [undefined, "", "   ", "not-a-key"] as const) {
    const unconfigured = beginSpecialistHandoff({
      requestUrl: "https://www.contractortrusthub.com/api/specialist-identity/begin?return=ask",
      env: {
        CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true",
        MTH_SPECIALIST_IDENTITY_VERIFY_KEY: verifyKey,
      },
      nonce: "should-not-be-used",
    });
    assert.equal(unconfigured.status, 303);
    assert.match(unconfigured.location, /\/my-contractor\/handoff-error\?reason=linking_unconfigured/);
    assert.equal(unconfigured.cookies.length, 0);
    assert.equal(unconfigured.location.includes("asktrusthub.com/my/specialist-continue/mint"), false);
  }
});

test("begin stores only the nonce hash and sends the raw nonce to Ask", () => {
  const nonce = "handoff-nonce-value-for-begin-test-0001";
  const keys = pair();
  const started = beginSpecialistHandoff({
    requestUrl: "https://www.contractortrusthub.com/api/specialist-identity/begin?return=ask",
    env: {
      CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki,
    },
    nonce,
  });
  const mint = new URL(started.location);
  assert.equal(`${mint.origin}${mint.pathname}`, ASK_MINT_URL);
  assert.equal(mint.searchParams.get("hub"), "contractor");
  assert.equal(mint.searchParams.get("nonce"), nonce);
  assert.equal(started.cookies[0]?.name, HANDOFF_NONCE_COOKIE);
  assert.equal(started.cookies[0]?.value, handoffNonceHash(nonce));
  assert.notEqual(started.cookies[0]?.value, nonce);
  assert.equal(started.cookies[0]?.options?.sameSite, "none");
  assert.equal(started.cookies[0]?.options?.maxAge, 120);
  assert.equal(started.headers["Referrer-Policy"], "no-referrer");
});

test("arrive rejects a foreign origin, a forged nonce, and a replayed assertion", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const base = signed(keys.publicSpki, keys.privatePkcs8, { nonceHash: handoffNonceHash(COOKIE) });

  const wrongOrigin = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: base.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
      origin: "https://evil.example",
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: NOW,
  });
  assert.equal(wrongOrigin.reason, "origin_rejected");
  nonceCleared(wrongOrigin.cookies);
  assert.equal(wrongOrigin.cookies.some((cookie) => cookie.name.startsWith("sb-")), false);

  const missingOrigin = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: base.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
      origin: null,
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: NOW,
  });
  assert.equal(missingOrigin.reason, "origin_rejected");

  const forged = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: base.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash("forged-nonce"),
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: NOW,
  });
  assert.equal(forged.reason, "cookie_mismatch");
  nonceCleared(forged.cookies);

  const assertionMismatch = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-forged-assertion-nonce",
    nonceHash: handoffNonceHash("different-nonce"),
  });
  const forgedAssertion = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: assertionMismatch.assertion,
      signature: assertionMismatch.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: NOW,
  });
  assert.equal(forgedAssertion.reason, "browser_mismatch");

  const replayStore = ports();
  const replayAssertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-arrive-replay",
    nonceHash: handoffNonceHash(COOKIE),
  });
  const first = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: replayAssertion.assertion,
      signature: replayAssertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: replayStore,
    sessionPorts: sessionPorts(),
    nowMs: NOW,
  });
  assert.equal(first.reason, null);
  assert.equal(new URL(first.location).pathname, "/my-contractor");
  assert.equal(first.cookies.some((cookie) => cookie.name === AUTH_COOKIE && cookie.value === "signed-jwt"), true);
  const replay = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: replayAssertion.assertion,
      signature: replayAssertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: replayStore,
    sessionPorts: sessionPorts(),
    nowMs: NOW,
  });
  assert.equal(replay.reason, "replayed");
  nonceCleared(replay.cookies);
  assert.equal(replay.cookies.some((cookie) => cookie.name === AUTH_COOKIE), false);
});

test("arrive flags-off fails closed and a production origin override is ignored", async () => {
  const keys = pair();
  const assertion = signed(keys.publicSpki, keys.privatePkcs8, { nonceHash: handoffNonceHash(COOKIE) });
  const disabled = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: assertion.assertion,
      signature: assertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env: { MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki },
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: NOW,
  });
  assert.equal(disabled.reason, "linking_disabled");
  nonceCleared(disabled.cookies);

  const blocked = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: assertion.assertion,
      signature: assertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
      origin: "https://preview.example",
    }),
    env: enabled(keys.publicSpki, {
      NODE_ENV: "production",
      CONTRACTOR_SPECIALIST_HANDOFF_TEST_ORIGIN: "https://preview.example",
    }),
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: NOW,
  });
  assert.equal(blocked.reason, "origin_rejected");

  const beginRoute = readFileSync(new URL("../../../app/api/specialist-identity/begin/route.ts", import.meta.url), "utf8");
  const arriveRoute = readFileSync(new URL("../../../app/api/specialist-identity/arrive/route.ts", import.meta.url), "utf8");
  const errorPage = readFileSync(new URL("../../../app/my-contractor/handoff-error/page.tsx", import.meta.url), "utf8");
  assert.equal(beginRoute.includes("beginSpecialistHandoff"), true);
  assert.equal(arriveRoute.includes("arriveSpecialistHandoff"), true);
  assert.equal(errorPage.includes("Open My TrustHub on Ask Trust Hub"), true);
  assert.equal(errorPage.includes("Sign in to Contractor Trust Hub"), true);
  assert.equal(beginRoute.includes("NEXT_PUBLIC_POSTHOG"), false);
  assert.equal(arriveRoute.includes("NEXT_PUBLIC_POSTHOG"), false);
});

test("handoff error copy restarts from Ask and does not name nonce or assertion material", () => {
  for (const reason of ["cookie_missing", "cookie_mismatch", "expired", "browser_mismatch", "origin_rejected", "replayed"]) {
    const copy = handoffErrorCopy(reason);
    assert.match(copy.body, /Start again from Ask Trust Hub's My TrustHub menu/);
    assert.equal(/nonce|cookie|assertion|signature/i.test(`${copy.title} ${copy.body}`), false);
  }
  for (const [reason, copy] of Object.entries(HANDOFF_ERROR_COPY)) {
    assert.equal(/nonce|cookie|assertion|signature/i.test(`${copy.title} ${copy.body}`), false, reason);
  }
  const inherited = handoffErrorCopy("constructor");
  const fallback = handoffErrorCopy(null);
  assert.equal(inherited.title, fallback.title);
  assert.equal(inherited.body, fallback.body);
  assert.match(inherited.body, /Start again from Ask Trust Hub's My TrustHub menu/);
});
