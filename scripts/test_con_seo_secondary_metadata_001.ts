/**
 * CON-SEO-SECONDARY-METADATA-001
 *
 * Isolated contract for three already-noindex secondary routes.
 * Does not change robots, sitemap membership, publication policy, or
 * pagination canonicals. Query strings stay off the canonical so these
 * routes stop inheriting the homepage canonical from app/layout.tsx.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { absoluteUrl, PRODUCTION_SITE_URL } from "../lib/site";

process.env.NEXT_PUBLIC_SITE_URL = PRODUCTION_SITE_URL;

function read(path: string): string {
  return readFileSync(path, "utf8");
}

test("credential lookup preview keeps noindex, nofollow and a query-free self canonical", async () => {
  const src = read("app/credential-lookup-preview/page.tsx");
  assert.match(src, /const PREVIEW_PATH = "\/credential-lookup-preview"/);
  assert.match(src, /robots: \{ index: false, follow: false \}/);
  assert.match(src, /alternates: \{ canonical: absoluteUrl\(PREVIEW_PATH\) \}/);
  assert.match(src, /openGraph: \{ url: absoluteUrl\(PREVIEW_PATH\) \}/);
  assert.doesNotMatch(src, /pageMetadata\(/);
  assert.doesNotMatch(src.slice(0, src.indexOf("export default")), /searchParams/);

  const mod = await import("../app/credential-lookup-preview/page.tsx");
  assert.equal(mod.metadata.robots.index, false);
  assert.equal(mod.metadata.robots.follow, false);
  assert.equal(mod.metadata.alternates.canonical, absoluteUrl("/credential-lookup-preview"));
  assert.equal(mod.metadata.alternates.canonical, `${PRODUCTION_SITE_URL}/credential-lookup-preview`);
  assert.equal(mod.metadata.openGraph.url, mod.metadata.alternates.canonical);
  assert.equal(mod.metadata.title, "Credential lookup preview");
  assert.doesNotMatch(String(mod.metadata.alternates.canonical), /\?/);
});

test("OSHA safety-record preview keeps noindex, nofollow and a query-free self canonical", async () => {
  const src = read("app/preview/osha-safety-record/page.tsx");
  assert.match(src, /const OSHA_PREVIEW_PATH = "\/preview\/osha-safety-record"/);
  assert.match(src, /robots: \{ index: false, follow: false \}/);
  assert.match(src, /alternates: \{ canonical: absoluteUrl\(OSHA_PREVIEW_PATH\) \}/);
  assert.match(src, /openGraph: \{ url: absoluteUrl\(OSHA_PREVIEW_PATH\) \}/);
  assert.doesNotMatch(src, /pageMetadata\(/);

  const mod = await import("../app/preview/osha-safety-record/page.tsx");
  assert.equal(mod.metadata.robots.index, false);
  assert.equal(mod.metadata.robots.follow, false);
  assert.equal(mod.metadata.alternates.canonical, absoluteUrl("/preview/osha-safety-record"));
  assert.equal(mod.metadata.alternates.canonical, `${PRODUCTION_SITE_URL}/preview/osha-safety-record`);
  assert.equal(mod.metadata.openGraph.url, mod.metadata.alternates.canonical);
  assert.equal(mod.metadata.title, "OSHA safety record preview");
  assert.doesNotMatch(String(mod.metadata.alternates.canonical), /\?/);
});

test("studio results keep noindex, follow and a path-only canonical", async () => {
  const src = read("app/studios/[slug]/results/page.tsx");
  assert.match(src, /robots: \{ index: false, follow: true \}/);
  assert.match(src, /const path = `\/studios\/\$\{slug\}\/results`/);
  assert.match(src, /alternates: \{ canonical \}/);
  assert.doesNotMatch(src, /pageMetadata\(/);
  const metaFn = src.slice(src.indexOf("export async function generateMetadata"), src.indexOf("export default"));
  assert.doesNotMatch(metaFn, /searchParams/);

  const mod = await import("../app/studios/[slug]/results/page.tsx");
  const meta = await mod.generateMetadata({
    params: Promise.resolve({ slug: "kitchen" }),
    searchParams: Promise.resolve({ budget: "should-not-appear" }),
  });
  assert.equal(meta.robots.index, false);
  assert.equal(meta.robots.follow, true);
  assert.equal(meta.title, "Studio results — planning range & verified contractors");
  assert.equal(meta.alternates?.canonical, absoluteUrl("/studios/kitchen/results"));
  assert.equal(meta.alternates?.canonical, `${PRODUCTION_SITE_URL}/studios/kitchen/results`);
  assert.equal(meta.openGraph?.url, meta.alternates?.canonical);
  assert.doesNotMatch(String(meta.alternates?.canonical), /should-not-appear|\?/);
});

test("secondary routes stay out of the sitemap source and noindex helpers are untouched by this assertion", () => {
  const sitemap = read("lib/seo/sitemap-data.ts");
  assert.doesNotMatch(sitemap, /credential-lookup-preview/);
  assert.doesNotMatch(sitemap, /osha-safety-record/);
  assert.doesNotMatch(sitemap, /\/results/);
  assert.match(sitemap, /\{ path: "\/studios", priority: 0\.9, changefreq: "weekly" \}/);
  assert.match(sitemap, /SITEMAP_NOINDEX_PATHS = new Set\(\["\/account", "\/watch", "\/compare"\]\)/);

  const layout = read("app/layout.tsx");
  assert.match(layout, /canonical: `\$\{resolveShareOrigin\(\)\}\/`/);
});
