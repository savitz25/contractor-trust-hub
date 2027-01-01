import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import {
  assertContractorExistsBeforeStreaming,
  renderContractorChildren,
} from "../lib/contractors/profile-stream-guard";
import { query, withDbClient } from "../lib/db";
import { HTML_LIMITED_BOTS } from "../lib/seo/crawler-html-limit";
import { bodyMarksProfileOverload, PROFILE_OVERLOAD_MARKER } from "../lib/seo/profile-overload-marker";
import { profileOverloadResponse } from "../lib/seo/profile-overload-http";
import { proxy } from "../proxy";
import { HTML_LIMITED_BOT_UA_RE } from "next/dist/shared/lib/router/utils/html-bots";
import type { ContractorDetail } from "../lib/contractors/types";
import {
  isSoftProfileLookupError,
  isTransientProfileDbError,
  metadataAfterProfileLookupError,
} from "../lib/seo/profile-lookup";
import { trustReportMetadata } from "../lib/seo/trust-report-seo";

process.env.DATABASE_URL = "invalid";
delete process.env.POSTGRES_URL;

function fakeClient(onSql?: (text: string) => void) {
  const sql: string[] = [];
  let releases = 0;
  const client = {
    async query(text: string) {
      sql.push(text);
      onSql?.(text);
      if (text.startsWith("SELECT")) return { rows: [{ n: sql.filter((s) => s.startsWith("SELECT")).length }] };
      return { rows: [] };
    },
    release() {
      releases += 1;
    },
  };
  return {
    client: client as unknown as PoolClient,
    sql,
    releases: () => releases,
  };
}

test("profile reads share one session client and do not reconnect", async () => {
  const outer = fakeClient();
  const inner = fakeClient();
  const rows = await withDbClient(outer.client, async () => {
    const first = await query<{ n: number }>("SELECT 1 AS n");
    const second = await withDbClient(inner.client, () => query<{ n: number }>("SELECT 2 AS n"));
    return [first[0]?.n, second[0]?.n];
  });

  assert.deepEqual(rows, [1, 2]);
  assert.deepEqual(
    outer.sql.filter((sql) => sql.startsWith("SELECT")),
    ["SELECT 1 AS n", "SELECT 2 AS n"],
  );
  assert.equal(inner.sql.length, 0);
  assert.equal(outer.releases(), 0);
  assert.equal(outer.sql.filter((sql) => sql.startsWith("SET statement_timeout")).length, 1);
  assert.equal(outer.sql.filter((sql) => sql === "BEGIN").length, 0);
  assert.equal(outer.sql.filter((sql) => sql === "COMMIT").length, 0);
});

test("parallel session reads do not overlap on the one client", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const sql: string[] = [];
  const client = {
    async query(text: string) {
      sql.push(text);
      if (text.startsWith("SELECT")) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight -= 1;
      }
      return { rows: [{ n: 1 }] };
    },
    release() {},
  };

  await withDbClient(client as unknown as PoolClient, () =>
    Promise.all([query("SELECT 1 AS n"), query("SELECT 2 AS n")]),
  );

  assert.equal(maxInFlight, 1);
  assert.equal(sql.filter((statement) => statement.startsWith("SET statement_timeout")).length, 1);
  assert.deepEqual(
    sql.filter((statement) => statement.startsWith("SELECT")),
    ["SELECT 1 AS n", "SELECT 2 AS n"],
  );
});

test("a custom statement timeout stays transactional and rolls back", async () => {
  const outer = fakeClient();
  await withDbClient(outer.client, () => query("SELECT 1", [], { statementTimeoutMs: 1500 }));
  assert.equal(outer.sql.filter((sql) => sql === "BEGIN").length, 1);
  assert.equal(outer.sql.filter((sql) => sql.startsWith("SET LOCAL statement_timeout")).length, 1);
  assert.equal(outer.sql.filter((sql) => sql === "COMMIT").length, 1);

  let selects = 0;
  const bound = fakeClient((sql) => {
    if (sql.startsWith("SELECT")) {
      selects += 1;
      throw new Error("EMAXCONNSESSION");
    }
  });
  await assert.rejects(
    () => withDbClient(bound.client, () => query("SELECT 1", [], { statementTimeoutMs: 1500 })),
    /EMAXCONNSESSION/,
  );
  assert.equal(selects, 1);
  assert.ok(bound.sql.includes("ROLLBACK"));
  assert.equal(bound.releases(), 0);
});

test("a session does not open a second connection after a capacity error", async () => {
  let selects = 0;
  const bound = fakeClient((sql) => {
    if (sql.startsWith("SELECT")) {
      selects += 1;
      throw new Error("EMAXCONNSESSION");
    }
  });

  await assert.rejects(
    () => withDbClient(bound.client, () => query("SELECT 1")),
    /EMAXCONNSESSION/,
  );
  assert.equal(selects, 1);
  assert.equal(bound.sql.includes("ROLLBACK"), false);
  assert.equal(bound.sql.filter((sql) => sql.startsWith("SET statement_timeout")).length, 1);
  assert.equal(bound.releases(), 0);
});

test("an unbound query refuses an invalid database url without connecting", { timeout: 5_000 }, async () => {
  await assert.rejects(() => query("SELECT 1"), /DATABASE_URL is missing or invalid/);
});

test("transient profile database errors are not turned into noindex metadata", () => {
  const timeout = new Error("canceling statement due to statement timeout");
  const connect = new Error("timeout exceeded when trying to connect");
  const capacity = new Error("MaxClientsInSessionMode");
  const undefinedTable = Object.assign(
    new Error('relation "contractors" does not exist'),
    { code: "42P01" },
  );
  const syntaxError = Object.assign(
    new Error("syntax error at or near invalid"),
    { code: "42601" },
  );
  const recoverableSocket = Object.assign(
    new Error("connect ECONNREFUSED"),
    { code: "ECONNREFUSED" },
  );
  const databaseShutdown = Object.assign(
    new Error("database system is shutting down"),
    { code: "57P01" },
  );
  const unexpected = new Error("unexpected profile lookup failure");

  assert.equal(isTransientProfileDbError(timeout), true);
  assert.equal(isTransientProfileDbError(connect), true);
  assert.equal(isTransientProfileDbError(capacity), true);
  assert.equal(isTransientProfileDbError(undefinedTable), false);
  assert.equal(isTransientProfileDbError(null), false);
  assert.equal(isSoftProfileLookupError(undefinedTable), false);
  assert.equal(isSoftProfileLookupError(syntaxError), false);
  assert.equal(isSoftProfileLookupError(recoverableSocket), true);
  assert.equal(isSoftProfileLookupError(databaseShutdown), false);
  assert.equal(isSoftProfileLookupError(unexpected), false);

  assert.throws(() => metadataAfterProfileLookupError(timeout), (err) => err === timeout);
  assert.throws(() => metadataAfterProfileLookupError(connect), (err) => err === connect);
  assert.throws(() => metadataAfterProfileLookupError(capacity), (err) => err === capacity);
  assert.throws(
    () => metadataAfterProfileLookupError(syntaxError),
    (err) => err === syntaxError,
  );
  assert.throws(
    () => metadataAfterProfileLookupError(undefinedTable),
    (err) => err === undefinedTable,
  );
  assert.throws(
    () => metadataAfterProfileLookupError(databaseShutdown),
    (err) => err === databaseShutdown,
  );
  assert.throws(() => metadataAfterProfileLookupError(unexpected), (err) => err === unexpected);

  const soft = metadataAfterProfileLookupError(recoverableSocket);
  const robots = soft.robots as { index?: boolean; follow?: boolean };
  assert.equal(robots.index, false);
  assert.equal(robots.follow, true);
});

test("only a confirmed missing profile uses notFound", () => {
  const page = readFileSync("app/contractors/[slug]/page.tsx", "utf8");
  const queries = readFileSync("lib/contractors/queries.ts", "utf8");

  assert.match(page, /title: "Contractor not found"/);
  assert.match(page, /if \(c === null\)/);
  assert.match(page, /if \(contractor === null\) notFound\(\)/);
  assert.match(
    page,
    /if \(isTransientProfileDbError\(e\) \|\| !isSoftProfileLookupError\(e\)\) throw e/,
  );
  assert.match(page, /return metadataAfterProfileLookupError\(error\)/);
  assert.match(page, /await withDbSession\(async \(\) =>/);
  assert.match(page, /if \(isProfileOverloadError\(sessionError\)\) profileOverloaded\(sessionError\)/);
  assert.match(queries, /return withDbSession\(\(\) => getContractorBySlugUncached\(slug, stateSlug\)\)/);
});

test("missing profile is rejected before the route loading boundary", async () => {
  const layout = readFileSync("app/contractors/[slug]/layout.tsx", "utf8");
  const guard = readFileSync("lib/contractors/profile-stream-guard.ts", "utf8");
  assert.match(guard, /if \(contractor === null\) notFound\(\)/);
  assert.match(layout, /return renderContractorChildren\(decodeURIComponent\(raw\), children\)/);
  assert.doesNotMatch(layout, /export async function assertContractorExistsBeforeStreaming/);
  assert.doesNotMatch(layout, /export async function renderContractorChildren/);
  assert.doesNotMatch(layout, /return null/);
  await assert.rejects(
    () => assertContractorExistsBeforeStreaming("b1-genuinely-missing", async () => null),
    (error: unknown) =>
      typeof error === "object" && error !== null &&
      "digest" in error && error.digest === "NEXT_HTTP_ERROR_FALLBACK;404",
  );
});

test("session-slot exhaustion is overload, not a missing profile", async () => {
  const capacity = new Error(
    "(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 4",
  );
  const api = await import("../app/api/profile-overload/route");
  assert.equal((await api.GET()).status, 503);
  assert.equal((await api.HEAD()).status, 503);
  assert.equal((await api.GET()).headers.get("retry-after"), "2");
  assert.equal((await api.GET()).headers.get("cache-control"), "no-store");
  assert.equal((await api.GET()).headers.get("x-robots-tag"), "noindex, nofollow");
  const body = await (await api.GET()).text();
  assert.match(body, /temporarily unavailable/);
  assert.doesNotMatch(body, /not found/i);
  const robots = readFileSync("app/robots.ts", "utf8");
  assert.match(robots, /disallow: \["\/api\/", "\/plan\/results"\]/);
  const overload = readFileSync("lib/profile-overload.ts", "utf8");
  const page = readFileSync("app/contractors/[slug]/page.tsx", "utf8");
  assert.doesNotMatch(overload, /redirect\(/);
  assert.doesNotMatch(overload, /\/api\/profile-overload/);
  assert.doesNotMatch(page, /http-equiv="refresh"/i);
  assert.match(page, /robots: \{ index: false, follow: false \}/);
  assert.match(page, /noteProfileOverload\(error, "\/contractors\/\[slug\]"\)/);
  const lines: string[] = [];
  const original = console.info;
  console.info = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  try {
    await assert.doesNotReject(() =>
      assertContractorExistsBeforeStreaming("b1-capacity-profile", async () => {
        throw capacity;
      }),
    );
  } finally {
    console.info = original;
  }
  assert.deepEqual(lines, ["[overload] reason=capacity route=/contractors/[slug]"]);
});

test("Googlebot waits for a complete head and the profile URL itself returns 503", async () => {
  const config = readFileSync("next.config.ts", "utf8");
  assert.match(config, /htmlLimitedBots: HTML_LIMITED_BOTS/);
  const limited = new RegExp(HTML_LIMITED_BOTS.source, "i");
  assert.equal(
    limited.test("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"),
    true,
  );
  assert.equal(limited.test("Mediapartners-Google"), true);
  assert.equal(limited.test("Mozilla/5.0 (compatible; Bingbot/2.0; +http://www.bing.com/bingbot.htm)"), true);
  assert.equal(
    limited.test("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"),
    false,
  );
  const configured = new Set(HTML_LIMITED_BOTS.source.split("|"));
  for (const token of HTML_LIMITED_BOT_UA_RE.source.split("|")) {
    assert.equal(configured.has(token), true, token);
  }
  assert.equal(configured.has("Googlebot"), true);

  const html = profileOverloadResponse("GET", "html");
  const head = profileOverloadResponse("HEAD", "html");
  const text = await html.text();
  assert.equal(html.status, 503);
  assert.equal(head.status, 503);
  assert.equal(html.headers.get("retry-after"), "2");
  assert.equal(html.headers.get("cache-control"), "no-store");
  assert.equal(html.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(html.headers.get("location"), null);
  assert.equal(head.headers.get("location"), null);
  assert.equal(await head.text(), "");
  assert.match(text, /<meta name="robots" content="noindex, nofollow">/);
  assert.doesNotMatch(text, /http-equiv="refresh"/i);
  assert.doesNotMatch(text, /not found/i);
  assert.doesNotMatch(text, /\/api\/profile-overload/);
  assert.equal(bodyMarksProfileOverload(text), false);
  assert.equal(bodyMarksProfileOverload(`<span id="${PROFILE_OVERLOAD_MARKER}">${PROFILE_OVERLOAD_MARKER}</span>`), true);
  assert.equal(bodyMarksProfileOverload("Lab Contractor 1"), false);

  const page = readFileSync("app/contractors/[slug]/page.tsx", "utf8");
  const overload = readFileSync("lib/profile-overload.ts", "utf8");
  const proxySource = readFileSync("proxy.ts", "utf8");
  assert.match(page, /return <ProfileOverloadMarker \/>/);
  assert.doesNotMatch(page, /profile-overload-status/);
  assert.doesNotMatch(page, /node:http/);
  assert.doesNotMatch(overload, /node:http/);
  assert.doesNotMatch(overload, /ServerResponse/);
  assert.doesNotMatch(overload, /redirect\(/);
  assert.equal(existsSync("lib/profile-overload-status.ts"), false);
  assert.equal(existsSync("instrumentation.ts"), false);
  assert.match(proxySource, /api\/specialist-identity\(\?:\/\|\$\)/);
  assert.match(proxySource, /NextResponse\.redirect\(url, 308\)/);
  assert.match(proxySource, /NextResponse\.rewrite/);

  const published = await proxy(new NextRequest("http://127.0.0.1/Florida"));
  assert.equal(published.status, 308);
  assert.match(published.headers.get("location") ?? "", /\/florida$/);

  const profile = await proxy(new NextRequest("http://127.0.0.1/contractors/lab-contractor-1"));
  assert.equal(profile.headers.get("location"), null);
  assert.equal(profile.status === 307 || profile.status === 308, false);
  assert.match(profile.headers.get("x-middleware-rewrite") ?? "", /\/api\/profile-document\/lab-contractor-1$/);

  const inner = await proxy(new NextRequest("http://127.0.0.1/contractors/lab-contractor-1", {
    headers: { "x-cth-profile-render": "1" },
  }));
  assert.equal(inner.headers.get("x-middleware-rewrite"), null);
  assert.equal(inner.headers.get("location"), null);

  const robots = await proxy(new NextRequest("http://127.0.0.1/robots.txt"));
  assert.equal(robots.headers.get("location"), null);
  assert.equal(robots.headers.get("x-middleware-rewrite"), null);
});

test("the early profile guard still rethrows transient C2 database errors", async () => {
  const timeout = new Error("canceling statement due to statement timeout");
  await assert.rejects(
    () =>
      assertContractorExistsBeforeStreaming("b1-timeout-profile", async () => {
        throw timeout;
      }),
    (error: unknown) => error === timeout,
  );
});

test("unexpected lookup failures propagate instead of becoming missing profiles", async () => {
  const unexpected = new Error("unexpected profile lookup failure");
  await assert.rejects(
    () =>
      assertContractorExistsBeforeStreaming("b1-unexpected-profile", async () => {
        throw unexpected;
      }),
    (error: unknown) => error === unexpected,
  );
  assert.throws(
    () => metadataAfterProfileLookupError(unexpected),
    (error: unknown) => error === unexpected,
  );

  for (const error of [
    Object.assign(new Error("syntax error at or near invalid"), { code: "42601" }),
    Object.assign(new Error('relation "contractors" does not exist'), { code: "42P01" }),
  ]) {
    await assert.rejects(
      () => assertContractorExistsBeforeStreaming("b1-programming-error", async () => {
        throw error;
      }),
      (caught: unknown) => caught === error,
    );
  }
});

test("recognized database errors retain the route soft-failure renderer", async () => {
  const databaseFailure = Object.assign(
    new Error("connect ECONNREFUSED"),
    { code: "ECONNREFUSED" },
  );
  await assert.doesNotReject(() =>
    assertContractorExistsBeforeStreaming("b1-database-error", async () => {
      throw databaseFailure;
    }),
  );

  const page = readFileSync("app/contractors/[slug]/page.tsx", "utf8");
  assert.match(
    page,
    /if \(isTransientProfileDbError\(e\) \|\| !isSoftProfileLookupError\(e\)\) throw e/,
  );
  assert.match(page, /Unable to load Trust Report/);
});

test("a valid profile passes the early guard and keeps indexable metadata", async () => {
  const profile = {
    id: "profile-test-id",
    slug: "b1-valid-regression-profile",
    displayName: "Valid Regression Profile",
    legalName: null,
    dbaName: null,
    primaryCity: null,
    primaryCounty: null,
    homeState: "FL",
    isThinProfile: true,
    licenses: [],
    entities: [],
    discipline: [],
  } satisfies ContractorDetail;
  const children = { type: "valid-profile-content" };
  const rendered = await renderContractorChildren(
    profile.slug,
    children,
    async () => profile,
  );

  assert.equal(rendered, children);
  const metadata = trustReportMetadata(profile);
  assert.deepEqual(metadata.robots, { index: true, follow: true });
  assert.match(
    String((metadata.alternates as { canonical: string }).canonical),
    /b1-valid-regression-profile/,
  );
});
