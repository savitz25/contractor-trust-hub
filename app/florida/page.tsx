import type { Metadata } from "next";
import { StateGatewayV2Pilot } from "@/components/states/state-gateway-v2-pilot";
import { FloridaStateIntelligence } from "@/components/intelligence/FloridaStateIntelligence";
import { getDiscoveryState } from "@/lib/discovery/config";
import { getFloridaIntelligenceSnapshot } from "@/lib/intelligence/florida-snapshot";
import { discoveryMetadata } from "@/lib/discovery/metadata";

const PUBLIC = "florida";

/**
 * Dynamic so Vercel SSG does not open many parallel DB sessions
 * (Supabase session pooler EMAXCONNSESSION). Intelligence aggregations are
 * cached in lib/intelligence/florida-snapshot.ts.
 */
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const state = getDiscoveryState(PUBLIC)!;
  return discoveryMetadata({
    state,
    title: "Florida Contractor Intelligence — License, County & Public-Record Research",
    description:
      "Research Florida contractor credentials, trade categories, HQ/base county distribution, and public regulatory records. Independent Trust Hub research — not a marketplace or ranking.",
  });
}

/**
 * FL-SEO-SERVER-RENDER-001: no Suspense / loading.tsx boundary on /florida.
 * The snapshot is cached (unstable_cache, 30 min) and bounded by a 6s
 * timeout that falls back to the static source catalog, so the full research
 * body is in the initial server HTML instead of a "Loading…" placeholder.
 *
 * V2 R1 adds a static research guide. It does not add a browse loader
 * and it does not add a second snapshot fetch.
 */
export default async function FloridaLandingPage() {
  const payload = await getFloridaIntelligenceSnapshot();
  return (
    <>
      <StateGatewayV2Pilot slug="florida" />
      <FloridaStateIntelligence payload={payload} />
    </>
  );
}
