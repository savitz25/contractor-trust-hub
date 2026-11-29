/**
 * CON-SEO-SITEMAP-CONTRACT-HARNESS-001
 *
 * Characterizes the baseline sitemap contract with synthetic loaders.
 * Does not edit lib/seo/sitemap-data.ts and does not query a hosted database.
 * Observed behavior is not a proposal to change membership.
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { profileIndexRobots } from "../lib/contractors/profile-enrichment";
import { enrichedSitemapPageSql } from "../lib/contractors/profile-enrichment";
import {
  PUBLISHED_SITEMAP_CHILD_IDS,
  createSitemapShardPlan,
  getSitemapShardPlan,
  isPublishableSitemapLoc,
  isTransientSitemapFailure,
  nonContractorSitemapEntries,
  renderSitemapIndexXml,
  renderUrlSetXml,
  stableUniqueSitemapEntries,
} from "../lib/seo/sitemap-data";
import { createSitemapRouteHandlers } from "../lib/seo/sitemap-handlers";
import { PRODUCTION_SITE_URL } from "../lib/site";

const ORIGIN = PRODUCTION_SITE_URL;
const STATE_ROOTS = [
  "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut",
  "delaware", "florida", "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa",
  "kansas", "kentucky", "louisiana", "maine", "maryland", "massachusetts", "michigan",
  "minnesota", "mississippi", "missouri", "montana", "nebraska", "nevada", "new-hampshire",
  "new-jersey", "new-mexico", "new-york", "north-carolina", "north-dakota", "ohio",
  "oklahoma", "oregon", "pennsylvania", "rhode-island", "south-carolina", "south-dakota",
  "tennessee", "texas", "utah", "vermont", "virginia", "washington", "west-virginia",
  "wisconsin", "wyoming",
];

test("the harness does not edit the sitemap implementation", () => {
  const changed = execSync(
    "git diff --name-only ce590be5861baf3e80c566a599d7f79922f37377 && git ls-files --others --exclude-standard",
    { encoding: "utf8" },
  )
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  assert.deepEqual(changed, ["scripts/test_con_seo_sitemap_contract_harness_001.ts"]);
});

test("static entries include all 50 state roots on the production host and drop duplicates", () => {
  const entries = nonContractorSitemapEntries();
  const locs = entries.map((entry) => entry.loc);
  const uniqueLocs = new Set(locs);
  assert.ok(uniqueLocs.size <= locs.length);
  assert.ok(uniqueLocs.size > 0);
  for (const slug of STATE_ROOTS) {
    assert.ok(locs.includes(`${ORIGIN}/${slug}`), slug);
  }
  for (const loc of locs) {
    assert.ok(loc === ORIGIN || loc.startsWith(`${ORIGIN}/`), loc);
    assert.equal(isPublishableSitemapLoc(loc), true, loc);
    assert.doesNotMatch(loc, /\?/);
  }
  const unique = stableUniqueSitemapEntries([
    { loc: `${ORIGIN}/florida`, stableId: "b" },
    { loc: `${ORIGIN}/florida`, stableId: "a" },
    { loc: `${ORIGIN}/account` },
    { loc: `${ORIGIN}/watch` },
    { loc: `${ORIGIN}/compare` },
    { loc: `${ORIGIN}/florida?page=2` },
    { loc: "http://www.contractortrusthub.com/florida" },
    { loc: "https://contractortrusthub.com/florida" },
  ]);
  assert.deepEqual(unique.map((entry) => entry.loc), [`${ORIGIN}/florida`]);
});

test("credential routes are not static entries; the baseline loc checker still accepts them", () => {
  const locs = nonContractorSitemapEntries().map((entry) => entry.loc);
  assert.equal(locs.some((loc) => loc.includes("/credentials")), false);
  assert.equal(locs.some((loc) => loc.includes("credential-lookup-preview")), false);
  assert.equal(
    isPublishableSitemapLoc(`${ORIGIN}/credentials`),
    true,
    "observed baseline: /credentials is not in SITEMAP_NOINDEX_PATHS. Release B exclusion is not on this branch.",
  );
});

test("synthetic profile loader is called for Florida and the shard plan does not re-filter home state", async () => {
  const calls: { stateSlug?: string }[] = [];
  const plan = await getSitemapShardPlan(async (options) => {
    calls.push(options);
    return [
      { id: "fl-1", slug: "fl-synthetic", contentChangedAt: "2026-01-02T00:00:00.000Z" },
      { id: "az-1", slug: "az-synthetic", contentChangedAt: null },
      { id: "bad", slug: "bad/slug", contentChangedAt: null },
    ];
  });
  const rows = await plan.entriesForChild(0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.stateSlug, "fl");
  assert.deepEqual([...PUBLISHED_SITEMAP_CHILD_IDS], [0]);
  assert.deepEqual([...plan.childIds], [0]);
  const profileLocs = rows.map((row) => row.loc).filter((loc) => loc.includes("/contractors/"));
  assert.deepEqual(profileLocs, [
    `${ORIGIN}/contractors/az-synthetic`,
    `${ORIGIN}/contractors/fl-synthetic`,
  ]);
  assert.equal(plan.retry, false);
  const index = renderSitemapIndexXml(plan.childIds);
  assert.match(index, /\/sitemap\/0\.xml/);
  const xml = renderUrlSetXml(rows);
  assert.match(xml, /fl-synthetic/);
  assert.doesNotMatch(xml, /bad\/slug/);
});

test("Florida SQL predicate is characterized and not modified", () => {
  const sql = enrichedSitemapPageSql();
  assert.match(sql, /c\.enriched/);
  assert.match(sql, /c\.is_thin_profile = FALSE/);
  assert.match(sql, /c\.home_state = \$1/);
  assert.match(sql, /c\.license_sources/);
  const source = readFileSync("lib/seo/sitemap-data.ts", "utf8");
  assert.match(source, /stateSlug: "fl"/);
  assert.doesNotMatch(source, /isCredentialsSitemapExcluded/);
});

test("indexability and empty or failed snapshots stay distinct from sitemap membership", async () => {
  assert.deepEqual(profileIndexRobots(true), { index: true, follow: true });
  assert.deepEqual(profileIndexRobots(false), { index: false, follow: true });
  const empty = await createSitemapShardPlan({
    staticEntries: [],
    profilePageHasRows: async () => false,
    profileEntries: async () => [],
  });
  assert.deepEqual([...empty.childIds], []);
  assert.equal(empty.retry, false);
  const failed = await createSitemapShardPlan({
    staticEntries: [{ loc: `${ORIGIN}/florida` }],
    profilePageHasRows: async () => false,
    profileEntries: async () => {
      throw new Error("canceling statement due to statement timeout");
    },
  });
  const rows = await failed.entriesForChild(0);
  assert.equal(failed.retry, true);
  assert.equal(isTransientSitemapFailure(new Error("statement timeout")), true);
  assert.deepEqual(rows.map((row) => row.loc), [`${ORIGIN}/florida`]);
});

test("a zero-URL manifest index is HTTP 200 with no loc entries and a missing child is 404", async () => {
  const plan = await createSitemapShardPlan({
    staticEntries: [],
    profilePageHasRows: async () => false,
    profileEntries: async () => [],
  });
  assert.deepEqual([...plan.childIds], []);
  assert.equal(plan.retry, false);
  const routes = createSitemapRouteHandlers(async () => plan);
  const index = await routes.index();
  assert.equal(index.status, 200);
  const xml = await index.text();
  assert.doesNotMatch(xml, /<loc[\s>]/);
  const missing = await routes.child("3");
  assert.equal(missing.status, 404);
  const body = await missing.text();
  assert.equal(body.includes("temporarily unavailable"), false);
});

test("/plan is a Florida planning route in source and this harness does not change its membership", () => {
  const page = readFileSync("app/plan/page.tsx", "utf8");
  assert.match(page, /path: "\/plan"/);
  assert.match(page, /Florida/);
  assert.doesNotMatch(page, /noIndex:\s*true/);
  const locs = nonContractorSitemapEntries().map((entry) => entry.loc);
  assert.ok(locs.includes(`${ORIGIN}/plan`));
  assert.ok(locs.includes(`${ORIGIN}/plan/start`));
  assert.equal(locs.includes(`${ORIGIN}/plan/results`), false);
});
