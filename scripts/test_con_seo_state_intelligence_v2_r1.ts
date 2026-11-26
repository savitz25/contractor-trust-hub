/**
 * CON-SEO-STATE-INTELLIGENCE-V2-R1
 * Author regression. Not an independent certification.
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CONTRACTOR_STATE_INTEL_V1 } from "../lib/intelligence/os-layer";
import { CO_STATE_INTEL_VERSION } from "../lib/colorado-intelligence/publication";
import { NJ_STATE_INTEL_VERSION } from "../lib/new-jersey-intelligence/publication";
import { WA_STATE_INTEL_VERSION } from "../lib/washington-intelligence/publication";
import { COLORADO_INTELLIGENCE_GATE } from "../lib/colorado-intelligence/publication";
import { NEW_JERSEY_INTELLIGENCE_GATE } from "../lib/new-jersey-intelligence/publication";
import { WASHINGTON_INTELLIGENCE_GATE } from "../lib/washington-intelligence/publication";
import {
  PILOT_SLUGS,
  STATE_GATEWAYS,
  getStateGatewayV2,
  isFuturePilotEligible,
  isPilotSlug,
} from "../lib/states/gateway-v2";
import { pilotVerifyHref } from "../lib/states/gateway-v2-links";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "ce590be5861baf3e80c566a599d7f79922f37377";

const ALLOWED = new Set([
  "app/colorado/page.tsx",
  "app/florida/page.tsx",
  "app/new-jersey/page.tsx",
  "app/washington/page.tsx",
  "app/wisconsin/page.tsx",
  "components/states/state-gateway-v2-pilot.tsx",
  "lib/states/gateway-v2-links.ts",
  "lib/states/gateway-v2.ts",
  "scripts/test_con_seo_state_intelligence_v2_r1.ts",
]);

const AUDITED_INTERNAL = new Set([
  "/guides/how-to-verify-florida-contractor",
  "/guides/florida-contractor-license-types",
  "/guides/florida-contractor-red-flags",
  "/florida/broward",
  "/florida/palm-beach",
  "/florida/miami-dade",
  "/florida/pinellas",
  "/ask?q=Florida%20contractor%20license",
  "/washington/king",
  "/washington/seattle",
  "/washington/electrical",
  "/washington/projects/kitchen-remodel",
  "/washington/projects/roofing",
  "/ask?q=Washington%20L%26I%20contractor%20registration",
  "/new-jersey/monmouth-county",
  "/new-jersey/middlesex-county",
  "/new-jersey/somerset-county",
  "/new-jersey/union-county",
  "/new-jersey#hic",
  "/new-jersey#counties",
  "/ask?q=New%20Jersey%20home%20improvement%20contractor%20registration",
  "/colorado#gc-limit",
  "/ask?q=Colorado%20electrical%20plumbing%20contractor%20license",
  "/wisconsin#credentials",
  "/wisconsin#lookup",
  "/wisconsin#discipline",
  "/wisconsin#complaints",
  "/wisconsin#sources",
  "/ask?q=Wisconsin%20contractor%20license",
  "/verify",
  "/verify?state=wa",
  "/verify?state=nj",
  "/verify?state=co",
]);

function changedFiles(): string[] {
  const out = execSync(`git diff --name-only ${BASE} && git ls-files --others --exclude-standard`, {
    cwd: ROOT,
    encoding: "utf8",
  });
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

test("diff is limited to the V2 pilot files", () => {
  const changed = changedFiles();
  assert.ok(changed.length > 0);
  for (const file of changed) {
    assert.ok(ALLOWED.has(file), `unexpected change ${file}`);
  }
  assert.ok(!changed.includes("lib/seo/sitemap-data.ts"));
  assert.ok(!changed.includes("lib/seo/page-meta.ts"));
  assert.ok(!changed.includes("app/layout.tsx"));
  assert.ok(!changed.includes("app/alaska/page.tsx"));
});

test("registry covers the 50 state routes and nothing else", () => {
  const expected = [
    "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut",
    "delaware", "florida", "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa",
    "kansas", "kentucky", "louisiana", "maine", "maryland", "massachusetts", "michigan",
    "minnesota", "mississippi", "missouri", "montana", "nebraska", "nevada", "new-hampshire",
    "new-jersey", "new-mexico", "new-york", "north-carolina", "north-dakota", "ohio",
    "oklahoma", "oregon", "pennsylvania", "rhode-island", "south-carolina", "south-dakota",
    "tennessee", "texas", "utah", "vermont", "virginia", "washington", "west-virginia",
    "wisconsin", "wyoming",
  ];
  const slugs = STATE_GATEWAYS.map((row) => row.slug).sort();
  assert.deepEqual(slugs, [...expected].sort());
  for (const slug of expected) {
    assert.equal(existsSync(path.join(ROOT, "app", slug, "page.tsx")), true, slug);
  }
});

test("five pilots are differentiated and the other 45 are not rendered by the registry", () => {
  assert.deepEqual([...PILOT_SLUGS], ["florida", "washington", "new-jersey", "colorado", "wisconsin"]);
  const purposes = PILOT_SLUGS.map((slug) => getStateGatewayV2(slug)!.purpose);
  assert.equal(new Set(purposes).size, 5);
  assert.match(purposes[0], /DBPR/);
  assert.match(purposes[1], /L&I/);
  assert.match(purposes[2], /Home Improvement/);
  assert.match(purposes[3], /DORA/);
  assert.match(purposes[4], /DSPS/);
  for (const row of STATE_GATEWAYS) {
    if (row.pilot) {
      assert.ok(row.purpose.length > 40);
      assert.ok(row.coverageLimitations.length > 0);
      assert.equal(isFuturePilotEligible(row), false);
    } else {
      assert.equal(row.purpose, "");
      assert.equal(row.pathways.length, 0);
      assert.equal(isPilotSlug(row.slug), false);
    }
  }
  const alaska = getStateGatewayV2("alaska");
  assert.ok(alaska);
  assert.equal(alaska.pilot, false);
  assert.equal(alaska.architecture, "t0_inline");
  assert.equal(isFuturePilotEligible(alaska), false);
  assert.match(alaska.coverageLimitations[0], /indexable/);
});

test("registry prose has no three-digit population and no publication switch", () => {
  for (const row of STATE_GATEWAYS) {
    const blob = JSON.stringify(row);
    assert.doesNotMatch(blob, /\d{3,}/);
    assert.equal("robotsIndex" in row, false);
    assert.equal("verifyLive" in row, false);
  }
});

test("versions point at existing publication constants", () => {
  assert.equal(getStateGatewayV2("florida")!.intelVersion, CONTRACTOR_STATE_INTEL_V1);
  assert.equal(getStateGatewayV2("washington")!.intelVersion, WA_STATE_INTEL_VERSION);
  assert.equal(getStateGatewayV2("new-jersey")!.intelVersion, NJ_STATE_INTEL_VERSION);
  assert.equal(getStateGatewayV2("colorado")!.intelVersion, CO_STATE_INTEL_VERSION);
  assert.equal(getStateGatewayV2("wisconsin")!.intelVersion, null);
});

test("existing index gates stay indexable", () => {
  assert.equal(WASHINGTON_INTELLIGENCE_GATE.robotsIndex, true);
  assert.equal(NEW_JERSEY_INTELLIGENCE_GATE.robotsIndex, true);
  assert.equal(COLORADO_INTELLIGENCE_GATE.robotsIndex, true);
  assert.equal(WASHINGTON_INTELLIGENCE_GATE.path, "/washington");
  assert.equal(NEW_JERSEY_INTELLIGENCE_GATE.path, "/new-jersey");
  assert.equal(COLORADO_INTELLIGENCE_GATE.path, "/colorado");
  const florida = readFileSync(path.join(ROOT, "app/florida/page.tsx"), "utf8");
  const wisconsin = readFileSync(path.join(ROOT, "app/wisconsin/page.tsx"), "utf8");
  assert.match(florida, /discoveryMetadata/);
  assert.doesNotMatch(florida, /noIndex:\s*true/);
  assert.match(wisconsin, /path:\s*"\/wisconsin"/);
  assert.doesNotMatch(wisconsin, /noIndex/);
  assert.equal(pilotVerifyHref("florida"), "/verify");
  assert.equal(pilotVerifyHref("washington"), "/verify?state=wa");
  assert.equal(pilotVerifyHref("colorado"), "/verify?state=co");
  assert.equal(pilotVerifyHref("new-jersey"), "/verify?state=nj");
  assert.equal(pilotVerifyHref("wisconsin"), null);
  assert.equal(pilotVerifyHref("alaska"), null);
});

test("internal pilot links are the audited set", () => {
  const hrefs = new Set<string>();
  for (const slug of PILOT_SLUGS) {
    const row = getStateGatewayV2(slug)!;
    for (const link of row.pathways) {
      assert.ok(link.href.startsWith("/"), link.href);
      assert.ok(!link.href.includes("/contractors/"), link.href);
      assert.ok(!link.href.includes("/credentials"), link.href);
      assert.ok(AUDITED_INTERNAL.has(link.href), link.href);
      hrefs.add(link.href);
    }
    const verify = pilotVerifyHref(slug);
    if (verify) {
      assert.ok(AUDITED_INTERNAL.has(verify), verify);
      hrefs.add(verify);
    }
  }
  assert.equal(hrefs.has("/washington/king"), true);
  assert.equal(hrefs.has("/new-jersey/monmouth-county"), true);
  for (const href of [
    "/guides/how-to-verify-florida-contractor",
    "/guides/florida-contractor-license-types",
    "/guides/florida-contractor-red-flags",
  ]) {
    const rel = href.slice(1);
    assert.equal(existsSync(path.join(ROOT, "app", rel, "page.tsx")), true, href);
  }
  assert.equal(existsSync(path.join(ROOT, "app/washington/[segment]/page.tsx")), true);
  assert.equal(existsSync(path.join(ROOT, "app/washington/projects/[project]/page.tsx")), true);
  assert.equal(existsSync(path.join(ROOT, "app/florida/[segment]/page.tsx")), true);
  assert.equal(existsSync(path.join(ROOT, "app/new-jersey/[county]/page.tsx")), true);
  assert.equal(existsSync(path.join(ROOT, "app/verify/page.tsx")), true);
  assert.equal(existsSync(path.join(ROOT, "app/ask/page.tsx")), true);
});

test("Florida guide does not add a browse or second snapshot call", () => {
  const florida = readFileSync(path.join(ROOT, "app/florida/page.tsx"), "utf8");
  const guide = readFileSync(path.join(ROOT, "components/states/state-gateway-v2-pilot.tsx"), "utf8");
  const links = readFileSync(path.join(ROOT, "lib/states/gateway-v2-links.ts"), "utf8");
  assert.equal((florida.match(/await getFloridaIntelligenceSnapshot\(/g) || []).length, 1);
  assert.doesNotMatch(florida, /listFloridaBrowse/);
  assert.doesNotMatch(guide, /listFloridaBrowse/);
  assert.doesNotMatch(links, /listFloridaBrowse/);
  assert.doesNotMatch(florida, /from "@\/lib\/discovery\/queries"/);
  assert.match(florida, /export const dynamic = "force-dynamic"/);
});

test("sitemap source still lists every state root and was not edited", () => {
  const sitemap = readFileSync(path.join(ROOT, "lib/seo/sitemap-data.ts"), "utf8");
  for (const row of STATE_GATEWAYS) {
    assert.match(sitemap, new RegExp(`path:\\s*"${row.path.replace("/", "\\/")}"`));
  }
  const baseSitemap = execSync(`git show ${BASE}:lib/seo/sitemap-data.ts`, {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(sitemap, baseSitemap);
});

test("non-pilot state pages match the base tree", () => {
  for (const row of STATE_GATEWAYS) {
    if (row.pilot) continue;
    const rel = `app/${row.slug}/page.tsx`;
    const now = readFileSync(path.join(ROOT, rel), "utf8");
    const base = execSync(`git show ${BASE}:${rel}`, { cwd: ROOT, encoding: "utf8" });
    assert.equal(now, base, rel);
  }
});

test("future pilots are untouched v1 gates only", () => {
  const future = STATE_GATEWAYS.filter(isFuturePilotEligible).map((row) => row.slug);
  assert.ok(future.includes("oregon"));
  assert.ok(future.includes("texas"));
  assert.ok(!future.includes("florida"));
  assert.ok(!future.includes("wisconsin"));
  assert.ok(!future.includes("alaska"));
  assert.ok(!future.includes("kentucky"));
});
