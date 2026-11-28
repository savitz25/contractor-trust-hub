import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dbDiagnosticCode, dbUserFacingError } from "../lib/db";
import { isSafeApplicationErrorCode, publicProfileDbMessage } from "../lib/public-error";
import { isSoftProfileLookupError, metadataAfterProfileLookupError } from "../lib/seo/profile-lookup";

const PASSWORD = "s3cret-password";
const USER = "app_user_b7sec";
const HOST = "db.projrefzz99secret.supabase.co";
const PROJECT = "projrefzz99secret";
const TABLE = "secret_licenses_b7";
const SQL = `select secret_token from ${TABLE} where token = '${PASSWORD}'`;
const CONNECTION = `postgres://${USER}:${PASSWORD}@${HOST}:5432/postgres`;
const FORBIDDEN = [PASSWORD, USER, HOST, PROJECT, TABLE, "postgres://", "5432", "6543", "10.1.2.3", "secret_token", SQL];

function poisoned(message: string, code?: string): Error {
  const error = new Error(message);
  if (code) Object.assign(error, { code, address: "10.1.2.3", port: 5432, hostname: HOST });
  return error;
}

const LEAKS = [
  poisoned(`connect ECONNREFUSED ${HOST}:5432`, "ECONNREFUSED"),
  poisoned(`getaddrinfo ENOTFOUND ${HOST}`, "ENOTFOUND"),
  poisoned(`password authentication failed for user "${USER}"`, "28P01"),
  poisoned(CONNECTION),
  poisoned(`relation "${TABLE}" does not exist`, "42P01"),
  poisoned(`syntax error at or near ${SQL}`, "42601"),
  poisoned(`invalid input syntax for type uuid: "${PASSWORD}"`, "22P02"),
  poisoned(`SASL authentication failed host=${HOST} port=6543 user=${USER} password=${PASSWORD}`),
  poisoned(`DATABASE_URL is missing or invalid. ${CONNECTION}`),
  poisoned(`no pg_hba.conf entry for host ${HOST} user ${USER}`, "28000"),
];

function assertRedacted(label: string, value: string): void {
  for (const token of FORBIDDEN) {
    assert.equal(value.includes(token), false, `${label} exposed ${token}`);
  }
}

test("public database messages omit driver secrets", () => {
  for (const error of LEAKS) {
    const facing = dbUserFacingError(error);
    const profile = publicProfileDbMessage();
    const html = `<span class="opacity-70">(Technical: ${facing})</span><p>${profile}</p>`;
    const flight = `<script>self.__next_f.push([1,${JSON.stringify(html)}])</script>`;
    assertRedacted("html", html);
    assertRedacted("flight", flight);
    assertRedacted("diagnostic", dbDiagnosticCode(error));
    assert.equal(facing, "database error");
  }
});

test("timeout and capacity sentences stay available without secrets", () => {
  const connect = new Error(`timeout exceeded when trying to connect ${CONNECTION}`);
  const capacity = new Error(`remaining connection slots are reserved ${CONNECTION}`);
  const query = new Error(`canceling statement due to statement timeout ${SQL}`);
  assert.equal(dbUserFacingError(connect), "timeout exceeded when trying to connect");
  assert.equal(dbUserFacingError(capacity), "timeout exceeded when trying to connect");
  assert.equal(dbUserFacingError(query), "search took too long — try a more specific name or license number");
  assert.equal(dbDiagnosticCode(connect), "kind=connect_timeout");
  assert.equal(dbDiagnosticCode(capacity), "kind=capacity");
  assert.equal(dbDiagnosticCode(query), "kind=query_timeout");
  assertRedacted("connect diagnostic", dbDiagnosticCode(connect));
  assertRedacted("query public", dbUserFacingError(query));
});

test("soft profile metadata stays fixed and the rendered sentence is fixed", () => {
  const error = poisoned(`DATABASE_URL is missing or invalid. ${CONNECTION}`, "ERR_INVALID_URL");
  assert.equal(isSoftProfileLookupError(error), true);
  const metadata = metadataAfterProfileLookupError(error);
  const encoded = JSON.stringify(metadata);
  assertRedacted("metadata", encoded);
  assert.equal(metadata.robots && typeof metadata.robots === "object" ? metadata.robots.index : undefined, false);
  assert.equal(publicProfileDbMessage(), "Database connection failed.");
  const page = readFileSync("app/contractors/[slug]/page.tsx", "utf8");
  assert.match(page, /if \(isTransientProfileDbError\(e\) \|\| !isSoftProfileLookupError\(e\)\) throw e/);
  assert.match(page, /Unable to load Trust Report/);
  assert.match(page, /publicProfileDbMessage\(\)/);
  assert.doesNotMatch(page, /e instanceof Error \? e\.message/);
});

test("programming errors still propagate instead of becoming public copy", () => {
  const error = poisoned(`relation "${TABLE}" does not exist`, "42P01");
  assert.equal(isSoftProfileLookupError(error), false);
  assert.throws(() => metadataAfterProfileLookupError(error), (caught) => caught === error);
});

test("application API codes stay exact and driver text is not an API code", () => {
  const prefixes = ["invalid_", "unsupported_", "clarification_"];
  assert.equal(isSafeApplicationErrorCode("invalid_geography:summit_is_city_in_union_county", prefixes), true);
  assert.equal(isSafeApplicationErrorCode("unsupported_state", prefixes), true);
  assert.equal(isSafeApplicationErrorCode("clarification_required", prefixes), true);
  assert.equal(isSafeApplicationErrorCode("invalid_page", ["invalid_", "unsupported_"]), true);
  for (const error of LEAKS) {
    assert.equal(isSafeApplicationErrorCode(error.message, prefixes), false);
    const body = { resultState: "BACKEND_UNAVAILABLE", errorCode: "execution_unavailable" };
    assertRedacted("api", JSON.stringify(body));
  }
  const driverAsCode = poisoned(`invalid_password ${CONNECTION}`);
  assert.equal(isSafeApplicationErrorCode(driverAsCode.message, prefixes), false);
  const route = readFileSync("app/api/specialist-execution/v2/route.ts", "utf8");
  const search = readFileSync("app/search/page.tsx", "utf8");
  const names = readFileSync("app/api/specialist-execution/name-candidates/v1/route.ts", "utf8");
  for (const source of [route, search, names]) {
    assert.match(source, /isSafeApplicationErrorCode\(/);
    assert.doesNotMatch(source, /console\.error\([^)]*error\.message/);
  }
  assert.match(route, /errorCode: "execution_unavailable"/);
});

test("database logs no longer interpolate the driver message", () => {
  const db = readFileSync("lib/db.ts", "utf8");
  const sitemap = readFileSync("lib/seo/sitemap-data.ts", "utf8");
  assert.doesNotMatch(db, /msg=\$\{msg/);
  assert.doesNotMatch(db, /return err instanceof Error \? err\.message/);
  assert.match(db, /dbDiagnosticCode\(err\)/);
  assert.match(sitemap, /dbDiagnosticCode\(error\)/);
  assert.doesNotMatch(sitemap, /message\.slice\(0, 200\)/);
  const code = dbDiagnosticCode(poisoned(CONNECTION, "28P01"));
  assert.equal(code, "kind=other pg=28P01");
  assertRedacted("pg diagnostic", code);
});
