import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { productionLinkingStatus } from "./linking/specialist-identity-production";
import { shouldEnablePosthog } from "../analytics/environment";
import { resolveSiteOrigin, sanitizePostLoginPath } from "./auth-constants";

test("handoff stays off unless CONTRACTOR_SPECIALIST_HANDOFF_ENABLED is exactly true", () => {
  assert.deepEqual(productionLinkingStatus({}), {
    ok: false,
    status: 404,
    reason: "linking_disabled",
  });
  assert.deepEqual(
    productionLinkingStatus({ CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "1" }),
    { ok: false, status: 404, reason: "linking_disabled" },
  );
  assert.deepEqual(
    productionLinkingStatus({ CONTRACTOR_SPECIALIST_HANDOFF_ENABLED: "true" }),
    { ok: false, status: 503, reason: "linking_unconfigured" },
  );
});

test("preview auth redirects stay on the preview origin", () => {
  const origin = resolveSiteOrigin(
    new Request("https://contractor-trust-hub-git-preview.vercel.app/auth/callback", {
      headers: { host: "contractor-trust-hub-git-preview.vercel.app" },
    }),
  );
  assert.equal(origin, "https://contractor-trust-hub-git-preview.vercel.app");
  assert.equal(sanitizePostLoginPath("/account"), "/account");
  assert.equal(sanitizePostLoginPath("https://evil.example/"), "/my-contractor");
});

test("PostHog stays off on preview without the activation flag", () => {
  const saved = {
    key: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    activation: process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION,
    vercel: process.env.VERCEL_ENV,
  };
  try {
    process.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    process.env.VERCEL_ENV = "preview";
    delete process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION;
    assert.equal(shouldEnablePosthog(), false);
  } finally {
    if (saved.key === undefined) delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
    else process.env.NEXT_PUBLIC_POSTHOG_KEY = saved.key;
    if (saved.activation === undefined) delete process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION;
    else process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION = saved.activation;
    if (saved.vercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = saved.vercel;
  }
});

test("account sign-in and network-handoff health stay untouched", () => {
  const account = readFileSync(new URL("../../app/account/page.tsx", import.meta.url), "utf8");
  assert.match(account, /AccountClient/);
  assert.equal(
    readFileSync(new URL("../../app/api/auth/me/route.ts", import.meta.url), "utf8").includes(
      "getSessionUser",
    ),
    true,
  );
  assert.throws(() =>
    readFileSync(new URL("../../app/api/auth/network-handoff/health/route.ts", import.meta.url)),
  );
});
