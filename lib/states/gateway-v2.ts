/**
 * CON-SEO-STATE-INTELLIGENCE-V2-R1
 *
 * Descriptive registry only. It does not set robots, sitemap inclusion,
 * Verify live, or credential publication. Those stay on their existing
 * predicates (page metadata, EVIDENCE_STATES, publication gates).
 *
 * No population counts live here. Declared source populations stay in the
 * snapshot modules that already own them.
 */
import { CO_STATE_INTEL_VERSION } from "@/lib/colorado-intelligence/publication";
import { NJ_STATE_INTEL_VERSION } from "@/lib/new-jersey-intelligence/publication";
import { WA_STATE_INTEL_VERSION } from "@/lib/washington-intelligence/publication";

export const STATE_GATEWAY_V2_VERSION = "contractor-state-gateway-v2-r1" as const;

export const PILOT_SLUGS = [
  "florida",
  "washington",
  "new-jersey",
  "colorado",
  "wisconsin",
] as const;

export type PilotSlug = (typeof PILOT_SLUGS)[number];

export type GatewayArchitecture =
  | "t3_discovery_dynamic"
  | "t2_v1_gate"
  | "t1_lib_evidence"
  | "t0_inline";

export type EvidenceCategory =
  | "existing_page_unchanged"
  | "dynamic_snapshot"
  | "row_snapshot"
  | "class_counts"
  | "discovery_children"
  | "county_research_pages"
  | "identity_lookup"
  | "not_acquired_roster"
  | "jurisdictional_scope";

export type PathwayKind = "county" | "city" | "trade" | "project" | "guide" | "ask" | "anchor";

export type GatewayPathway = {
  href: string;
  label: string;
  kind: PathwayKind;
};

export type StateGatewayV2Record = {
  slug: string;
  name: string;
  postal: string;
  path: `/${string}`;
  architecture: GatewayArchitecture;
  pilot: boolean;
  /** EVIDENCE_STATES key. Live Verify is read with getStateBySlug, not stored. */
  evidenceSlug: string | null;
  /** Existing publication version. Null when this registry does not re-declare it. */
  intelVersion: string | null;
  evidenceCategories: readonly EvidenceCategory[];
  consumerResearch: readonly string[];
  pathways: readonly GatewayPathway[];
  contentArchitecture: string;
  purpose: string;
  searchNote: string;
  classificationsNote: string;
  evidenceNote: string;
  hiringGuidance: string;
  coverageLimitations: readonly string[];
};

export function isPilotSlug(slug: string): slug is PilotSlug {
  return (PILOT_SLUGS as readonly string[]).includes(slug);
}

/** Later pilot candidates are v1-gate states this release does not touch. */
export function isFuturePilotEligible(record: StateGatewayV2Record): boolean {
  return record.architecture === "t2_v1_gate" && !record.pilot;
}

type Seed = {
  slug: string;
  name: string;
  postal: string;
  architecture: GatewayArchitecture;
  evidenceSlug?: string;
};

function unchanged(seed: Seed): StateGatewayV2Record {
  return {
    slug: seed.slug,
    name: seed.name,
    postal: seed.postal,
    path: `/${seed.slug}`,
    architecture: seed.architecture,
    pilot: false,
    evidenceSlug: seed.evidenceSlug ?? null,
    intelVersion: null,
    evidenceCategories:
      seed.slug === "alaska"
        ? ["not_acquired_roster", "existing_page_unchanged"]
        : ["existing_page_unchanged"],
    consumerResearch: ["existing_page"],
    pathways: [],
    contentArchitecture: "Existing route preserved. V2 R1 does not render a guide.",
    purpose: "",
    searchNote: "",
    classificationsNote: "",
    evidenceNote: "",
    hiringGuidance: "",
    coverageLimitations:
      seed.slug === "alaska"
        ? [
            "Limited acquired evidence remains on the existing Alaska page. This release keeps that page indexable and does not add a pilot guide.",
          ]
        : [],
  };
}

const FLORIDA: StateGatewayV2Record = {
  slug: "florida",
  name: "Florida",
  postal: "FL",
  path: "/florida",
  architecture: "t3_discovery_dynamic",
  pilot: true,
  evidenceSlug: "fl",
  intelVersion: "contractor-state-intel-v1",
  evidenceCategories: ["dynamic_snapshot", "discovery_children", "jurisdictional_scope"],
  consumerResearch: ["snapshot_body", "discovery_children", "guides", "verify_when_live"],
  pathways: [
    {
      href: "/guides/how-to-verify-florida-contractor",
      label: "How to verify a Florida contractor",
      kind: "guide",
    },
    {
      href: "/guides/florida-contractor-license-types",
      label: "Florida license types",
      kind: "guide",
    },
    {
      href: "/guides/florida-contractor-red-flags",
      label: "Florida red flags",
      kind: "guide",
    },
    { href: "/florida/broward", label: "Broward County research", kind: "county" },
    { href: "/florida/palm-beach", label: "Palm Beach County research", kind: "county" },
    { href: "/florida/miami-dade", label: "Miami-Dade County research", kind: "county" },
    { href: "/florida/pinellas", label: "Pinellas County research", kind: "county" },
    { href: "/ask?q=Florida%20contractor%20license", label: "Ask about Florida licenses", kind: "ask" },
  ],
  contentArchitecture:
    "force-dynamic discoveryMetadata plus the existing Florida snapshot. The V2 guide adds no loader.",
  purpose:
    "Use this page to research Florida construction credentials, trade categories, and headquarters or base-county distribution from public regulatory records. It is not a marketplace, a ranking, or a hiring recommendation. Florida DBPR is the licensing authority named in the product evidence map.",
  searchNote:
    "Florida Verify is the contractor search. This research page does not add another population scan.",
  classificationsNote:
    "Trade categories are rendered from the snapshot below. This guide does not repeat them as a second set of figures. A credential total is not a count of unique businesses. County figures are headquarters or base mailing county, not counties where the contractor works, and they are not added together to invent a statewide total.",
  evidenceNote:
    "Counts, as-of dates, and coverage labels are the snapshot sections below. This guide does not query the database and does not fill a timeout with zeros.",
  hiringGuidance:
    "Before hiring, confirm the credential on the official DBPR page and in Florida Verify. A row here is not an endorsement. A missing row is not proof that someone is unlicensed for a local trade.",
  coverageLimitations: [
    "Statewide credential figures and county operating totals are different grains.",
    "Empty permit tables stay empty. They are not rendered as zero activity.",
    "No Trust Score and no paid placement.",
  ],
};

const WASHINGTON: StateGatewayV2Record = {
  slug: "washington",
  name: "Washington",
  postal: "WA",
  path: "/washington",
  architecture: "t2_v1_gate",
  pilot: true,
  evidenceSlug: "wa",
  intelVersion: WA_STATE_INTEL_VERSION,
  evidenceCategories: ["row_snapshot", "identity_lookup", "discovery_children", "jurisdictional_scope"],
  consumerResearch: ["snapshot_body", "identity_lookup", "discovery_children", "verify_when_live"],
  pathways: [
    { href: "/washington/king", label: "King County browse", kind: "county" },
    { href: "/washington/seattle", label: "Seattle mailing-city browse", kind: "city" },
    { href: "/washington/electrical", label: "Electrical trade browse", kind: "trade" },
    {
      href: "/washington/projects/kitchen-remodel",
      label: "Kitchen remodel project research",
      kind: "project",
    },
    { href: "/washington/projects/roofing", label: "Roofing project research", kind: "project" },
    {
      href: "/ask?q=Washington%20L%26I%20contractor%20registration",
      label: "Ask about Washington registration",
      kind: "ask",
    },
  ],
  contentArchitecture:
    "Static v1 intelligence page plus the existing identity lookup. The V2 guide adds no loader.",
  purpose:
    "Use this page to research Washington L&I contractor registrations together with bond filings and liability-insurance filings joined by exact contractor number. A bond record is not an endorsement. An insurance record is not a safety finding. This is not a Trust Score.",
  searchNote:
    "The lookup form on this page is the authorized registration search. It uses the existing snapshot lookup. This guide does not add a query.",
  classificationsNote:
    "General and specialty registrations are separate. A general registration is not a specialty credential. Electrical browse is an existing trade route, not a second license this guide invents.",
  evidenceNote:
    "Bond, insurance, principal, enforcement, and public-works sections below are the acquired evidence. A missing bond row is not an unbonded finding. A missing insurance row is not an uninsured finding.",
  hiringGuidance:
    "Confirm live status on L&I Verify before hiring. A complaint is not a violation. No complaint found is not a clean record. There is no Trust Score and no paid placement.",
  coverageLimitations: [
    "King County browse is derived from mailing ZIP. It is not an official L&I county field. Mailing address is not the job site.",
    "Local permit pages are not part of this research.",
    "Unknown is not zero.",
  ],
};

const NEW_JERSEY: StateGatewayV2Record = {
  slug: "new-jersey",
  name: "New Jersey",
  postal: "NJ",
  path: "/new-jersey",
  architecture: "t2_v1_gate",
  pilot: true,
  evidenceSlug: "nj",
  intelVersion: NJ_STATE_INTEL_VERSION,
  evidenceCategories: ["row_snapshot", "county_research_pages", "jurisdictional_scope"],
  consumerResearch: ["snapshot_body", "official_lookup", "county_pages", "verify_when_live"],
  pathways: [
    { href: "/new-jersey/monmouth-county", label: "Monmouth County research", kind: "county" },
    { href: "/new-jersey/middlesex-county", label: "Middlesex County research", kind: "county" },
    { href: "/new-jersey/somerset-county", label: "Somerset County research", kind: "county" },
    { href: "/new-jersey/union-county", label: "Union County research", kind: "county" },
    { href: "/new-jersey#hic", label: "Home Improvement Contractor section", kind: "anchor" },
    { href: "/new-jersey#counties", label: "County table on this page", kind: "anchor" },
    {
      href: "/ask?q=New%20Jersey%20home%20improvement%20contractor%20registration",
      label: "Ask about New Jersey registration",
      kind: "ask",
    },
  ],
  contentArchitecture:
    "Static v1 intelligence page. Four county routes already exist. The V2 guide does not add a county.",
  purpose:
    "New Jersey does not issue one statewide general contractor license. Use this page for Division of Consumer Affairs Home Improvement Contractor registration research, specialty programs that stay separate, and the four county research pages that already exist. The Home Improvement roster is not copied onto this page.",
  searchNote:
    "Home Improvement status is checked on the official real-time lookup linked in the section below, not by copying the roster here.",
  classificationsNote:
    "Home improvement registration, electrical, plumbing, HVAC, public-works contractor registration, lead evaluation, lead abatement, asbestos safety-control monitors, and fire-protection permitted businesses are different programs. A missing roster is not zero registrants.",
  evidenceNote:
    "DCA construction source records on this page are not licensed-contractor counts. Permit and certificate figures are not a Home Improvement roster.",
  hiringGuidance:
    "Check the legal business name, registration status, and expiration on the official lookup before hiring. A registration number is not a quality score. A notice of violation is not a final order.",
  coverageLimitations: [
    "Only Monmouth, Middlesex, Somerset, and Union have separate research URLs. The other counties stay on this page.",
    "A notice of violation is not a final order and not a criminal conviction.",
    "No Trust Score and no paid placement.",
  ],
};

const COLORADO: StateGatewayV2Record = {
  slug: "colorado",
  name: "Colorado",
  postal: "CO",
  path: "/colorado",
  architecture: "t2_v1_gate",
  pilot: true,
  evidenceSlug: "co",
  intelVersion: CO_STATE_INTEL_VERSION,
  evidenceCategories: ["row_snapshot", "identity_lookup", "jurisdictional_scope"],
  consumerResearch: ["snapshot_body", "identity_lookup", "verify_when_live"],
  pathways: [
    {
      href: "/colorado#gc-limit",
      label: "No statewide general-contractor license",
      kind: "anchor",
    },
    {
      href: "/ask?q=Colorado%20electrical%20plumbing%20contractor%20license",
      label: "Ask about Colorado EC and PC licenses",
      kind: "ask",
    },
  ],
  contentArchitecture:
    "Static v1 intelligence page plus the existing identity lookup. No county route is published.",
  purpose:
    "Colorado does not issue a statewide general contractor license. Statewide contractor-business evidence on this page is DORA Electrical Contractor (EC) and Plumbing Contractor (PC). Those are credential rows, not a census of unique companies.",
  searchNote:
    "The lookup form on this page searches the acquired DORA extract by the existing fields. It does not add a statewide general-contractor search, because that statewide license is not what this page holds.",
  classificationsNote:
    "Electrical Contractor is not a master electrician. Plumbing Contractor is not a master plumber. Individual trades and AELS credentials are a different grain, in the section below. General contracting, roofing, and HVAC are primarily local. Absence from the EC or PC rows is not proof that a general contractor is unlicensed.",
  evidenceNote:
    "Discipline on this page is license-linked when the snapshot says so. Missing discipline is not a clean record. Missing bond or insurance is unknown, not zero. DORA master rows include other professions and are not a contractor universe.",
  hiringGuidance:
    "Confirm prefix and number on the official DORA lookup before hiring. Active is not a recommendation. This page does not rank contractors.",
  coverageLimitations: [
    "No Colorado county research route is published. This guide does not add one.",
    "Active is not recommended. A license row is not a unique company.",
    "No Trust Score and no paid placement.",
  ],
};

const WISCONSIN: StateGatewayV2Record = {
  slug: "wisconsin",
  name: "Wisconsin",
  postal: "WI",
  path: "/wisconsin",
  architecture: "t1_lib_evidence",
  pilot: true,
  evidenceSlug: "wi",
  intelVersion: null,
  evidenceCategories: ["class_counts", "not_acquired_roster", "jurisdictional_scope"],
  consumerResearch: ["class_table", "official_lookup_redirect", "ask"],
  pathways: [
    { href: "/wisconsin#credentials", label: "Published credential classes", kind: "anchor" },
    { href: "/wisconsin#lookup", label: "Credential number check", kind: "anchor" },
    { href: "/wisconsin#discipline", label: "Orders and disciplinary actions", kind: "anchor" },
    { href: "/wisconsin#complaints", label: "Complaints", kind: "anchor" },
    { href: "/wisconsin#sources", label: "Source clocks and limits", kind: "anchor" },
    { href: "/ask?q=Wisconsin%20contractor%20license", label: "Ask about Wisconsin DSPS evidence", kind: "ask" },
  ],
  contentArchitecture:
    "Static class-count gateway. Rosters are not acquired. Verify live is read from the evidence map and is not forced on.",
  purpose:
    "The Wisconsin DSPS credentials on this page are dwelling-contractor and trade classes. Wisconsin does not issue one statewide commercial general contractor license. Monthly class totals are not an acquired roster of businesses or people.",
  searchNote:
    "The form below checks the shape of a credential number and points at the official LicensE lookup. It does not search an acquired roster.",
  classificationsNote:
    "Business classes and person classes in the table below stay separated. The dwelling-contractor qualifier is a person credential. The snapshot withholds that class total rather than printing a duplicated firm count. This guide lists class names and grain only.",
  evidenceNote:
    "The class table is a published monthly count, dated by the snapshot. Licensee rows, exact credential numbers, and provider-level orders were not acquired. Not acquired is not a zero population.",
  hiringGuidance:
    "Use the official DSPS LicensE lookup for status and expiration. This page does not attach a disciplinary record to a name. Wisconsin is not live in Verify, so this guide does not offer a Verify search.",
  coverageLimitations: [
    "No Wisconsin county research route is published.",
    "A published class total is not a list of contractor businesses.",
    "No Trust Score and no paid placement.",
  ],
};

const UNCHANGED: Seed[] = [
  { slug: "alabama", name: "Alabama", postal: "AL", architecture: "t2_v1_gate" },
  { slug: "alaska", name: "Alaska", postal: "AK", architecture: "t0_inline" },
  { slug: "arizona", name: "Arizona", postal: "AZ", architecture: "t2_v1_gate", evidenceSlug: "az" },
  { slug: "arkansas", name: "Arkansas", postal: "AR", architecture: "t1_lib_evidence" },
  { slug: "california", name: "California", postal: "CA", architecture: "t2_v1_gate", evidenceSlug: "ca" },
  { slug: "connecticut", name: "Connecticut", postal: "CT", architecture: "t1_lib_evidence" },
  { slug: "delaware", name: "Delaware", postal: "DE", architecture: "t0_inline" },
  { slug: "georgia", name: "Georgia", postal: "GA", architecture: "t2_v1_gate" },
  { slug: "hawaii", name: "Hawaii", postal: "HI", architecture: "t0_inline" },
  { slug: "idaho", name: "Idaho", postal: "ID", architecture: "t1_lib_evidence" },
  { slug: "illinois", name: "Illinois", postal: "IL", architecture: "t2_v1_gate", evidenceSlug: "il" },
  { slug: "indiana", name: "Indiana", postal: "IN", architecture: "t1_lib_evidence" },
  { slug: "iowa", name: "Iowa", postal: "IA", architecture: "t0_inline" },
  { slug: "kansas", name: "Kansas", postal: "KS", architecture: "t1_lib_evidence" },
  { slug: "kentucky", name: "Kentucky", postal: "KY", architecture: "t1_lib_evidence", evidenceSlug: "ky" },
  { slug: "louisiana", name: "Louisiana", postal: "LA", architecture: "t1_lib_evidence", evidenceSlug: "la" },
  { slug: "maine", name: "Maine", postal: "ME", architecture: "t0_inline" },
  { slug: "maryland", name: "Maryland", postal: "MD", architecture: "t1_lib_evidence" },
  { slug: "massachusetts", name: "Massachusetts", postal: "MA", architecture: "t2_v1_gate" },
  { slug: "michigan", name: "Michigan", postal: "MI", architecture: "t1_lib_evidence" },
  { slug: "minnesota", name: "Minnesota", postal: "MN", architecture: "t2_v1_gate" },
  { slug: "mississippi", name: "Mississippi", postal: "MS", architecture: "t1_lib_evidence", evidenceSlug: "ms" },
  { slug: "missouri", name: "Missouri", postal: "MO", architecture: "t0_inline" },
  { slug: "montana", name: "Montana", postal: "MT", architecture: "t0_inline" },
  { slug: "nebraska", name: "Nebraska", postal: "NE", architecture: "t1_lib_evidence" },
  { slug: "nevada", name: "Nevada", postal: "NV", architecture: "t2_v1_gate" },
  { slug: "new-hampshire", name: "New Hampshire", postal: "NH", architecture: "t0_inline" },
  { slug: "new-mexico", name: "New Mexico", postal: "NM", architecture: "t1_lib_evidence" },
  { slug: "new-york", name: "New York", postal: "NY", architecture: "t2_v1_gate", evidenceSlug: "ny" },
  { slug: "north-carolina", name: "North Carolina", postal: "NC", architecture: "t2_v1_gate" },
  { slug: "north-dakota", name: "North Dakota", postal: "ND", architecture: "t0_inline" },
  { slug: "ohio", name: "Ohio", postal: "OH", architecture: "t2_v1_gate" },
  { slug: "oklahoma", name: "Oklahoma", postal: "OK", architecture: "t1_lib_evidence" },
  { slug: "oregon", name: "Oregon", postal: "OR", architecture: "t2_v1_gate", evidenceSlug: "or" },
  { slug: "pennsylvania", name: "Pennsylvania", postal: "PA", architecture: "t2_v1_gate" },
  { slug: "rhode-island", name: "Rhode Island", postal: "RI", architecture: "t0_inline" },
  { slug: "south-carolina", name: "South Carolina", postal: "SC", architecture: "t1_lib_evidence" },
  { slug: "south-dakota", name: "South Dakota", postal: "SD", architecture: "t0_inline" },
  { slug: "tennessee", name: "Tennessee", postal: "TN", architecture: "t2_v1_gate" },
  { slug: "texas", name: "Texas", postal: "TX", architecture: "t2_v1_gate", evidenceSlug: "tx" },
  { slug: "utah", name: "Utah", postal: "UT", architecture: "t1_lib_evidence" },
  { slug: "vermont", name: "Vermont", postal: "VT", architecture: "t0_inline" },
  { slug: "virginia", name: "Virginia", postal: "VA", architecture: "t2_v1_gate", evidenceSlug: "va" },
  { slug: "west-virginia", name: "West Virginia", postal: "WV", architecture: "t1_lib_evidence" },
  { slug: "wyoming", name: "Wyoming", postal: "WY", architecture: "t0_inline" },
];

export const STATE_GATEWAYS: readonly StateGatewayV2Record[] = [
  FLORIDA,
  WASHINGTON,
  NEW_JERSEY,
  COLORADO,
  WISCONSIN,
  ...UNCHANGED.map(unchanged),
];

export function getStateGatewayV2(slug: string): StateGatewayV2Record | null {
  return STATE_GATEWAYS.find((row) => row.slug === slug) ?? null;
}
