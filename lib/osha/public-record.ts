/**
 * Public OSHA view for one existing license. License-level totals only.
 * Inspection rows stay blocked until an official per-activity extract is loaded.
 */
import {
  OSHA_PUBLISHABLE_STATES,
  isOshaPublishableState,
  oshaPublishedStates,
  type OshaKnownState,
  type OshaPublishableState,
} from "./flag";

export const OSHA_LEGAL_DISCLAIMER =
  "Citations are allegations by OSHA and may be contested, reduced, or withdrawn. A citation is not a final finding of violation.";

export const OSHA_MATCH_METHOD =
  "Matched to this business by name and location from public OSHA records.";

export const OSHA_REPORT_ERROR_LABEL = "Report an error";

export const OSHA_PENALTY_LABEL = "Cited penalty (current)";

export const OSHA_INSPECTION_LIST_STATUS = "blocked" as const;
/** Aggregate and detail both refuse these Nevada keys. Florida held keys stay aggregate-visible. */
export const OSHA_AGGREGATE_HELD_LICENSE_KEYS = new Set(["NV:0074919", "NV:0074746"]);
export const OSHA_DETAIL_HELD_LICENSE_KEYS = new Set([
  "FL:CCC1329816",
  "FL:CGC1519699",
  "NV:0074919",
  "NV:0074746",
]);

export const OSHA_LICENSE_SOURCE_STATE = {
  fl_dbpr: "FL",
  nj_dca: "NJ",
  la_lslbc: "LA",
  az_roc: "AZ",
  va_dpor: "VA",
  nv_nscb: "NV",
  tn_blc: "TN",
} as const;

/** Exact source prefix stored on licenses.external_key. OSHA license_key stays bare. */
export const OSHA_LICENSE_KEY_PREFIX_BY_SOURCE = {
  az_roc: "AZ-ROC:",
  la_lslbc: "LA-LSLBC:",
  nv_nscb: "NV-NSCB:",
  tn_blc: "TN-BLC:",
  va_dpor: "VA-DPOR:",
} as const;

const OSHA_EXACT_LICENSE_SOURCES = new Set(["fl_dbpr", "nj_dca"]);

export const OSHA_NV_HELD_BARE_KEYS = ["0074919", "0074746"] as const;

export type OshaLicenseIdentity = {
  sourceSystem: string | null | undefined;
  externalKey: string | null | undefined;
};

/** ca_cslb and every unmapped source stay unpublished. home_state is not an input. */
export function oshaStateForLicenseSource(
  sourceSystem: string | null | undefined,
): OshaPublishableState | null {
  const source = (sourceSystem || "").trim().toLowerCase();
  if (source === "ca_cslb") return null;
  const state = OSHA_LICENSE_SOURCE_STATE[source as keyof typeof OSHA_LICENSE_SOURCE_STATE];
  return state && isOshaPublishableState(state) ? state : null;
}

function oshaPrefixForState(state: string): string | null {
  for (const [source, prefix] of Object.entries(OSHA_LICENSE_KEY_PREFIX_BY_SOURCE)) {
    const mapped = OSHA_LICENSE_SOURCE_STATE[source as keyof typeof OSHA_LICENSE_SOURCE_STATE];
    if (mapped === state) return prefix;
  }
  return null;
}

/**
 * Bare OSHA license_key. Strips AZ-ROC:, LA-LSLBC:, NV-NSCB:, TN-BLC:, and
 * VA-DPOR: when that source or state owns the prefix. Florida and New Jersey
 * stay exact. California and unmapped sources are rejected.
 */
export function normalizeOshaLicenseKey(
  licenseKey: string | null | undefined,
  identity: { sourceSystem?: string | null; state?: string | null } = {},
): string | null {
  const raw = (licenseKey ?? "").trim();
  if (!raw) return null;
  const source = (identity.sourceSystem ?? "").trim().toLowerCase();
  const state = (identity.state ?? "").trim().toUpperCase();
  if (source === "ca_cslb" || state === "CA") return null;
  if (source && oshaStateForLicenseSource(source) === null && !OSHA_EXACT_LICENSE_SOURCES.has(source)) return null;
  const sourceState = source ? OSHA_LICENSE_SOURCE_STATE[source as keyof typeof OSHA_LICENSE_SOURCE_STATE] : undefined;
  if (source && !sourceState) return null;
  if (state && sourceState && state !== sourceState) return null;
  if (state && !sourceState && state !== "FL" && state !== "NJ" && !oshaPrefixForState(state)) return null;
  if (!source && !state) return null;
  const prefix = (source ? OSHA_LICENSE_KEY_PREFIX_BY_SOURCE[source as keyof typeof OSHA_LICENSE_KEY_PREFIX_BY_SOURCE] : undefined)
    ?? (state ? oshaPrefixForState(state) : null);
  if (!prefix) return raw;
  if (!raw.startsWith(prefix)) return raw;
  const bare = raw.slice(prefix.length).trim();
  return bare || null;
}

export function oshaNormalizedLicenseKeySql(): string {
  const branches = [
    "WHEN 'fl_dbpr' THEN btrim(l_osha.external_key)",
    "WHEN 'nj_dca' THEN btrim(l_osha.external_key)",
  ];
  for (const [source, prefix] of Object.entries(OSHA_LICENSE_KEY_PREFIX_BY_SOURCE)) {
    const start = prefix.length + 1;
    branches.push(
      `WHEN '${source}' THEN CASE WHEN btrim(l_osha.external_key) LIKE '${prefix}%' THEN btrim(substr(btrim(l_osha.external_key), ${start})) ELSE btrim(l_osha.external_key) END`,
    );
  }
  return `CASE btrim(l_osha.source_system)\n        ${branches.join("\n        ")}\n        ELSE NULL\n      END`;
}

export function oshaEnrichmentLicenseKeyMatchSql(): string {
  return `${oshaNormalizedLicenseKeySql()} = btrim(o.license_key)`;
}

export function oshaNvHeldExclusionSql(): string {
  const forms = OSHA_NV_HELD_BARE_KEYS.flatMap((key) => [key, `NV-NSCB:${key}`]);
  return `NOT (btrim(o.state) = 'NV' AND btrim(o.license_key) IN (${forms.map((key) => `'${key}'`).join(", ")}))`;
}

export function oshaLicenseQueriesForPage(
  licenses: readonly OshaLicenseIdentity[],
): Array<{ state: OshaPublishableState; licenseKey: string; sourceSystem: string }> {
  const queries: Array<{ state: OshaPublishableState; licenseKey: string; sourceSystem: string }> = [];
  for (const license of licenses) {
    const sourceSystem = (license.sourceSystem || "").trim().toLowerCase();
    const state = oshaStateForLicenseSource(sourceSystem);
    const licenseKey = normalizeOshaLicenseKey(license.externalKey, { sourceSystem, state });
    if (!state || !licenseKey || !sourceSystem) continue;
    if (isOshaAggregateHeld(state, licenseKey)) continue;
    queries.push({ state, licenseKey, sourceSystem });
  }
  return queries;
}

function heldLicenseKey(state: string, licenseKey: string): string {
  return normalizeOshaLicenseKey(licenseKey, { state }) ?? licenseKey.trim();
}

export function isOshaAggregateHeld(state: string, licenseKey: string): boolean {
  const normalizedState = state.trim().toUpperCase();
  return OSHA_AGGREGATE_HELD_LICENSE_KEYS.has(`${normalizedState}:${heldLicenseKey(normalizedState, licenseKey)}`);
}

export function isOshaDetailHeld(state: string, licenseKey: string): boolean {
  const normalizedState = state.trim().toUpperCase();
  return OSHA_DETAIL_HELD_LICENSE_KEYS.has(`${normalizedState}:${heldLicenseKey(normalizedState, licenseKey)}`);
}

const OSHA_STATE_NAMES = {
  FL: "Florida",
  NJ: "New Jersey",
  CA: "California",
  VA: "Virginia",
  LA: "Louisiana",
  NV: "Nevada",
  AZ: "Arizona",
  TN: "Tennessee",
} as const;

export const PUBLIC_OSHA_MATCH_SQL = `
SELECT id, license_key, state, match_tier, n_inspections,
       to_char(first_open, 'YYYY-MM-DD') AS first_open,
       to_char(last_open, 'YYYY-MM-DD') AS last_open,
       n_citation_items, n_serious, current_penalty_amount,
       n_with_final_order, n_contested
FROM contractor_osha_license_matches
WHERE contractor_id = $1::uuid
  AND state = $2
  AND match_tier IN ('exact', 'strong')
  AND license_key = ANY($3::text[])
  AND state = ANY($4::text[])
ORDER BY license_key
`.trim();

const PUBLIC_TIERS = new Set(["exact", "strong"]);

export type OshaPublicRecord = {
  publicMatchId?: string;
  licenseKey: string;
  state: OshaKnownState;
  matchTier: "exact" | "strong";
  nInspections: number;
  firstOpen: string | null;
  lastOpen: string | null;
  nCitationItems: number;
  nSerious: number;
  currentPenalty: number;
  nWithFinalOrder: number;
  nContested: number;
  summary: string;
  penaltyLabel: typeof OSHA_PENALTY_LABEL;
  inspectionList: typeof OSHA_INSPECTION_LIST_STATUS;
  detailEligible: boolean;
};

export type OshaSourceMatch = {
  id?: string;
  licenseKey: string;
  state: string;
  matchTier: string;
  nInspections: number;
  firstOpen?: string | Date | null;
  lastOpen?: string | Date | null;
  nCitationItems: number;
  nSerious: number;
  currentPenalty: number;
  nWithFinalOrder: number;
  nContested: number;
  initialPenalty?: number;
  activityNumbers?: string | null;
};

export function isOshaPilotState(
  state: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): state is OshaKnownState {
  return (oshaPublishedStates(env) as readonly string[]).includes((state || "").trim().toUpperCase());
}

export function oshaStateLicenseLabel(state: string, licenseKey: string): string {
  const name = OSHA_STATE_NAMES[state as keyof typeof OSHA_STATE_NAMES];
  if (!name) return "";
  return `${name} license ${licenseKey}`;
}

function whole(value: number): number | null {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Civil YYYY-MM-DD. Date values use local calendar getters so a PostgreSQL
 * DATE parsed at local midnight does not shift to the previous or next day.
 */
function isoDate(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const year = value.getFullYear();
    const month = value.getMonth() + 1;
    const day = value.getDate();
    if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${year}-${pad2(month)}-${pad2(day)}`;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(text)) return null;
  return text.slice(0, 10);
}

function readOshaDate(value: unknown): string | Date | null {
  if (typeof value === "string" || value instanceof Date) return value;
  return null;
}

export function formatOshaSummary(
  nInspections: number,
  firstOpen: string | null,
  lastOpen: string | null,
  nCitationItems: number,
  nSerious: number,
): string {
  const noun = nInspections === 1 ? "inspection" : "inspections";
  const cited = nCitationItems === 1 ? "cited item" : "cited items";
  let when = "";
  if (firstOpen && lastOpen) {
    const start = firstOpen.slice(0, 4);
    const end = lastOpen.slice(0, 4);
    if (/^\d{4}$/.test(start) && /^\d{4}$/.test(end)) {
      when = start === end ? ` (${start})` : ` (${start}\u2013${end})`;
    }
  }
  return `${nInspections} OSHA ${noun}${when} · ${nCitationItems} ${cited} · ${nSerious} serious`;
}

export function formatCitedPenalty(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatCurrentCitedPenalty(amount: number | null | undefined): string {
  return amount == null ? "—" : formatCitedPenalty(amount);
}

/** Exact and strong only. Drops placeholder tiers, other states, and unsupported inspection fields. */
export function toPublicOshaRecord(
  input: OshaSourceMatch,
  env: Record<string, string | undefined> = process.env,
): OshaPublicRecord | null {
  const state = input.state.trim().toUpperCase();
  const tier = input.matchTier.trim().toLowerCase();
  const licenseKey = input.licenseKey.trim();
  if (!isOshaPilotState(state, env) || !isOshaPublishableState(state) || !PUBLIC_TIERS.has(tier)) return null;
  if (isOshaAggregateHeld(state, licenseKey)) return null;
  const nInspections = whole(input.nInspections);
  const nCitationItems = whole(input.nCitationItems);
  const nSerious = whole(input.nSerious);
  const currentPenalty = whole(input.currentPenalty);
  const nWithFinalOrder = whole(input.nWithFinalOrder);
  const nContested = whole(input.nContested);
  if (
    nInspections == null ||
    nCitationItems == null ||
    nSerious == null ||
    currentPenalty == null ||
    nWithFinalOrder == null ||
    nContested == null ||
    !licenseKey
  ) {
    return null;
  }
  const firstOpen = isoDate(input.firstOpen);
  const lastOpen = isoDate(input.lastOpen);
  return {
    publicMatchId: input.id,
    licenseKey,
    state,
    matchTier: tier as "exact" | "strong",
    nInspections,
    firstOpen,
    lastOpen,
    nCitationItems,
    nSerious,
    currentPenalty,
    nWithFinalOrder,
    nContested,
    summary: formatOshaSummary(nInspections, firstOpen, lastOpen, nCitationItems, nSerious),
    penaltyLabel: OSHA_PENALTY_LABEL,
    inspectionList: OSHA_INSPECTION_LIST_STATUS,
    detailEligible: !isOshaDetailHeld(state, licenseKey),
  };
}

export type OshaQuery = <T extends Record<string, unknown>>(
  text: string,
  params: unknown[],
) => Promise<T[]>;

type OshaMatchInput = {
  contractorId: string;
  homeState?: string | null;
  licenseKeys?: string[];
  licenses?: readonly OshaLicenseIdentity[];
};

function usableKeys(keys: readonly string[], state: string): string[] {
  const normalized = keys
    .map((key) => normalizeOshaLicenseKey(key, { state }))
    .filter((key): key is string => Boolean(key));
  return [...new Set(normalized)].filter((key) => !isOshaAggregateHeld(state, key));
}

function mapOshaRow(
  row: OshaSourceMatch & Record<string, unknown>,
  env: Record<string, string | undefined>,
): OshaPublicRecord | null {
  return toPublicOshaRecord({
    id: String(row.id ?? ""),
    licenseKey: String(row.license_key ?? row.licenseKey ?? ""),
    state: String(row.state ?? ""),
    matchTier: String(row.match_tier ?? row.matchTier ?? ""),
    nInspections: Number(row.n_inspections ?? row.nInspections),
    firstOpen: readOshaDate(row.first_open ?? row.firstOpen),
    lastOpen: readOshaDate(row.last_open ?? row.lastOpen),
    nCitationItems: Number(row.n_citation_items ?? row.nCitationItems),
    nSerious: Number(row.n_serious ?? row.nSerious),
    currentPenalty: Number(row.current_penalty_amount ?? row.currentPenalty),
    nWithFinalOrder: Number(row.n_with_final_order ?? row.nWithFinalOrder),
    nContested: Number(row.n_contested ?? row.nContested),
  }, env);
}

export async function loadPublicOshaMatches(
  input: OshaMatchInput,
  deps: { enabled: boolean; query: OshaQuery; env?: Record<string, string | undefined> },
): Promise<{ records: OshaPublicRecord[] | null; queryCount: number }> {
  const env = deps.env ?? process.env;
  if (!deps.enabled) return { records: null, queryCount: 0 };
  if (!input.contractorId) return { records: null, queryCount: 0 };
  const groups = input.licenses
    ? groupedLicenseQueries(input.licenses)
    : legacyLicenseGroup(input.homeState, input.licenseKeys ?? []);
  const records: OshaPublicRecord[] = [];
  let queryCount = 0;
  for (const group of groups) {
    if (!isOshaPilotState(group.state, env)) continue;
    const licenseKeys = usableKeys(group.licenseKeys, group.state);
    if (licenseKeys.length === 0) continue;
    queryCount += 1;
    const rows = await deps.query<OshaSourceMatch & Record<string, unknown>>(PUBLIC_OSHA_MATCH_SQL, [
      input.contractorId,
      group.state,
      licenseKeys,
      [...OSHA_PUBLISHABLE_STATES],
    ]);
    for (const row of rows) {
      const record = mapOshaRow(row, env);
      if (record) records.push(record);
    }
  }
  return { records: records.length ? records : null, queryCount };
}

function legacyLicenseGroup(
  homeState: string | null | undefined,
  licenseKeys: readonly string[],
): Array<{ state: string; licenseKeys: string[] }> {
  const state = (homeState || "").trim().toUpperCase();
  if (!state) return [];
  return [{ state, licenseKeys: [...licenseKeys] }];
}

function groupedLicenseQueries(
  licenses: readonly OshaLicenseIdentity[],
): Array<{ state: string; licenseKeys: string[] }> {
  const grouped = new Map<string, string[]>();
  for (const query of oshaLicenseQueriesForPage(licenses)) {
    const keys = grouped.get(query.state) ?? [];
    keys.push(query.licenseKey);
    grouped.set(query.state, keys);
  }
  return [...grouped.entries()].map(([state, licenseKeys]) => ({ state, licenseKeys }));
}
