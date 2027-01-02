import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BEGIN_PATH,
  WORKSPACE_PATH,
  askSignedOutSignInUrl,
  resolveSilentEntry,
  silentEntryEnabled,
  silentEntryHandlesPath,
  silentEntryRoutePlan,
} from "./silent-entry";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const ready = {
  hasLocalSession: false,
  silentEnabled: true,
  sessionCheckReady: true,
  attemptCookie: null,
  preserveGuest: false,
};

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
  assert.equal(resolveSilentEntry({ ...ready, hasLocalSession: true }).action, "render");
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
