/**
 * CON-SEO-CREDENTIALS-CANONICAL-002
 *
 * Local fixtures only. Does not enable credential publication and does not
 * query the database. Out of scope, documented for a separate investigation
 * and intentionally not fixed here:
 * /credential-lookup-preview, /studios/[slug]/results,
 * /preview/osha-safety-record, and unresolved discovery routes.
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  credentialById,
  credentialJurisdiction,
  credentialLabel,
  credentialRegulator,
  credentialsPublished,
  searchCredentials,
  CREDENTIAL_PUBLICATION_FLAG,
} from "../lib/credentials/certified";
import { notFoundPageMetadata } from "../lib/seo/not-found-metadata";
import { pageMetadata } from "../lib/seo/page-meta";
import {
  isCredentialsSitemapExcluded,
  isPublishableSitemapLoc,
  nonContractorSitemapEntries,
  stableUniqueSitemapEntries,
} from "../lib/seo/sitemap-data";
import { absoluteUrl, PRODUCTION_SITE_URL } from "../lib/site";

const BASE = "ce590be5861baf3e80c566a599d7f79922f37377";
const R1 = "e08feed16c3f81c823a93d8ded0dc48a9a3d8bb4";
const ORIGIN = "https://www.contractortrusthub.com";
const LOOKUP_DESCRIPTION =
  "Look up government regulatory credentials separately from Contractor Trust Hub business profiles. A standalone credential is not a verified contractor business.";
const FL_ID = "ba4a69ac-1111-4111-8111-111111111111";
const NY_ID = "c0ffee00-2222-4222-8222-222222222222";
const UNKNOWN_ID = "00000000-0000-0000-0000-000000000000";

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function detailDescription(row: {
  id: string;
  license_number: string;
  source_dataset: string;
  occupation_code: string | null;
}): string {
  const label = credentialLabel(row);
  return `${label} ${row.license_number} is a standalone ${credentialJurisdiction(row)} regulatory credential from ${credentialRegulator(row)}. It is not a verified contractor business profile. Business identity linkage is not established.`;
}

function detailMetadata(row: {
  id: string;
  license_number: string;
  source_dataset: string;
  occupation_code: string | null;
}) {
  const label = credentialLabel(row);
  return {
    ...pageMetadata({
      title: `${label} ${row.license_number}`,
      description: detailDescription(row),
      path: `/credentials/${row.id}`,
      noIndex: true,
    }),
    robots: {
      index: false as const,
      follow: true as const,
      googleBot: { index: false as const, follow: true as const },
    },
  };
}

test("bare credential lookup canonicalizes to the production path and is noindex, follow", () => {
  const page = read("app/credentials/page.tsx");
  const head = page.slice(0, page.indexOf("export default"));
  assert.match(head, /path: "\/credentials"/);
  assert.match(head, /noIndex: true/);
  assert.match(page, new RegExp(LOOKUP_DESCRIPTION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(head, /searchParams/);
  assert.doesNotMatch(head, /generateMetadata/);
  assert.doesNotMatch(page, /canonical: `\$\{resolveShareOrigin\(\)\}\/`/);
  assert.equal((page.match(/searchCredentials\(/g) ?? []).length, 1);
  assert.doesNotMatch(page, /credentialById/);

  const metadata = {
    ...pageMetadata({
      title: "Credential Lookup",
      description: LOOKUP_DESCRIPTION,
      path: "/credentials",
      noIndex: true,
    }),
    robots: {
      index: false as const,
      follow: true as const,
      googleBot: { index: false as const, follow: true as const },
    },
  };
  assert.equal(metadata.alternates?.canonical, `${ORIGIN}/credentials`);
  assert.equal(metadata.alternates?.canonical, absoluteUrl("/credentials"));
  assert.equal(metadata.openGraph?.url, `${ORIGIN}/credentials`);
  assert.equal(metadata.openGraph?.title, "Credential Lookup");
  assert.equal(metadata.openGraph?.description, LOOKUP_DESCRIPTION);
  assert.equal(metadata.robots.index, false);
  assert.equal(metadata.robots.follow, true);
  assert.equal(metadata.robots.googleBot.index, false);
  assert.equal(metadata.robots.googleBot.follow, true);
  assert.doesNotMatch(String(metadata.alternates?.canonical), /\?/);
  assert.match(LOOKUP_DESCRIPTION, /not a verified contractor business/);
  assert.match(page, /googleBot: \{ index: false, follow: true \}/);
});

test("lookup query variants keep the bare canonical and the consumer search form", () => {
  const page = read("app/credentials/page.tsx");
  assert.match(page, /<form action="\/credentials" method="get"/);
  assert.match(page, /name="q"/);
  assert.match(page, /name="state"/);
  assert.match(page, /name="type"/);
  assert.match(page, /name="status"/);
  assert.match(page, /searchCredentials\(sp\)/);
  assert.match(page, /href=\{`\/credentials\/\$\{row\.id\}`\}/);
  assert.match(page, /A credential is not a verified canonical business profile\./);

  for (const query of [
    "?q=EC13001234",
    "?q=EC13001234&state=FL",
    "?q=smith&state=NY&type=ny_dol_mold&status=Expired",
  ]) {
    assert.equal(isCredentialsSitemapExcluded(`/credentials${query}`), true);
    assert.equal(
      isPublishableSitemapLoc(`${ORIGIN}/credentials${query}`),
      false,
    );
    assert.doesNotMatch(absoluteUrl("/credentials"), /\?/);
  }
});

test("valid Florida and New York standalone credentials self-canonicalize without a business identity claim", () => {
  const detail = read("app/credentials/[id]/page.tsx");
  assert.match(
    detail,
    /is a standalone \$\{credentialJurisdiction\(row\)\} regulatory credential from \$\{credentialRegulator\(row\)\}\. It is not a verified contractor business profile\. Business identity linkage is not established\./,
  );
  assert.match(detail, /path: `\/credentials\/\$\{row\.id\}`/);
  assert.doesNotMatch(detail, /path: `\/credentials\/\$\{id\}`/);
  assert.doesNotMatch(detail, /\/contractors\//);
  assert.match(detail, /This credential record is not a verified canonical business profile\./);
  assert.match(detail, /\["Business identity linkage", "Not established"\]/);
  assert.match(detail, /href="\/credentials"/);

  const florida = {
    id: FL_ID,
    license_number: "EC13001234",
    source_dataset: "fl_dbpr_eclb_08",
    occupation_code: null,
  };
  const newYork = {
    id: NY_ID,
    license_number: "NY-MOLD-88",
    source_dataset: "ny_dol_mold",
    occupation_code: null,
  };
  for (const row of [florida, newYork]) {
    const metadata = detailMetadata(row);
    const canonical = String(metadata.alternates?.canonical);
    assert.equal(canonical, `${ORIGIN}/credentials/${row.id}`);
    assert.equal(metadata.openGraph?.url, canonical);
    assert.equal(metadata.openGraph?.title, metadata.title);
    assert.equal(metadata.openGraph?.description, detailDescription(row));
    assert.equal(metadata.robots.index, false);
    assert.equal(metadata.robots.follow, true);
    assert.equal(metadata.robots.googleBot.index, false);
    assert.doesNotMatch(canonical, /\/contractors\//);
    assert.notEqual(canonical, ORIGIN);
    assert.notEqual(canonical, `${ORIGIN}/`);
    assert.match(String(metadata.description), /not a verified contractor business profile/);
    assert.match(String(metadata.description), /Business identity linkage is not established/);
  }
  assert.match(String(detailMetadata(florida).title), /Florida Electrical License EC13001234/);
  assert.match(String(detailMetadata(newYork).title), /New York Mold License NY-MOLD-88/);
  assert.match(String(detailMetadata(newYork).description), /New York State Department of Labor/);
});

test("missing, unpublished, and publication-disabled credentials keep the 404 contract and do not query", async () => {
  const detail = read("app/credentials/[id]/page.tsx");
  const certified = read("lib/credentials/certified.ts");
  assert.match(detail, /if \(!row\) return notFoundPageMetadata/);
  assert.match(detail, /if \(!credentialsPublished\(\)\) notFound\(\)/);
  assert.match(detail, /if \(!row\) notFound\(\)/);
  assert.match(detail, /const loadCredential = cache\(\(id: string\) => credentialById\(id\)\)/);
  assert.equal((detail.match(/credentialById\(/g) ?? []).length, 1);
  assert.equal((detail.match(/loadCredential\(/g) ?? []).length, 2);
  assert.doesNotMatch(detail, /searchCredentials/);
  assert.match(
    certified,
    /if \(!credentialsPublished\(\) \|\| !\/\^\[0-9a-f-\]\{36\}\$\/i\.test\(id\)\) return null/,
  );
  assert.match(certified, /contractor_id IS NULL/);
  assert.match(certified, /CONTRACTOR_CREDENTIAL_PUBLICATION_BATCH === CREDENTIAL_PUBLICATION_FLAG/);
  assert.equal(CREDENTIAL_PUBLICATION_FLAG, "certified-2026-10-01");

  assert.equal(notFoundPageMetadata.alternates?.canonical, null);
  const robots = notFoundPageMetadata.robots;
  assert.ok(robots && typeof robots === "object");
  if (!robots || typeof robots === "string") return;
  assert.equal(robots.index, false);
  assert.equal(robots.follow, true);
  assert.equal(notFoundPageMetadata.openGraph?.url, undefined);

  const previous = process.env.CONTRACTOR_CREDENTIAL_PUBLICATION_BATCH;
  process.env.CONTRACTOR_CREDENTIAL_PUBLICATION_BATCH = "disabled-local-fixture";
  try {
    assert.equal(credentialsPublished(), false);
    assert.equal(await credentialById(UNKNOWN_ID), null);
    assert.equal(await credentialById(FL_ID), null);
    assert.equal(await credentialById("not-a-uuid"), null);
    assert.deepEqual(
      await searchCredentials({ q: "EC13001234", state: "FL", type: "fl_dbpr_eclb_08", status: "Current" }),
      [],
    );
  } finally {
    if (previous === undefined) delete process.env.CONTRACTOR_CREDENTIAL_PUBLICATION_BATCH;
    else process.env.CONTRACTOR_CREDENTIAL_PUBLICATION_BATCH = previous;
  }
});

test("trailing slash stays on the framework default and robots.txt does not block credentials", () => {
  const nextConfig = read("next.config.ts");
  const robots = read("app/robots.ts");
  assert.doesNotMatch(nextConfig, /trailingSlash:\s*true/);
  assert.doesNotMatch(nextConfig, /source:\s*"\/credentials/);
  assert.match(robots, /allow: "\/"/);
  assert.match(robots, /disallow: \["\/api\/", "\/plan\/results"\]/);
  assert.doesNotMatch(robots, /\/credentials/);
});

test("sitemap negative guard excludes only credential routes and keeps the rest", () => {
  assert.equal(isCredentialsSitemapExcluded("/credentials"), true);
  assert.equal(isCredentialsSitemapExcluded("/credentials/"), true);
  assert.equal(isCredentialsSitemapExcluded(`/credentials/${FL_ID}`), true);
  assert.equal(isCredentialsSitemapExcluded(`/credentials/${FL_ID}/`), true);
  assert.equal(isCredentialsSitemapExcluded("/credentials?q=EC13"), true);
  assert.equal(isCredentialsSitemapExcluded("/credentials?q=smith&state=NY&type=ny_elevator&status=Expired"), true);
  assert.equal(isCredentialsSitemapExcluded(`${ORIGIN}/credentials?q=a&state=FL`), true);
  assert.equal(isCredentialsSitemapExcluded("/credential-lookup-preview"), false);
  assert.equal(isCredentialsSitemapExcluded("/credentialship"), false);
  assert.equal(isCredentialsSitemapExcluded("/credential"), false);
  assert.equal(isCredentialsSitemapExcluded("/verify"), false);
  assert.equal(isCredentialsSitemapExcluded("/contractors/credentials"), false);
  assert.equal(isCredentialsSitemapExcluded("/studios/example/results"), false);
  assert.equal(isCredentialsSitemapExcluded("/preview/osha-safety-record"), false);

  assert.equal(isPublishableSitemapLoc(absoluteUrl("/credentials")), false);
  assert.equal(isPublishableSitemapLoc(absoluteUrl(`/credentials/${NY_ID}`)), false);
  assert.equal(isPublishableSitemapLoc(`${ORIGIN}/credentials?q=abc&state=FL`), false);
  assert.equal(isPublishableSitemapLoc(absoluteUrl("/")), true);
  assert.equal(isPublishableSitemapLoc(absoluteUrl("/verify")), true);
  assert.equal(isPublishableSitemapLoc(absoluteUrl("/florida")), true);
  assert.equal(isPublishableSitemapLoc(absoluteUrl("/about")), true);
  assert.equal(isPublishableSitemapLoc(absoluteUrl("/contractors/example-profile")), true);
  assert.equal(isPublishableSitemapLoc(absoluteUrl("/account")), false);
  assert.equal(isPublishableSitemapLoc(absoluteUrl("/watch")), false);
  assert.equal(isPublishableSitemapLoc(absoluteUrl("/compare")), false);
  assert.equal(isPublishableSitemapLoc(absoluteUrl("/credential-lookup-preview")), true);

  const mixed = stableUniqueSitemapEntries(
    [
      "/",
      "/verify",
      "/account",
      "/watch",
      "/compare",
      "/credentials",
      `/credentials/${FL_ID}`,
      "/florida",
      "/about",
      "/contractors/example-profile",
      "/credential-lookup-preview",
    ].map((path) => ({ loc: absoluteUrl(path) })),
  ).map((entry) => entry.loc);
  assert.deepEqual(mixed, [
    absoluteUrl("/"),
    absoluteUrl("/about"),
    absoluteUrl("/contractors/example-profile"),
    absoluteUrl("/credential-lookup-preview"),
    absoluteUrl("/florida"),
    absoluteUrl("/verify"),
  ]);

  const published = nonContractorSitemapEntries();
  assert.equal(published.length, 1532);
  assert.equal(published.some((entry) => entry.loc.toLowerCase().includes("credential")), false);
  const locs = new Set(published.map((entry) => entry.loc));
  for (const path of ["/", "/verify", "/florida", "/about", "/new-york", "/plan"]) {
    assert.equal(locs.has(absoluteUrl(path)), true, path);
  }
});

test("homepage and contractor profile metadata stay on main, and R1 is untouched", () => {
  const layout = read("app/layout.tsx");
  const profile = read("app/contractors/[slug]/page.tsx");
  assert.match(layout, /alternates: \{ canonical: `\$\{resolveShareOrigin\(\)\}\/` \}/);
  assert.match(layout, /index: true/);
  assert.match(layout, /follow: true/);
  assert.match(profile, /trustReportMetadata\(c\)/);
  assert.equal(absoluteUrl("/"), PRODUCTION_SITE_URL);
  assert.equal(absoluteUrl("/credentials"), `${PRODUCTION_SITE_URL}/credentials`);

  const names = [
    ...execSync("git diff --name-only " + BASE, { encoding: "utf8" }).split("\n"),
    ...execSync("git ls-files --others --exclude-standard", { encoding: "utf8" }).split("\n"),
  ]
    .map((line) => line.trim())
    .filter(Boolean)
    .sort();
  assert.deepEqual(names, [
    "app/credentials/[id]/page.tsx",
    "app/credentials/page.tsx",
    "lib/seo/sitemap-data.ts",
    "scripts/test_con_seo_credentials_canonical_001.ts",
  ]);

  assert.equal(execSync("git merge-base HEAD " + R1, { encoding: "utf8" }).trim(), BASE);
  assert.equal(execSync("git rev-parse " + R1, { encoding: "utf8" }).trim(), R1);
  assert.equal(
    execSync("git -C /workspace/b8-work/cth-r1 rev-parse HEAD", { encoding: "utf8" }).trim(),
    R1,
  );
  assert.equal(
    execSync("git -C /workspace/b8-work/cth-r1 status --porcelain", { encoding: "utf8" }).trim(),
    "",
  );
  assert.equal(
    execSync("git rev-parse --abbrev-ref HEAD", { encoding: "utf8" }).trim(),
    "b8/con-seo-credentials-canonical-002",
  );
});
