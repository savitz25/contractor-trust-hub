import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { PoolClient } from "pg";
import {
  assertContractorExistsBeforeStreaming,
  renderContractorChildren,
} from "../lib/contractors/profile-stream-guard";
import { query, withDbClient } from "../lib/db";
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
  assert.match(page, /if \(isProfileOverloadError\(sessionError\)\) profileOverloaded\(\)/);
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
  const { GET, HEAD } = await import("../app/api/profile-overload/route");
  assert.equal((await GET()).status, 503);
  assert.equal((await HEAD()).status, 503);
  assert.equal((await GET()).headers.get("retry-after"), "2");
  assert.match(await (await GET()).text(), /temporarily unavailable/);
  assert.doesNotMatch(await (await GET()).text(), /not found/i);
  await assert.rejects(
    () =>
      assertContractorExistsBeforeStreaming("b1-capacity-profile", async () => {
        throw capacity;
      }),
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "digest" in error &&
      String(error.digest).startsWith("NEXT_REDIRECT;") &&
      String(error.digest).includes("/api/profile-overload"),
  );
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
