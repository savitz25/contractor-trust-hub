import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BEGIN_PATH,
  WORKSPACE_PATH,
  askSignedOutSignInUrl,
  classifyAuthSessionRead,
  classifyRevocationForSilentEntry,
  hasSpecialistAuthCookie,
  resolveSilentEntry,
  silentEntryEnabled,
  silentEntryHandlesPath,
  silentEntryRequestIsPrefetch,
  silentEntryRoutePlan,
} from "./silent-entry";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const ready = {
  session: "signed-out" as const,
  silentEnabled: true,
  sessionCheckReady: true,
  attemptCookie: null,
  preserveGuest: false,
};

function classifiedReason(input: {
  cookiePresent: boolean;
  userPresent: boolean;
  error?: unknown;
  thrown?: unknown;
}): string {
  const result = classifyAuthSessionRead(input);
  if (result.outcome === "continue") return "continue";
  return result.reason;
}

test("silent-entry flag is exact true and defaults off", () => {
  assert.equal(silentEntryEnabled({}), false);
  assert.equal(silentEntryEnabled({ CONTRACTOR_ASK_SILENT_ENTRY_ENABLED: "TRUE" }), false);
  assert.equal(silentEntryEnabled({ CONTRACTOR_ASK_SILENT_ENTRY_ENABLED: "true" }), true);
  assert.equal(silentEntryEnabled({ CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true" }), false);
});

test("flag off keeps the current guest workspace", () => {
  assert.equal(resolveSilentEntry({ ...ready, silentEnabled: false }).action, "render");
});

test("silent on without the existing handoff gate does not start begin", () => {
  assert.equal(resolveSilentEntry({ ...ready, sessionCheckReady: false }).action, "render");
});

test("a valid Ask session check is the existing begin path", () => {
  const decision = resolveSilentEntry(ready);
  assert.equal(decision.action, "begin");
  if (decision.action !== "begin") return;
  assert.equal(decision.location, BEGIN_PATH);
  assert.equal(silentEntryRoutePlan(decision).setAttemptCookie, true);
});

test("an existing specialist session does not start the check", () => {
  const decision = resolveSilentEntry({ ...ready, session: "verified", attemptCookie: "1" });
  assert.equal(decision.action, "render");
  assert.equal(silentEntryRoutePlan(decision).setAttemptCookie, false);
});

test("signed-out fallback is the central Ask sign-in with a fixed return", () => {
  const decision = resolveSilentEntry({ ...ready, attemptCookie: "1" });
  assert.equal(decision.action, "ask-sign-in");
  if (decision.action !== "ask-sign-in") return;
  const url = new URL(decision.location);
  assert.equal(url.origin, "https://www.asktrusthub.com");
  assert.equal(url.pathname, "/my/sign-in");
  assert.equal(url.searchParams.get("next"), "/my/specialist-continue?hub=contractor");
  assert.equal(url.username, "");
  assert.equal(decision.location, askSignedOutSignInUrl());
});

test("a second guest visit does not redirect back to begin", () => {
  const first = silentEntryRoutePlan(resolveSilentEntry(ready));
  const second = silentEntryRoutePlan(resolveSilentEntry({ ...ready, attemptCookie: "1" }));
  assert.equal(first.location, BEGIN_PATH);
  assert.notEqual(second.location, BEGIN_PATH);
  assert.equal([first.location, second.location].includes(WORKSPACE_PATH), false);
});

test("public research and verify stay outside silent entry", () => {
  assert.equal(silentEntryHandlesPath("/my-contractor"), true);
  for (const path of ["/verify", "/tools", "/search", "/ask", "/guides"]) {
    assert.equal(silentEntryHandlesPath(path), false, path);
  }
});

test("the prominent Verify control is My Contractor and Verify stays under Explore", () => {
  const header = readFileSync(join(root, "components/layout/SiteHeader.tsx"), "utf8");
  const nav = readFileSync(join(root, "lib/nav/header-nav.ts"), "utf8");
  assert.equal(header.includes('data-entry-path="header-verify"'), false);
  assert.equal(header.includes('data-entry-path="header-verify-mobile"'), false);
  assert.equal(header.includes("Verify a contractor"), false);
  assert.match(header, /data-entry-path="header-my-contractor"/);
  assert.match(header, />\s*My Contractor\s*</);
  assert.match(nav, /href: "\/verify", label: "Verify by state"/);
  const explore = nav.slice(nav.indexOf("export const EXPLORE_GROUP"), nav.indexOf("export const PLAN_GROUP"));
  assert.match(explore, /href: "\/verify"/);
});

test("revoke verifier is not gated by the silent-entry flag", () => {
  const source = readFileSync(join(root, "lib/my-contractor/linking/specialist-revocation.ts"), "utf8");
  assert.match(source, /export function productionRevokeVerifier/);
  assert.equal(source.includes("CONTRACTOR_ASK_SILENT_ENTRY_ENABLED"), false);
});

test("a present auth cookie is not a verified session", () => {
  assert.equal(hasSpecialistAuthCookie(["sb-jhjztnisugdsuliriajp-auth-token"]), true);
  assert.deepEqual(
    classifyAuthSessionRead({ cookiePresent: true, userPresent: false, error: null }),
    { outcome: "signed-out", reason: "expired" },
  );
  assert.equal(resolveSilentEntry(ready).action, "begin");
});

test("expired, malformed, revoked, and missing cookies are signed out", () => {
  assert.deepEqual(
    classifyAuthSessionRead({ cookiePresent: false, userPresent: false, error: { message: "network down" } }),
    { outcome: "signed-out", reason: "missing" },
  );
  assert.equal(
    classifiedReason({ cookiePresent: true, userPresent: false, error: { message: "Auth session missing!" } }),
    "malformed",
  );
  assert.equal(
    classifiedReason({ cookiePresent: true, userPresent: false, error: { message: "Refresh token not found" } }),
    "expired",
  );
  assert.equal(
    classifiedReason({ cookiePresent: true, userPresent: false, error: { code: "invalid_jwt" } }),
    "malformed",
  );
  assert.equal(
    classifiedReason({ cookiePresent: true, userPresent: false, error: { code: "user_banned" } }),
    "revoked",
  );
  const signedOut = resolveSilentEntry({ ...ready, attemptCookie: "1" });
  assert.equal(signedOut.action, "ask-sign-in");
  assert.equal(silentEntryRoutePlan(signedOut).setAttemptCookie, false);
});

test("an unreadable session or revocation store does not start begin", () => {
  assert.equal(
    classifyAuthSessionRead({ cookiePresent: true, userPresent: false, thrown: new Error("fetch failed") }).outcome,
    "indeterminate",
  );
  assert.equal(
    classifyAuthSessionRead({ cookiePresent: true, userPresent: true, error: { message: "jwt expired" } }).outcome,
    "indeterminate",
  );
  for (const reason of ["LINK_QUERY_FAILED", "LINK_STORE_UNAVAILABLE", "LINK_AMBIGUOUS"]) {
    const revocation = classifyRevocationForSilentEntry({ ok: false, reason });
    assert.equal(revocation.state, "indeterminate");
    assert.equal(resolveSilentEntry({ ...ready, session: revocation.state, attemptCookie: "1" }).action, "render");
  }
  for (const reason of ["LINK_REVOKED", "SESSION_GENERATION_MISMATCH", "SESSION_REVOKED_BEFORE_IAT", "LINK_MISSING", "LINK_UNREADABLE"]) {
    assert.equal(classifyRevocationForSilentEntry({ ok: false, reason }).state, "signed-out");
  }
  assert.equal(classifyRevocationForSilentEntry({ ok: true, reason: "ALLOW" }).state, "verified");
});

test("prefetch does not read the session or consume an attempt", () => {
  assert.equal(silentEntryRequestIsPrefetch(new Headers({ purpose: "prefetch" })), true);
  assert.equal(silentEntryRequestIsPrefetch(new Headers({ "x-middleware-prefetch": "1" })), true);
  assert.equal(silentEntryRequestIsPrefetch(new Headers({ purpose: "navigation" })), false);
  const page = readFileSync(join(root, "app/my-contractor/page.tsx"), "utf8");
  const route = readFileSync(join(root, "app/api/specialist-identity/silent-entry/route.ts"), "utf8");
  const reader = readFileSync(join(root, "lib/my-contractor/silent-entry-session.ts"), "utf8");
  const chip = readFileSync(join(root, "components/my-contractor/account-header-chip.tsx"), "utf8");
  const header = readFileSync(join(root, "components/layout/SiteHeader.tsx"), "utf8");
  assert.ok(page.indexOf("silentEntryRequestIsPrefetch(") < page.indexOf("readSilentEntrySession("));
  assert.equal(page.includes("hasSpecialistAuthCookie"), false);
  assert.equal(page.includes("hasLocalSession"), false);
  assert.ok(route.indexOf("silentEntryRequestIsPrefetch(") < route.indexOf("readSilentEntrySession("));
  assert.match(route, /status: 204/);
  assert.equal(route.includes("signOut"), false);
  assert.equal(route.includes("hasSpecialistAuthCookie"), false);
  assert.match(reader, /customerResearchDecisionFromLink/);
  assert.match(reader, /contractor_user_id/);
  assert.match(reader, /revoked_before_at/);
  assert.match(reader, /linkReadWhenIdentityReaderUnavailable/);
  assert.equal(reader.includes("signOut"), false);
  assert.ok(reader.indexOf('reason: "missing"') < reader.indexOf(".auth.getUser"));
  assert.equal(chip.includes("next/link"), false);
  assert.equal(chip.includes("silent-entry"), false);
  assert.equal(chip.includes("/api/specialist-identity/begin"), false);
  assert.match(chip, /<a[\s\S]*href=\{model\.href\}/);
  const workspaceLinks = header.split('href="/my-contractor"');
  assert.equal(workspaceLinks.length, 4);
  for (const part of workspaceLinks.slice(0, 3)) {
    assert.match(part.slice(-160), /prefetch=\{false\}/);
  }
});
