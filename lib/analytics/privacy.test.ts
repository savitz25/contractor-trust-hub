import assert from "node:assert/strict";
import test from "node:test";
import {
  isReplayEvent,
  sanitizeAnalyticsRequestBody,
  sanitizeAnalyticsUrl,
  sanitizeCaptureResult,
  stripElementsChainText,
  suppressExceptionCapture,
} from "./privacy.ts";
import { analyticsBrowserOptOut, posthogDisabledReason, shouldEnablePosthog } from "./environment.ts";
import { POSTHOG_INIT_CONFIG } from "./posthog-browser.ts";
import { readFileSync } from "node:fs";

const PAGE =
  "https://www.contractortrusthub.com/search?q=roofers+in+broward&query=secret+question&page=2&state=fl&trade=roofing";

test("URL sanitizer strips q and other free-text query params", () => {
  const cleaned = sanitizeAnalyticsUrl(PAGE);
  // POSTHOG-4HUB-001: every parameter except utm_source/medium/campaign is removed.
  assert.equal(cleaned, "https://www.contractortrusthub.com/search");
  assert.doesNotMatch(cleaned || "", /roofers|secret|question|broward/i);
});

test("URL sanitizer strips q from referrer and session entry URLs and keeps the path", () => {
  assert.equal(
    sanitizeAnalyticsUrl("https://www.google.com/search?q=leaked+contractor&utm_source=google"),
    "https://www.google.com/search?utm_source=google",
  );
  assert.equal(
    sanitizeAnalyticsUrl("https://www.contractortrusthub.com/ask?q=my+license+question&trade=roofing#fragment"),
    "https://www.contractortrusthub.com/ask",
  );
  assert.equal(
    sanitizeAnalyticsUrl("https://user:secret@www.contractortrusthub.com/verify?q=acme&state=tx"),
    "https://www.contractortrusthub.com/verify",
  );
});

test("before_send sanitizes $current_url, $session_entry_url, $referrer and $pathname", () => {
  const event = sanitizeCaptureResult({
    uuid: "00000000-0000-4000-8000-000000000001",
    event: "$pageview",
    properties: {
      token: "phc_test_token",
      distinct_id: "anonymous-device",
      $current_url: PAGE,
      $session_entry_url: "https://www.contractortrusthub.com/verify?q=private+search&state=nj",
      $referrer: "https://www.google.com/search?q=leaked&hl=en",
      $pathname: "/ask?q=do+not+send+this&page=3",
      $title: "Ask: do not send this",
      query: "do not send this",
    },
  });

  assert.ok(event);
  assert.equal(event.properties?.token, "phc_test_token");
  assert.equal(event.properties?.distinct_id, "anonymous-device");
  assert.equal(event.properties?.$current_url, "https://www.contractortrusthub.com/search");
  assert.equal(event.properties?.$session_entry_url, "https://www.contractortrusthub.com/verify");
  assert.equal(event.properties?.$referrer, "https://www.google.com/search");
  assert.equal(event.properties?.$pathname, "/ask");
  assert.equal(event.properties?.hub, "contractor");
  assert.equal(event.properties?.$title, "Contractor Trust Hub");
  assert.equal(event.properties?.query, undefined);
  const serialized = JSON.stringify(event);
  assert.doesNotMatch(serialized, /roofers|private\+search|do\+not\+send|leaked/i);
});

test("URL sanitizer never throws and does not return a raw unparsed query", () => {
  assert.doesNotThrow(() => sanitizeAnalyticsUrl("%%%%"));
  assert.equal(sanitizeAnalyticsUrl(""), undefined);
  assert.equal(sanitizeAnalyticsUrl(null), undefined);
  assert.equal(sanitizeCaptureResult(null), null);
});

test("autocapture of a recent-research button never carries the raw question", () => {
  const raw = "roofers in broward who lied about insurance";
  const event = sanitizeCaptureResult({
    uuid: "00000000-0000-4000-8000-000000000002",
    event: "$autocapture",
    properties: {
      token: "phc_test_token",
      $current_url: "https://www.contractortrusthub.com/ask?q=roofers+in+broward",
      $el_text: raw,
      $elements_chain: `button.text-xs:text="${raw}"nth-child="1"nth-of-type="1";li:nth-child="1";ul.mt-2:attr__aria-label="${raw}"nth-child="2"`,
      $elements: [
        { tag_name: "button", $el_text: raw, text: raw, "attr__aria-label": raw, attr__title: raw, attr__class: "text-xs" },
        { tag_name: "a", attr__href: "/ask?q=roofers+in+broward&state=fl", href: "/ask?q=roofers+in+broward&state=fl" },
      ],
    },
  });
  assert.ok(event);
  assert.equal(event.properties?.$el_text, undefined);
  const elements = event.properties?.$elements as Array<Record<string, unknown>>;
  assert.equal(elements[0].$el_text, undefined);
  assert.equal(elements[0].text, undefined);
  assert.equal(elements[0]["attr__aria-label"], undefined);
  assert.equal(elements[0].attr__class, "text-xs");
  const serialized = JSON.stringify(event);
  assert.doesNotMatch(serialized, /roofers|broward|lied|insurance/i);
  assert.match(String(event.properties?.$elements_chain), /^button\.text-xs:nth-child="1"/);
});

test("elements chain text stripping keeps structure and handles escaped quotes", () => {
  assert.equal(
    stripElementsChainText('a.cls:attr__href="/x"text="say \\"hi\\" q"nth-child="2";div:text="secret"'),
    'a.cls:attr__href="/x"nth-child="2";div:',
  );
});

test("custom search events carry no raw search text", () => {
  const event = sanitizeCaptureResult({
    uuid: "00000000-0000-4000-8000-000000000003",
    event: "search_submitted",
    properties: {
      token: "phc_test_token",
      hub: "contractor",
      surface: "ask",
      state: "FL",
      q: "private question",
      query: "private question",
      search: "private question",
      prompt: "private question",
      $current_url: "https://www.contractortrusthub.com/search?search=private+question&term=x&state=fl",
    },
  });
  assert.ok(event);
  assert.doesNotMatch(JSON.stringify(event), /private/i);
  assert.equal(event.properties?.surface, "ask");
});

test("session replay payloads are recognized so before_send drops them", () => {
  assert.equal(isReplayEvent("$snapshot"), true);
  assert.equal(isReplayEvent("$pageview"), false);
  assert.equal(isReplayEvent(undefined), false);
});

test("browser client disables session replay and autocapture element text", () => {
  const source = readFileSync(new URL("./posthog-browser.ts", import.meta.url), "utf8");
  assert.equal(POSTHOG_INIT_CONFIG.disable_session_recording, true);
  assert.match(source, /mask_all_text:\s*true/);
  assert.match(source, /maskAllInputs:\s*true/);
  assert.match(source, /isReplayEvent\(event\.event\)\) return null/);
  const askForm = readFileSync(new URL("../../components/ask/AskForm.tsx", import.meta.url), "utf8");
  assert.match(askForm, /className="ph-no-capture"/);
});

test("no $exception events are sent", () => {
  const dropped = suppressExceptionCapture({
    event: "$exception",
    properties: {
      $exception_list: [{ type: "Error", value: "roofers in broward" }],
      $exception_message: "roofers in broward",
    },
  });
  assert.equal(dropped, null);

  const pageview = suppressExceptionCapture({
    event: "$pageview",
    properties: { $pathname: "/privacy", $exception_list: [{ type: "Error" }] },
  });
  assert.equal(pageview?.event, "$pageview");
  assert.equal(pageview?.properties && "$exception_list" in pageview.properties, false);

  const source = readFileSync(new URL("./posthog-browser.ts", import.meta.url), "utf8");
  assert.match(source, /capture_exceptions:\s*false/);
  assert.match(source, /suppressExceptionCapture\(event\)/);
  assert.match(source, /respect_dnt:\s*true/);
  assert.match(source, /capture_copied_text:\s*false/);
  assert.match(source, /capture_value_css_selector_allowlist:\s*\[\]/);
  assert.equal(POSTHOG_INIT_CONFIG.disable_session_recording, true);
  assert.equal(POSTHOG_INIT_CONFIG.capture_exceptions, false);
});

test("Do Not Track or blocked cookies opt out of analytics", () => {
  const previous = globalThis.navigator;
  try {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { doNotTrack: "1", cookieEnabled: true },
    });
    assert.equal(analyticsBrowserOptOut(), true);
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { doNotTrack: "0", cookieEnabled: false },
    });
    assert.equal(analyticsBrowserOptOut(), true);
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { doNotTrack: "0", cookieEnabled: true },
    });
    assert.equal(analyticsBrowserOptOut(), false);
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { doNotTrack: "0", cookieEnabled: true, globalPrivacyControl: true },
    });
    assert.equal(analyticsBrowserOptOut(), true);
  } finally {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: previous });
  }
});

test("identify, pageview, and custom event payloads drop email, search, and auth fields", () => {
  const secret = "roofers in broward";
  const email = "person@example.com";
  const identify = sanitizeCaptureResult({
    event: "$identify",
    properties: {
      distinct_id: email,
      email,
      $email: email,
      password: "hunter2-secret",
      access_token: "auth-secret-value",
      otp: "998877",
      q: secret,
      search: secret,
      $ip: "203.0.113.10",
      $current_url: `https://www.contractortrusthub.com/search?q=${encodeURIComponent(secret)}&access_token=abc&email=${encodeURIComponent(email)}&state=FL`,
      $set: { email, name: "Pat Example", search: secret },
    },
    $set: { email, password: "hunter2-secret", search: secret },
  });
  // POSTHOG-4HUB-001: Contractor is anonymous-only and an email identifier drops the event.
  assert.equal(identify, null);
  const identifyJson = JSON.stringify(identify);
  assert.equal(identifyJson.includes(email), false);
  assert.equal(identifyJson.includes(secret), false);
  assert.equal(identifyJson.includes("hunter2-secret"), false);
  assert.equal(identifyJson.includes("auth-secret-value"), false);
  assert.equal(identifyJson.includes("998877"), false);
  assert.equal(identifyJson.includes("203.0.113.10"), false);
  assert.equal(identify?.properties?.$ip, undefined);

  const pageview = sanitizeCaptureResult(
    suppressExceptionCapture({
      event: "$pageview",
      properties: {
        $current_url: `https://www.contractortrusthub.com/search?q=${encodeURIComponent(secret)}&email=${encodeURIComponent(email)}&state=FL`,
        $exception_message: secret,
        $exception_list: [{ type: "Error", value: secret }],
      },
    }),
  );
  const pageJson = JSON.stringify(pageview);
  assert.equal(pageview?.event, "$pageview");
  assert.equal(pageJson.includes(secret), false);
  assert.equal(pageJson.includes(email), false);
  assert.equal(pageview?.properties?.$geoip_disable, true);

  const custom = sanitizeCaptureResult({
    event: "search_submitted",
    properties: {
      surface: "ask_form",
      success: true,
      stateCode: "FL",
      query: secret,
      email,
      password: "hunter2-secret",
    },
  });
  assert.equal(custom?.properties?.surface, "ask_form");
  assert.equal(custom?.properties?.success, true);
  // stateCode is not on the custom-property allowlist, so it is dropped.
  assert.equal(custom?.properties?.stateCode, undefined);
  assert.equal(custom?.properties?.hub, "contractor");
  const customJson = JSON.stringify(custom);
  assert.equal(customJson.includes(secret), false);
  assert.equal(customJson.includes(email), false);
  assert.equal(customJson.includes("hunter2-secret"), false);
});

test("a project key alone does not enable product analytics", () => {
  const saved = {
    key: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    debug: process.env.NEXT_PUBLIC_POSTHOG_DEBUG,
    activation: process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION,
    vercel: process.env.VERCEL_ENV,
    next: process.env.NEXT_PUBLIC_VERCEL_ENV,
  };
  try {
    process.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    process.env.VERCEL_ENV = "production";
    process.env.NEXT_PUBLIC_VERCEL_ENV = "production";
    delete process.env.NEXT_PUBLIC_POSTHOG_DEBUG;
    delete process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION;
    assert.equal(shouldEnablePosthog(), false);
    process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION = "enabled";
    // With the latch on, a key alone still needs a host and the canonical www host.
    assert.equal(posthogDisabledReason(), "missing_host");
    process.env.NEXT_PUBLIC_POSTHOG_HOST = "https://us.i.posthog.com";
    assert.equal(posthogDisabledReason(), "not_canonical_host");
    assert.equal(shouldEnablePosthog(), false);
    process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION = " true ";
    assert.equal(shouldEnablePosthog(), false);
    for (const activation of [" enabled", "enabled ", "\tenabled\n", "ENABLED", "Enabled", "1"]) {
      process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION = activation;
      assert.equal(shouldEnablePosthog(), false, JSON.stringify(activation));
    }
  } finally {
    for (const [name, value] of [
      ["NEXT_PUBLIC_POSTHOG_KEY", saved.key],
      ["NEXT_PUBLIC_POSTHOG_HOST", saved.host],
      ["NEXT_PUBLIC_POSTHOG_DEBUG", saved.debug],
      ["NEXT_PUBLIC_POSTHOG_ACTIVATION", saved.activation],
      ["VERCEL_ENV", saved.vercel],
      ["NEXT_PUBLIC_VERCEL_ENV", saved.next],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("sdk privacy 002 strips auth properties, adversarial urls, and private attributes", () => {
  const urls = [
    "https://qa.invalid/?state=qa%40example.invalid",
    "https://qa.invalid/?state=qa%2540example.invalid",
    "https://qa.invalid/?custom=qa%40example.invalid",
    "https://qa.invalid/?custom=%E0%A4%A",
    "https://qa.invalid/?auth_code=123456",
    "https://qa.invalid/?redirect_uri=https%3A%2F%2Ftarget.invalid%2F%3Fcode%3D123456",
    "https://qa.invalid/search/qa%40example.invalid",
    "https://qa.invalid/auth/callback?code=ab&state=FL",
  ];
  for (const input of urls) {
    const output = sanitizeAnalyticsUrl(input) || "";
    assert.doesNotThrow(() => decodeURIComponent(output), input);
    assert.equal(decodeURIComponent(output).includes("qa@example"), false, input);
    assert.equal(decodeURIComponent(output).includes("123456"), false, input);
    assert.equal(output.includes("%E0%A4%A"), false, input);
  }
  assert.equal(sanitizeAnalyticsUrl("https://qa.invalid/auth/callback?code=ab&state=FL"), "https://qa.invalid/auth/callback");

  const event = sanitizeCaptureResult({
    event: "$autocapture",
    properties: {
      code: "123456",
      auth_code: "654321",
      stateCode: "FL",
      $elements_chain: 'button:attr__data-note="PRIVATE_NOTE"attr__id="safe"attr_id="safe"',
      $elements: [{ tag_name: "button", "attr__data-note": "PRIVATE_NOTE", attr__id: "safe", attr_id: "safe" }],
    },
  });
  const json = JSON.stringify(event);
  assert.equal(json.includes("123456"), false);
  assert.equal(json.includes("654321"), false);
  assert.equal(json.includes("PRIVATE_"), false);
  assert.equal(event?.properties?.stateCode, "FL");
  assert.equal(event?.properties?.$geoip_disable, true);
});

test("sdk privacy 003 strips encoded urls and nested flag fields", () => {
  const urls = [
    "https://qa.invalid/search?%2571=eldercare-sensitive-query",
    "https://qa.invalid/search?redirect_uri=https%3A%2F%2Ftarget.invalid%2F%3FauthCode%3DAuthZ9x7",
    "https://qa.invalid/search?%2570assword=PwdZ9x7",
    "https://qa.invalid/search?searchTerm=eldercare-sensitive-query",
    "https://qa.invalid/search#access_token=AuthZ9x7",
  ];
  for (const input of urls) {
    const output = sanitizeAnalyticsUrl(input) || "";
    assert.equal(/eldercare-sensitive-query|AuthZ9x7|PwdZ9x7/.test(output), false, input);
  }
  assert.equal(sanitizeAnalyticsUrl("https://qa.invalid/auth/callback?code=ab&state=FL"), "https://qa.invalid/auth/callback");
  const body = sanitizeAnalyticsRequestBody(
    JSON.stringify({
      token: "phc_test",
      distinct_id: "visitor",
      person_properties: {
        query: "eldercare-sensitive-query",
        question: "family-sensitive-question",
        search: "treatment-sensitive-search",
        token: "AuthZ9x7",
        password: "PwdZ9x7",
        email: "alex@example.invalid",
        $lib: "web",
      },
    }),
  );
  assert.ok(body);
  assert.match(body, /phc_test/);
  assert.match(body, /"\$lib":"web"/);
  assert.equal(
    /eldercare-sensitive-query|family-sensitive-question|treatment-sensitive-search|AuthZ9x7|PwdZ9x7|alex@/.test(body),
    false,
  );
});
