import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { supabaseAuthCookieNames } from "../../supabase/auth-cookies";
import {
  customerResearchDecisionFromLink,
  unappliedDraftSessionIsActive,
} from "./session-generation";
import {
  consumeAllowsSessionIssue,
  consumeSetCookies,
  issueConsumeSession,
  leftoverConsumeAuthCookieNames,
  requestCookieNames,
  serializeConsumeSetCookie,
  type ConsumeSessionIssuePorts,
  type ConsumeSessionIssueResult,
  type SessionCookie,
} from "./specialist-identity-session";

const CONTRACTOR_USER = "11111111-1111-4111-8111-111111111111";
const REF = "jhjztnisugdsuliriajp";
const AUTH_COOKIE: SessionCookie = { name: `sb-${REF}-auth-token`, value: "signed-jwt" };
const CHUNK0 = `sb-${REF}-auth-token.0`;
const CHUNK1 = `sb-${REF}-auth-token.1`;
const CHUNK2 = `sb-${REF}-auth-token.2`;
const CODE_VERIFIER = `sb-${REF}-auth-token-code-verifier`;

function issuedOk(cookies: SessionCookie[]): ConsumeSessionIssueResult {
  return { issued: true, cookies, contractorUserId: CONTRACTOR_USER, sessionGeneration: 0 };
}

function setCookieHeaders(
  status: number,
  cookieHeader: string,
  issued: ConsumeSessionIssueResult,
): string[] {
  return consumeSetCookies({
    status,
    incomingNames: requestCookieNames(cookieHeader),
    issued,
  }).map(serializeConsumeSetCookie);
}

function successRedeem(overrides: Record<string, unknown> = {}) {
  return {
    status: 200,
    body: {
      ok: true,
      redeemed: true,
      askSub: "ask-first",
      accountOutcome: "new_specialist_account",
      ...overrides,
    },
  };
}

function ports(
  options: {
    link?:
      | {
          ok: true;
          link: {
            contractorUserId: string;
            sessionGeneration: number;
            appMetadata: Record<string, unknown>;
          };
        }
      | { ok: false; reason: "revoked" | "tombstoned" | "missing" | "error" };
    write?: "ok" | "error" | "throw";
    mint?: Awaited<ReturnType<ConsumeSessionIssuePorts["mintAndVerify"]>> | "throw";
  } = {},
): ConsumeSessionIssuePorts & {
  writes: Array<{ contractorUserId: string; metadata: Record<string, unknown> }>;
  mints: Array<{ contractorUserId: string; sessionGeneration: number }>;
} {
  const writes: Array<{ contractorUserId: string; metadata: Record<string, unknown> }> = [];
  const mints: Array<{ contractorUserId: string; sessionGeneration: number }> = [];
  const linkResult = options.link ?? {
    ok: true as const,
    link: {
      contractorUserId: CONTRACTOR_USER,
      sessionGeneration: 0,
      appMetadata: { mth_provision_ask_sub: "ask-first" },
    },
  };
  return {
    writes,
    mints,
    async loadActiveLink() {
      return linkResult;
    },
    async writeAppMetadata(contractorUserId, metadata) {
      if (options.write === "throw") throw new Error("write");
      writes.push({ contractorUserId, metadata });
      return options.write === "error" ? "error" : "ok";
    },
    async mintAndVerify(input) {
      mints.push(input);
      if (options.mint === "throw") throw new Error("mint");
      if (options.mint) return options.mint;
      return {
        ok: true,
        cookies: [AUTH_COOKIE],
        userId: input.contractorUserId,
        sessionGeneration: input.sessionGeneration,
      };
    },
  };
}

test("first-time provision issues an active session for that move user and generation", async () => {
  const store = ports();
  const issued = await issueConsumeSession(successRedeem(), store);
  assert.equal(issued.issued, true);
  if (!issued.issued) return;
  assert.equal(issued.contractorUserId, CONTRACTOR_USER);
  assert.equal(issued.sessionGeneration, 0);
  assert.deepEqual(issued.cookies, [AUTH_COOKIE]);
  assert.equal(store.writes.length, 1);
  assert.equal(store.writes[0]?.contractorUserId, CONTRACTOR_USER);
  assert.equal(store.writes[0]?.metadata.session_generation, 0);
  assert.equal(store.writes[0]?.metadata.mth_provision_ask_sub, "ask-first");
  assert.deepEqual(store.mints, [{ contractorUserId: CONTRACTOR_USER, sessionGeneration: 0 }]);
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: { mth_provision_ask_sub: "ask-first", session_generation: 0 },
      link: { revoked: false, sessionGeneration: 0, revokedBeforeAt: null },
      iat: 1_700_000_000,
    }),
    true,
  );
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { mth_provision_ask_sub: "ask-first", session_generation: 0 },
      {
        method: "new_specialist_account",
        revoked: false,
        sessionGeneration: 0,
        revokedBeforeAt: null,
      },
    ),
    { ok: true, reason: "ALLOW" },
  );
});

test("401 403 proof_required replayed and tombstoned responses mint zero cookies", async () => {
  const cases = [
    { status: 401, body: { ok: false, reason: "replayed" } },
    { status: 401, body: { ok: false, reason: "revoked" } },
    { status: 401, body: { ok: false, reason: "tombstoned" } },
    { status: 403, body: { ok: false, reason: "proof_required" } },
    { status: 403, body: { ok: false, reason: "signature_rejected" } },
    { status: 200, body: { ok: false, reason: "proof_required", askSub: "ask-first" } },
    { status: 200, body: { ok: true, reason: "tombstoned", askSub: "ask-first" } },
  ];
  for (const redeem of cases) {
    const store = ports();
    const issued = await issueConsumeSession(redeem, store);
    assert.equal(issued.issued, false, JSON.stringify(redeem.body));
    assert.deepEqual(issued.cookies, []);
    assert.equal(store.writes.length, 0, JSON.stringify(redeem.body));
    assert.equal(store.mints.length, 0, JSON.stringify(redeem.body));
    assert.equal(consumeAllowsSessionIssue(redeem), false);
  }
});

test("revoking or tombstoning invalidates the provisioned session generation", () => {
  const metadata = { mth_provision_ask_sub: "ask-first", session_generation: 0 };
  const active = { revoked: false, sessionGeneration: 0, revokedBeforeAt: null };
  assert.equal(
    unappliedDraftSessionIsActive({ appMetadata: metadata, link: active, iat: 1_700_000_000 }),
    true,
  );
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: metadata,
      link: { revoked: true, sessionGeneration: 1, revokedBeforeAt: 1_700_000_001 },
      iat: 1_700_000_000,
    }),
    false,
  );
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: metadata,
      link: { revoked: false, sessionGeneration: 1, revokedBeforeAt: null },
      iat: 1_700_000_000,
    }),
    false,
  );
  assert.deepEqual(
    customerResearchDecisionFromLink(metadata, {
      method: "new_specialist_account",
      revoked: true,
      sessionGeneration: 1,
      revokedBeforeAt: 1_700_000_001,
    }),
    { ok: false, reason: "LINK_REVOKED" },
  );
});

test("unsigned custom cookies and a mismatched user are refused", async () => {
  const unsigned = ports({
    mint: {
      ok: true,
      cookies: [{ name: "move-session", value: "unsigned" }],
      userId: CONTRACTOR_USER,
      sessionGeneration: 0,
    },
  });
  const refused = await issueConsumeSession(successRedeem(), unsigned);
  assert.equal(refused.issued, false);
  assert.deepEqual(refused.cookies, []);
  const mismatched = ports({
    mint: { ok: true, cookies: [AUTH_COOKIE], userId: "other-user", sessionGeneration: 0 },
  });
  const other = await issueConsumeSession(successRedeem(), mismatched);
  assert.equal(other.issued, false);
  assert.deepEqual(other.cookies, []);
  assert.deepEqual(supabaseAuthCookieNames(["move-session", AUTH_COOKIE.name]), [AUTH_COOKIE.name]);
});

test("a revoked or tombstoned link is not given a session after a 200 body", async () => {
  const revoked = ports({ link: { ok: false, reason: "revoked" } });
  const tombstoned = ports({ link: { ok: false, reason: "tombstoned" } });
  for (const store of [revoked, tombstoned]) {
    const issued = await issueConsumeSession(successRedeem(), store);
    assert.equal(issued.issued, false);
    assert.deepEqual(issued.cookies, []);
    assert.equal(store.mints.length, 0);
    assert.equal(store.writes.length, 0);
  }
});

test("consume route issues a session only after a successful redeem", () => {
  const route = readFileSync(
    new URL("../../../app/api/specialist-identity/consume/route.ts", import.meta.url),
    "utf8",
  );
  assert.equal(route.includes("issueConsumeSession"), true);
  assert.equal(route.includes("productionSessionIssuePorts"), true);
  assert.equal(route.includes("consumeSetCookies"), true);
  assert.equal(route.includes("requestCookieNames"), true);
  assert.equal(route.includes("Date.now()"), true);
  assert.equal(route.includes("centralSessionExpiresAt"), false);
  assert.equal(route.includes("specialist-identity-test-only-key"), false);
  assert.match(route, /if \(result\.status !== 200\)/);
  assert.match(route, /if \(!issued\.issued\)/);
  const failureReturn = route.indexOf("if (result.status !== 200)");
  const applyIndex = route.indexOf("consumeSetCookies({");
  assert.equal(failureReturn >= 0 && applyIndex > failureReturn, true);
});

test("consume route expires Account A unchunked auth-token when Account B is chunked", () => {
  const headers = setCookieHeaders(
    200,
    `${AUTH_COOKIE.name}=account-a; theme=dark; ${CODE_VERIFIER}=pkce-a`,
    issuedOk([
      { name: CHUNK0, value: "account-b-0" },
      { name: CHUNK1, value: "account-b-1" },
    ]),
  );
  assert.equal(
    headers.some((header) => header.startsWith(`${CHUNK0}=account-b-0`)),
    true,
  );
  assert.equal(
    headers.some((header) => header.startsWith(`${CHUNK1}=account-b-1`)),
    true,
  );
  const expired = headers.find((header) => header.startsWith(`${AUTH_COOKIE.name}=`));
  assert.equal(typeof expired, "string");
  assert.match(expired ?? "", /^sb-jhjztnisugdsuliriajp-auth-token=;/);
  assert.match(expired ?? "", /Max-Age=0/);
  assert.match(expired ?? "", /Path=\//);
  const verifier = headers.find((header) => header.startsWith(`${CODE_VERIFIER}=`));
  assert.match(verifier ?? "", /Max-Age=0/);
  assert.equal(
    headers.some((header) => header.includes("theme=")),
    false,
  );
});

test("consume route expires leftover Account A chunk .2 when Account B has two chunks", () => {
  const headers = setCookieHeaders(
    200,
    `${CHUNK0}=a0; ${CHUNK1}=a1; ${CHUNK2}=a2`,
    issuedOk([
      { name: CHUNK0, value: "b0" },
      { name: CHUNK1, value: "b1" },
    ]),
  );
  assert.equal(
    headers.some((header) => header.startsWith(`${CHUNK0}=b0`)),
    true,
  );
  assert.equal(
    headers.some((header) => header.startsWith(`${CHUNK1}=b1`)),
    true,
  );
  const stale = headers.find((header) => header.startsWith(`${CHUNK2}=`));
  assert.equal(typeof stale, "string");
  assert.match(stale ?? "", /^sb-jhjztnisugdsuliriajp-auth-token\.2=;/);
  assert.match(stale ?? "", /Max-Age=0/);
  assert.match(stale ?? "", /Path=\//);
  assert.equal(headers.filter((header) => /Max-Age=0/.test(header)).length, 1);
});

test("consume route emits zero Set-Cookie headers on non-200 even with incoming auth cookies", () => {
  const incoming = `${AUTH_COOKIE.name}=account-a; ${CHUNK0}=a0; ${CHUNK1}=a1; ${CHUNK2}=a2`;
  const issued = issuedOk([
    { name: CHUNK0, value: "b0" },
    { name: CHUNK1, value: "b1" },
  ]);
  for (const status of [401, 403, 503]) {
    assert.deepEqual(setCookieHeaders(status, incoming, issued), []);
  }
  assert.deepEqual(
    setCookieHeaders(200, incoming, { issued: false, cookies: [], reason: "proof_required" }),
    [],
  );
  assert.deepEqual(
    setCookieHeaders(200, incoming, { issued: false, cookies: [], reason: "replayed" }),
    [],
  );
  assert.deepEqual(
    setCookieHeaders(200, incoming, { issued: false, cookies: [], reason: "revoked" }),
    [],
  );
  assert.deepEqual(
    setCookieHeaders(200, incoming, { issued: false, cookies: [], reason: "tombstoned" }),
    [],
  );
  assert.deepEqual(
    leftoverConsumeAuthCookieNames(["theme", "sb-other-extra", AUTH_COOKIE.name], [CHUNK0, CHUNK1]),
    [AUTH_COOKIE.name],
  );
});
