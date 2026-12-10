import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { trustHubSentryOptions } from "./options";
import { scrubTrustHubSentryBreadcrumb, scrubTrustHubSentryEvent } from "./privacy";
import { sentryClientDsn, sentryServerDsn, sentryTracesSampleRate } from "./runtime";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const FAKE_DSN = "https://public@example.invalid/1";
const JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.signature";

test("sendDefaultPii is false and Session Replay is absent", () => {
  const options = trustHubSentryOptions(FAKE_DSN);
  assert.equal(options.sendDefaultPii, false);
  assert.equal(options.dataCollection.userInfo, false);
  assert.deepEqual(options.dataCollection.httpBodies, []);
  assert.equal("replaysSessionSampleRate" in options, false);
  assert.equal("replaysOnErrorSampleRate" in options, false);
  assert.equal(options.initialScope.tags.hub, "contractor");
  const client = read("instrumentation-client.ts");
  assert.doesNotMatch(client, /replayIntegration/);
  assert.doesNotMatch(client, /replaysSessionSampleRate/);
  assert.doesNotMatch(client, /ingest\.sentry\.io/);
  assert.match(read("next.config.ts"), /excludeReplayWorker:\s*true/);
  assert.match(read("next.config.ts"), /process\.env\.SENTRY_AUTH_TOKEN/);
});

test("traces sample stays low and development emits none", () => {
  assert.equal(sentryTracesSampleRate("production"), 0.1);
  assert.equal(sentryTracesSampleRate("preview"), 0.05);
  assert.equal(sentryTracesSampleRate("development"), 0);
  assert.ok(sentryTracesSampleRate("production") <= 0.1);
});

test("DSN readers stay empty when the env names are unset", () => {
  const previousPublic = process.env.NEXT_PUBLIC_SENTRY_DSN;
  const previousServer = process.env.SENTRY_DSN;
  delete process.env.NEXT_PUBLIC_SENTRY_DSN;
  delete process.env.SENTRY_DSN;
  try {
    assert.equal(sentryClientDsn(), "");
    assert.equal(sentryServerDsn(), "");
  } finally {
    if (previousPublic === undefined) delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    else process.env.NEXT_PUBLIC_SENTRY_DSN = previousPublic;
    if (previousServer === undefined) delete process.env.SENTRY_DSN;
    else process.env.SENTRY_DSN = previousServer;
  }
});

test("beforeSend drops credentials, contact data, addresses, claim fields, IP, cookies, and bodies", () => {
  const event = scrubTrustHubSentryEvent({
    message: `login failed for person@example.com at 123 Main Street Bearer abcdefghijklmnop ${JWT} (305) 555-0100`,
    user: { id: "not-a-user", email: "person@example.com", ip_address: "203.0.113.10", username: "person@example.com" },
    request: {
      url: "https://www.contractortrusthub.com/florida?token=abc123&state=FL&email=person@example.com",
      query_string: "token=abc123&state=FL",
      headers: {
        authorization: "Bearer abcdefghijklmnop",
        cookie: "session=abc",
        "x-forwarded-for": "203.0.113.10",
        accept: "text/html",
      },
      cookies: { session: "abc" },
      data: { password: "secret-value", claim_number: "CLM-100" },
      env: { SENTRY_DSN: "must-not-leave" },
    },
    extra: {
      claim_number: "CLM-100",
      note: "research note",
      phone: "(305) 555-0100",
      detail: "call (305) 555-0199 about 500 Oak Avenue",
    },
    tags: { hub: "contractor", email: "person@example.com" },
  });
  assert.ok(event);
  assert.match(event.message || "", /\[Filtered Email\]/);
  assert.match(event.message || "", /\[Filtered Address\]/);
  assert.match(event.message || "", /\[Filtered Phone\]/);
  assert.match(event.message || "", /\[Filtered JWT\]/);
  assert.doesNotMatch(event.message || "", /person@example.com/);
  assert.doesNotMatch(event.message || "", /eyJ/);
  assert.equal(event.user, null);
  assert.equal(event.request?.cookies, undefined);
  assert.equal(event.request?.data, undefined);
  assert.equal(event.request?.env, undefined);
  assert.equal(event.request?.headers?.authorization, undefined);
  assert.equal(event.request?.headers?.cookie, undefined);
  assert.equal(event.request?.headers?.["x-forwarded-for"], undefined);
  assert.equal(event.request?.headers?.accept, "text/html");
  assert.doesNotMatch(String(event.request?.url), /token=/);
  assert.doesNotMatch(String(event.request?.url), /email=/);
  assert.match(String(event.request?.url), /state=FL/);
  assert.equal(event.request?.query_string, "state=FL");
  assert.equal(event.extra?.claim_number, undefined);
  assert.equal(event.extra?.note, undefined);
  assert.equal(event.extra?.phone, undefined);
  assert.match(String(event.extra?.detail), /\[Filtered Phone\]/);
  assert.match(String(event.extra?.detail), /\[Filtered Address\]/);
  assert.equal(event.tags?.email, undefined);
  assert.equal(event.tags?.hub, "contractor");
});

test("beforeBreadcrumb drops input and credential console crumbs", () => {
  assert.equal(scrubTrustHubSentryBreadcrumb({ category: "ui.input", message: "secret" }), null);
  assert.equal(scrubTrustHubSentryBreadcrumb({ category: "console", message: "password=hunter" }), null);
  const crumb = scrubTrustHubSentryBreadcrumb({
    category: "fetch",
    message: "person@example.com",
    data: { url: "https://www.contractortrusthub.com/ask?q=private-search&page=1" },
  });
  assert.ok(crumb);
  assert.equal(crumb.message, "[Filtered Email]");
  assert.doesNotMatch(String(crumb.data?.url), /q=/);
  assert.match(String(crumb.data?.url), /page=1/);
});

test("a private claim path keeps no query string", () => {
  const event = scrubTrustHubSentryEvent({
    request: {
      url: "https://www.contractortrusthub.com/claim/start?token=abc123&state=FL",
      query_string: "token=abc123&state=FL",
    },
  });
  assert.equal(event?.request?.query_string, "");
  assert.doesNotMatch(String(event?.request?.url), /\?/);
  assert.match(String(event?.request?.url), /\/claim\/start$/);
});

test("an opaque user id is kept and every other user field is removed", () => {
  const event = scrubTrustHubSentryEvent({
    user: { id: "11111111-1111-4111-8111-111111111111", email: "person@example.com", ip_address: "203.0.113.10" },
  });
  assert.deepEqual(event?.user, { id: "11111111-1111-4111-8111-111111111111" });
});

test("the module does not import analytics or read env files", () => {
  for (const rel of ["lib/sentry/privacy.ts", "lib/sentry/options.ts", "lib/sentry/runtime.ts", "lib/sentry/hub.ts"]) {
    const source = read(rel);
    assert.doesNotMatch(source, /analytics/);
    assert.doesNotMatch(source, /\.env\.(local|production|development|example)/);
    assert.doesNotMatch(source, /dotenv/);
    assert.doesNotMatch(source, /ingest\.sentry\.io/);
  }
  const analytics = read("lib/analytics/privacy.ts");
  assert.doesNotMatch(analytics, /@sentry/);
});
