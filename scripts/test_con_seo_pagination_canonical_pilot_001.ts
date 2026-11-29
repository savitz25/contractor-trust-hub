/**
 * CON-SEO-PAGINATION-CANONICAL-PILOT-001
 * Synthetic last-page fixtures. Does not query a database.
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DISCOVERY_PAGE_SIZE } from "../lib/discovery/queries";
import { kingPageDecision } from "../lib/discovery/washington-king-pagination";
import { absoluteUrl } from "../lib/site";

const PATH = "/washington/king";
const LAST = 4;

function decision(page: string | undefined, lastPage: number | null = LAST) {
  return kingPageDecision(PATH, page, lastPage);
}

test("bare, page 1, and page 2 through the last page use the working canonical policy", () => {
  assert.equal(decision(undefined).canonical, absoluteUrl(PATH));
  assert.equal(decision(undefined).kind, "absent");
  assert.equal(decision("1").kind, "page1_alias");
  assert.equal(decision("1").canonical, absoluteUrl(PATH));
  assert.equal(decision("1").effectivePage, 1);
  assert.equal(decision("2").kind, "valid_page");
  assert.equal(decision("2").canonical, absoluteUrl(`${PATH}?page=2`));
  assert.equal(decision("3").canonical, absoluteUrl(`${PATH}?page=3`));
  assert.equal(decision(String(LAST)).canonical, absoluteUrl(`${PATH}?page=${LAST}`));
  assert.equal(decision("2").canonicalPath, "/washington/king?page=2");
});

test("malformed, negative, zero, and out-of-range pages do not become self canonicals", () => {
  assert.equal(decision("2abc").kind, "malformed");
  assert.equal(decision("2.5").kind, "malformed");
  assert.equal(decision("2.5").effectivePage, 1);
  assert.equal(decision("-3").kind, "negative_or_zero");
  assert.equal(decision("0").kind, "negative_or_zero");
  assert.equal(decision("0").effectivePage, 1);
  assert.equal(decision("9").kind, "out_of_range");
  assert.equal(decision("9").effectivePage, 9);
  assert.equal(decision("9").canonical, absoluteUrl(PATH));
  assert.equal(decision("9", null).kind, "out_of_range");
  assert.equal(decision("9", null).canonical, absoluteUrl(PATH));
  assert.equal(decision("9", null).effectivePage, 9);
  assert.equal(decision("2", null).canonical, absoluteUrl(PATH));
  assert.equal(decision("2", null).effectivePage, 2);
  assert.equal(decision("2").kind, "valid_page");
  assert.doesNotMatch(decision("2").canonical, /utm_|sort=|filter=/);
});

test("tracking and filter parameters are not part of the canonical helper", () => {
  const tracked = kingPageDecision(PATH, "2", LAST);
  assert.equal(tracked.canonical, "https://www.contractortrusthub.com/washington/king?page=2");
  assert.doesNotMatch(tracked.canonical, /gclid|utm_source|sort/);
});

test("sequential listing links already omit page 1 and keep later pages crawlable", () => {
  const listing = readFileSync("components/discovery/DiscoveryListing.tsx", "utf8");
  assert.match(listing, /if \(page <= 1\) p\.delete\("page"\)/);
  assert.match(listing, /p\.set\("page", String\(page\)\)/);
  assert.match(listing, /aria-label="Pagination"/);
  assert.equal(DISCOVERY_PAGE_SIZE, 24);
});

test("the pilot does not edit shared metadata, sitemap, Florida, or the listing component", () => {
  const changed = execSync(
    "git diff --name-only ce590be5861baf3e80c566a599d7f79922f37377 && git ls-files --others --exclude-standard",
    { encoding: "utf8" },
  )
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const allowed = new Set([
    "app/washington/[segment]/page.tsx",
    "lib/discovery/washington-king-pagination.ts",
    "scripts/test_con_seo_pagination_canonical_pilot_001.ts",
  ]);
  for (const file of changed) assert.ok(allowed.has(file), file);
  assert.ok(!changed.includes("lib/seo/page-meta.ts"));
  assert.ok(!changed.includes("lib/seo/sitemap-data.ts"));
  assert.ok(!changed.includes("lib/discovery/metadata.ts"));
  assert.ok(!changed.includes("components/discovery/DiscoveryListing.tsx"));
  assert.ok(!changed.includes("app/florida/[segment]/page.tsx"));
  const page = readFileSync("app/washington/[segment]/page.tsx", "utf8");
  assert.match(page, /geo\.slug !== "king"/);
  assert.match(page, /kingPageDecision/);
  assert.doesNotMatch(page, /noIndex:\s*true/);
});
