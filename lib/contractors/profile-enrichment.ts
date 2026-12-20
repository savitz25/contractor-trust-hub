/**
 * Shared enriched-profile predicate.
 *
 * The sitemap query and the profile page both use this module. A profile is
 * enriched when at least one public signal below is present. A DBPR license,
 * a Sunbiz link, an empty discipline line, or template copy is not a signal.
 *
 * Signal 6 (an active business-managed profile with business-supplied content)
 * is `businessManagedSignal`. Ask owns that store, so the SQL predicate does
 * not reference a table that is not in this database. Callers that already
 * hold that profile fold the signal in with `withBusinessManagedSignal`.
 *
 * The per-contractor EXISTS predicate is the definition. It is too slow to run
 * across the sitemap population inside the 8 second statement timeout, so
 * sitemap reads and profile robots read `contractor_profile_enrichment`.
 * `profileEnrichmentRefreshSelectSql` rebuilds that table from this predicate.
 */
import { shapeEnrichment, type EnrichmentRow } from "./enrichment-shape";
import { OSHA_PUBLISHABLE_STATES, isOshaProfileEnabled, oshaPublishedStates } from "@/lib/osha/flag";
import { oshaEnrichmentLicenseKeyMatchSql, oshaNvHeldExclusionSql } from "@/lib/osha/public-record";
import { PUBLIC_REGULATORY_SQL } from "@/lib/regulatory/publication";

export const PROFILE_ENRICHMENT_SIGNALS = [
  "business_contact",
  "public_contact",
  "confirmed_permit",
  "osha",
  "discipline",
  "business_managed",
] as const;

export type ProfileEnrichmentSignal = (typeof PROFILE_ENRICHMENT_SIGNALS)[number];

export type ProfileEnrichment = {
  enriched: boolean;
  signals: ProfileEnrichmentSignal[];
  contentChangedAt: string | null;
};

const PLACEHOLDER = /^(n\/?a|none|unknown|null|undefined|-+)$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Same visible-row rule the Business contact and services section renders. */
export function enrichmentObservationIsVisible(row: EnrichmentRow): boolean {
  return shapeEnrichment([row]) != null;
}

/**
 * SQL twin of `enrichmentObservationIsVisible` for alias `e`.
 * `shapeEnrichment` does not consult review_flags or confidence.
 */
export const VISIBLE_ENRICHMENT_OBSERVATION_SQL = `
e.contractor_id = c.id
AND e.is_suppressed = FALSE
AND e.field IN ('website', 'phone', 'email', 'specialty', 'address_location')
AND length(btrim(e.value)) > 0
AND btrim(regexp_replace(e.value, '\\s+', ' ', 'g')) !~* '^(n/?a|none|unknown|null|undefined|-+)$'
AND (
  (e.field = 'website' AND btrim(e.value) ~* '^https?://[^[:space:]]+$')
  OR (
    e.field = 'email'
    AND btrim(regexp_replace(e.value, '\\s+', ' ', 'g')) ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
  )
  OR e.field IN ('phone', 'specialty', 'address_location')
)
`.trim();

export function businessContactExistsSql(): string {
  return `EXISTS (
    SELECT 1 FROM contractor_enrichment_observations e
    WHERE ${VISIBLE_ENRICHMENT_OBSERVATION_SQL}
  )`;
}

export function publicContactExistsSql(): string {
  return `EXISTS (
    SELECT 1
    FROM licenses l_contact
    JOIN public_contact_observations p
      ON p.attributed_license_id = l_contact.id
    WHERE l_contact.contractor_id = c.id
  )`;
}

export function confirmedPermitExistsSql(): string {
  return `(
    EXISTS (
      SELECT 1
      FROM licenses l_permit
      JOIN permit_attributions a
        ON a.matched_license_id = l_permit.id
      WHERE l_permit.contractor_id = c.id
        AND a.identity_state = 'CONFIRMED'
    )
    OR EXISTS (
      SELECT 1
      FROM permit_attributions a
      WHERE a.matched_contractor_id = c.id
        AND a.identity_state = 'CONFIRMED'
    )
  )`;
}

/**
 * Discipline that counts as enrichment. Alias `d`.
 * A license-linked Florida DBPR row counts when its identity is EXACT or
 * DETERMINISTIC, including INTERNAL rows whose `contractor_id` is null.
 * Held, withheld, and DFS rows do not. Profile display does not use this.
 */
export const ENRICHMENT_DISCIPLINE_PREDICATE_SQL = `
COALESCE(d.correction_hold, FALSE) = FALSE
AND COALESCE(d.retraction_hold, FALSE) = FALSE
AND d.publication_state IS DISTINCT FROM 'WITHHELD'
AND d.source_system IS DISTINCT FROM 'fl_dfs'
AND (
  d.source_system IS DISTINCT FROM 'fl_dbpr'
  OR (
    d.identity_state IN ('EXACT', 'DETERMINISTIC')
    AND d.license_id IS NOT NULL
  )
)
`.trim();

/**
 * Discipline the public profile renders. Alias `d`.
 * Florida DBPR and DFS stay on `PUBLIC_REGULATORY_SQL`, which is
 * `PUBLIC_ELIGIBLE` only while `REGULATORY_PUBLICATION_GATE_V1` is on.
 * While the gate is off, INTERNAL DBPR rows are not published.
 */
export const RENDERED_DISCIPLINE_PREDICATE_SQL = `
COALESCE(d.correction_hold, FALSE) = FALSE
AND COALESCE(d.retraction_hold, FALSE) = FALSE
AND d.publication_state IS DISTINCT FROM 'WITHHELD'
AND ${PUBLIC_REGULATORY_SQL}
`.trim();

function disciplineMatchSql(contractorIdExpr: string, predicateSql: string): string {
  return `(
    (
      d.contractor_id = ${contractorIdExpr}
      OR EXISTS (
        SELECT 1 FROM licenses l_disc
        WHERE l_disc.id = d.license_id
          AND l_disc.contractor_id = ${contractorIdExpr}
      )
    )
    AND ${predicateSql}
  )`;
}

/** Public discipline the profile renders. `contractorIdExpr` is `c.id` or `$1`. */
export function renderedDisciplineSql(contractorIdExpr: string): string {
  return disciplineMatchSql(contractorIdExpr, RENDERED_DISCIPLINE_PREDICATE_SQL);
}

/** Discipline that makes a profile enriched. `contractorIdExpr` is `c.id`. */
export function enrichmentDisciplineSql(contractorIdExpr: string): string {
  return disciplineMatchSql(contractorIdExpr, ENRICHMENT_DISCIPLINE_PREDICATE_SQL);
}

export function disciplineExistsSql(): string {
  return `EXISTS (
    SELECT 1 FROM discipline_actions d
    WHERE ${enrichmentDisciplineSql("c.id")}
  )`;
}

const PUBLISHABLE_STATE_SET = new Set<string>(OSHA_PUBLISHABLE_STATES);

function sqlStateList(states: readonly string[]): string {
  const safe = states.filter((state) => /^[A-Z]{2}$/.test(state) && PUBLISHABLE_STATE_SET.has(state));
  if (safe.length === 0) return "FALSE";
  return `btrim(o.state) IN (${safe.map((state) => `'${state}'`).join(", ")})`;
}

const OSHA_LICENSE_SOURCE_MATCH_SQL = `(
        (l_osha.source_system = 'fl_dbpr' AND btrim(o.state) = 'FL')
        OR (l_osha.source_system = 'nj_dca' AND btrim(o.state) = 'NJ')
        OR (l_osha.source_system = 'ca_cslb' AND btrim(o.state) = 'CA')
        OR (l_osha.source_system = 'la_lslbc' AND btrim(o.state) = 'LA')
        OR (l_osha.source_system = 'az_roc' AND btrim(o.state) = 'AZ')
        OR (l_osha.source_system = 'va_dpor' AND btrim(o.state) = 'VA')
        OR (l_osha.source_system = 'nv_nscb' AND btrim(o.state) = 'NV')
        OR (l_osha.source_system = 'tn_blc' AND btrim(o.state) = 'TN')
      )`;

function oshaLicenseMatchSql(contractorIdExpr: string): string {
  return `EXISTS (
        SELECT 1 FROM licenses l_osha
        WHERE l_osha.contractor_id = ${contractorIdExpr}
          AND ${oshaEnrichmentLicenseKeyMatchSql()}
          AND ${OSHA_LICENSE_SOURCE_MATCH_SQL}
      )
      AND ${oshaNvHeldExclusionSql()}`;
}

/** Present only when the OSHA profile section is enabled. */
export function oshaExistsSql(states: readonly string[] = oshaPublishedStates()): string {
  return `EXISTS (
    SELECT 1 FROM contractor_osha_license_matches o
    WHERE o.contractor_id = c.id
      AND o.match_tier IN ('exact', 'strong')
      AND ${sqlStateList(states)}
      AND ${oshaLicenseMatchSql("c.id")}
  )`;
}

export type EnrichmentSqlOptions = {
  oshaEnabled?: boolean;
  oshaStates?: readonly string[];
};

/** Set-based predicate. Alias the contractor row as `c`. No bind parameters. */
export function enrichedProfileSql(options: EnrichmentSqlOptions = {}): string {
  const oshaEnabled = options.oshaEnabled ?? isOshaProfileEnabled();
  const parts = [
    businessContactExistsSql(),
    publicContactExistsSql(),
    confirmedPermitExistsSql(),
    disciplineExistsSql(),
  ];
  if (oshaEnabled) parts.push(oshaExistsSql(options.oshaStates));
  return `(${parts.join("\n    OR ")})`;
}

/** Default-env predicate. Request paths call `enrichedProfileSql()` so the OSHA flag matches the page. */
export const ENRICHED_PROFILE_SQL = enrichedProfileSql();

function contentTimestampBranches(options: EnrichmentSqlOptions = {}): string[] {
  const branches = [
    `SELECT e.loaded_at AS evidence_at
     FROM contractor_enrichment_observations e
     WHERE ${VISIBLE_ENRICHMENT_OBSERVATION_SQL}`,
    `SELECT a.updated_at
     FROM permit_attributions a
     WHERE a.identity_state = 'CONFIRMED'
       AND (
         a.matched_contractor_id = c.id
         OR a.matched_license_id IN (
           SELECT l_permit_ts.id FROM licenses l_permit_ts WHERE l_permit_ts.contractor_id = c.id
         )
       )`,
    `SELECT d.updated_at
     FROM discipline_actions d
     WHERE ${enrichmentDisciplineSql("c.id")}`,
    `SELECT l_license_ts.last_verified_at
     FROM licenses l_license_ts
     WHERE l_license_ts.contractor_id = c.id`,
  ];
  if (options.oshaEnabled ?? isOshaProfileEnabled()) {
    branches.push(
      `SELECT o.updated_at
       FROM contractor_osha_license_matches o
       WHERE o.contractor_id = c.id
         AND o.match_tier IN ('exact', 'strong')
         AND ${sqlStateList(options.oshaStates ?? oshaPublishedStates())}
         AND ${oshaLicenseMatchSql("c.id")}`,
    );
  }
  return branches;
}

/**
 * Max timestamp of contributing evidence. License material change is
 * `licenses.last_verified_at`. This expression does not read `contractors.updated_at`.
 */
export function contentChangedAtSql(options: EnrichmentSqlOptions = {}): string {
  return `(
    SELECT MAX(evidence_at) FROM (
      ${contentTimestampBranches(options).join("\n      UNION ALL\n      ")}
    ) enriched_evidence
  )`;
}

export function profileEnrichmentSelectSql(options: EnrichmentSqlOptions = {}): string {
  const oshaEnabled = options.oshaEnabled ?? isOshaProfileEnabled();
  const osha = oshaEnabled ? oshaExistsSql(options.oshaStates) : "FALSE";
  return `
    SELECT
      ${businessContactExistsSql()} AS business_contact,
      ${publicContactExistsSql()} AS public_contact,
      ${confirmedPermitExistsSql()} AS confirmed_permit,
      ${osha} AS osha,
      ${disciplineExistsSql()} AS discipline,
      FALSE AS business_managed,
      ${contentChangedAtSql(options)} AS content_changed_at
    FROM contractors c
    WHERE c.id = $1::uuid
  `;
}

/** One row from the refreshed cache. A missing row is a thin profile. */
export function profileEnrichmentCacheReadSql(): string {
  return `
    SELECT enriched, signals, osha_states, content_changed_at
    FROM contractor_profile_enrichment
    WHERE contractor_id = $1::uuid
  `;
}

export function profileEnrichmentCacheReadSqlWithoutOshaStates(): string {
  return `
    SELECT enriched, signals, content_changed_at
    FROM contractor_profile_enrichment
    WHERE contractor_id = $1::uuid
  `;
}

const NON_OSHA_ENRICHMENT_SIGNALS = [
  "business_contact",
  "public_contact",
  "confirmed_permit",
  "discipline",
  "business_managed",
] as const;

function sqlTextArray(values: readonly string[]): string {
  return `ARRAY[${values.map((value) => `'${value}'`).join(", ")}]::text[]`;
}

/**
 * A cached osha signal counts only when its stored states intersect both the
 * code allow-list and the current published states. Other signals still count.
 */
export function cachedOshaPublicationPredicate(alias: string, env: Record<string, string | undefined> = process.env): string {
  const published = oshaPublishedStates(env).filter((state) => PUBLISHABLE_STATE_SET.has(state));
  const states = alias === "c" ? "c.osha_states" : `${alias}.osha_states`;
  const signals = alias === "c" ? "c.signals" : `${alias}.signals`;
  return `(
      NOT ('osha' = ANY(COALESCE(${signals}, ARRAY[]::text[])))
      OR (
        COALESCE(${states}, ARRAY[]::text[]) && ${sqlTextArray(OSHA_PUBLISHABLE_STATES)}
        AND COALESCE(${states}, ARRAY[]::text[]) && ${sqlTextArray(published)}
      )
      OR COALESCE(${signals}, ARRAY[]::text[]) && ${sqlTextArray(NON_OSHA_ENRICHMENT_SIGNALS)}
    )`;
}

export function oshaCacheStatesAllowSignal(
  storedStates: readonly string[] | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const published = new Set<string>(oshaPublishedStates(env));
  return (storedStates ?? []).some((state) => {
    const token = state.trim().toUpperCase();
    return PUBLISHABLE_STATE_SET.has(token) && published.has(token);
  });
}

export function gateCachedOshaSignal<T extends string>(
  signals: readonly T[],
  storedStates: readonly string[] | null | undefined,
  env: Record<string, string | undefined> = process.env,
): { signals: T[]; oshaAllowed: boolean } {
  const oshaAllowed = signals.includes("osha" as T) && oshaCacheStatesAllowSignal(storedStates, env);
  return {
    oshaAllowed,
    signals: signals.filter((signal) => signal !== "osha" || oshaAllowed),
  };
}

/**
 * Sitemap page read. Eligibility columns are copied at refresh time so this
 * statement does not scan `contractors` or recompute the evidence predicate.
 */
export function enrichedSitemapPageSql(): string {
  return `
    SELECT c.contractor_id AS id, c.slug, c.content_changed_at
    FROM contractor_profile_enrichment c
    WHERE c.enriched
      AND c.is_thin_profile = FALSE
      AND c.slug IS NOT NULL
      AND c.slug <> ''
      AND ${cachedOshaPublicationPredicate("c")}
      AND (
        c.home_state = $1
        OR COALESCE(c.license_sources, ARRAY[]::text[]) && $2::text[]
      )
    ORDER BY c.slug, c.contractor_id
    LIMIT $3 OFFSET $4
  `;
}

/** Same filter as `enrichedSitemapPageSql`, for the population count. */
export function enrichedSitemapCountSql(): string {
  return `
    SELECT COUNT(*)::text AS n
    FROM contractor_profile_enrichment c
    WHERE c.enriched
      AND c.is_thin_profile = FALSE
      AND c.slug IS NOT NULL
      AND c.slug <> ''
      AND ${cachedOshaPublicationPredicate("c")}
      AND (
        c.home_state = $1
        OR COALESCE(c.license_sources, ARRAY[]::text[]) && $2::text[]
      )
  `;
}

/** Probe fragment. No UNION and no `updated_at`. */
export function enrichedSitemapProbeSql(): string {
  return `EXISTS (
    SELECT 1 FROM contractor_profile_enrichment e
    WHERE e.contractor_id = c.id AND e.enriched
      AND ${cachedOshaPublicationPredicate("e")}
  )`;
}

function visibleEnrichmentScanSql(): string {
  return VISIBLE_ENRICHMENT_OBSERVATION_SQL.replace(/e\.contractor_id\s*=\s*c\.id\s*AND\s*/i, "");
}

function enrichmentSignalRowsSql(options: EnrichmentSqlOptions = {}): string {
  const oshaEnabled = options.oshaEnabled ?? isOshaProfileEnabled();
  const rows = [
    `SELECT e.contractor_id, 'business_contact' AS signal, e.loaded_at AS evidence_at
     FROM contractor_enrichment_observations e
     WHERE ${visibleEnrichmentScanSql()}`,
    `SELECT l.contractor_id, 'public_contact', NULL::timestamptz
     FROM public_contact_observations p
     JOIN licenses l ON l.id = p.attributed_license_id`,
    `SELECT l.contractor_id, 'confirmed_permit', a.updated_at
     FROM permit_attributions a
     JOIN licenses l ON l.id = a.matched_license_id
     WHERE a.identity_state = 'CONFIRMED'`,
    `SELECT a.matched_contractor_id, 'confirmed_permit', a.updated_at
     FROM permit_attributions a
     WHERE a.identity_state = 'CONFIRMED'
       AND a.matched_contractor_id IS NOT NULL`,
    `SELECT d.contractor_id, 'discipline', d.updated_at
     FROM discipline_actions d
     WHERE d.contractor_id IS NOT NULL
       AND ${ENRICHMENT_DISCIPLINE_PREDICATE_SQL}`,
    `SELECT l.contractor_id, 'discipline', d.updated_at
     FROM discipline_actions d
     JOIN licenses l ON l.id = d.license_id
     WHERE ${ENRICHMENT_DISCIPLINE_PREDICATE_SQL}`,
  ];
  if (oshaEnabled) {
    rows.push(
      `SELECT o.contractor_id, 'osha', o.updated_at
       FROM contractor_osha_license_matches o
       WHERE o.match_tier IN ('exact', 'strong')
         AND ${sqlStateList(options.oshaStates ?? oshaPublishedStates())}
         AND ${oshaLicenseMatchSql("o.contractor_id")}`,
    );
  }
  return rows.join("\n    UNION ALL\n    ");
}

/**
 * Rows to insert into `contractor_profile_enrichment`. One pass over the
 * evidence tables. License `last_verified_at` affects only the timestamp.
 * This statement does not read `contractors.updated_at`.
 */
export function profileEnrichmentRefreshSelectSql(options: EnrichmentSqlOptions = {}): string {
  const oshaEnabled = options.oshaEnabled ?? isOshaProfileEnabled();
  const oshaStateRows = oshaEnabled
    ? `,
    osha_state_rows AS MATERIALIZED (
      SELECT o.contractor_id, array_agg(DISTINCT btrim(o.state)) AS osha_states
      FROM contractor_osha_license_matches o
      WHERE o.match_tier IN ('exact', 'strong')
        AND ${sqlStateList(options.oshaStates ?? oshaPublishedStates())}
        AND ${oshaLicenseMatchSql("o.contractor_id")}
      GROUP BY o.contractor_id
    )`
    : "";
  return `
    WITH signal_rows AS MATERIALIZED (
      ${enrichmentSignalRowsSql(options)}
    ),
    enriched AS MATERIALIZED (
      SELECT contractor_id,
             ARRAY_REMOVE(ARRAY[
               CASE WHEN bool_or(signal = 'business_contact') THEN 'business_contact' END,
               CASE WHEN bool_or(signal = 'public_contact') THEN 'public_contact' END,
               CASE WHEN bool_or(signal = 'confirmed_permit') THEN 'confirmed_permit' END,
               CASE WHEN bool_or(signal = 'osha') THEN 'osha' END,
               CASE WHEN bool_or(signal = 'discipline') THEN 'discipline' END
             ], NULL) AS signals,
             MAX(evidence_at) AS signal_at
      FROM signal_rows
      WHERE contractor_id IS NOT NULL
      GROUP BY contractor_id
    ),
    license_ts AS MATERIALIZED (
      SELECT l.contractor_id, MAX(l.last_verified_at) AS license_at
      FROM licenses l
      JOIN enriched e ON e.contractor_id = l.contractor_id
      GROUP BY l.contractor_id
    ),
    license_sources AS MATERIALIZED (
      SELECT l.contractor_id, array_agg(DISTINCT l.source_system) AS license_sources
      FROM licenses l
      JOIN enriched e ON e.contractor_id = l.contractor_id
      GROUP BY l.contractor_id
    )${oshaStateRows}
    SELECT e.contractor_id,
           TRUE AS enriched,
           e.signals,
           (
             SELECT MAX(v) FROM (VALUES (e.signal_at), (license_ts.license_at)) AS t(v)
           ) AS content_changed_at,
           c.slug,
           NULLIF(btrim(c.home_state::text), '') AS home_state,
           c.is_thin_profile,
           COALESCE(license_sources.license_sources, ARRAY[]::text[]) AS license_sources,
           ${oshaEnabled ? `COALESCE(osha_state_rows.osha_states, ARRAY[]::text[])` : `ARRAY[]::text[]`} AS osha_states
    FROM enriched e
    JOIN contractors c ON c.id = e.contractor_id
    LEFT JOIN license_ts ON license_ts.contractor_id = e.contractor_id
    LEFT JOIN license_sources ON license_sources.contractor_id = e.contractor_id
    ${oshaEnabled ? `LEFT JOIN osha_state_rows ON osha_state_rows.contractor_id = e.contractor_id` : ""}
    WHERE c.slug IS NOT NULL
      AND c.slug <> ''
  `;
}

export function signalsFromFlags(
  flags: Partial<Record<ProfileEnrichmentSignal, boolean>>,
): Pick<ProfileEnrichment, "enriched" | "signals"> {
  const signals = PROFILE_ENRICHMENT_SIGNALS.filter((signal) => flags[signal] === true);
  return { enriched: signals.length > 0, signals };
}

export function oshaMatchRenders(input: {
  enabled: boolean;
  matchTier: string;
  state: string;
  licenseKeyMatches: boolean;
  publishedStates?: readonly string[];
}): boolean {
  if (!input.enabled || !input.licenseKeyMatches) return false;
  if (input.matchTier !== "exact" && input.matchTier !== "strong") return false;
  const states = input.publishedStates ?? ["FL", "NJ"];
  const state = input.state.trim().toUpperCase();
  return PUBLISHABLE_STATE_SET.has(state) && states.includes(state);
}

export function businessManagedSignal(profile: {
  active: boolean;
  hasBusinessSuppliedContent: boolean;
} | null | undefined): boolean {
  return Boolean(profile?.active && profile.hasBusinessSuppliedContent);
}

export function withBusinessManagedSignal(
  enrichment: ProfileEnrichment,
  profile: { active: boolean; hasBusinessSuppliedContent: boolean } | null | undefined,
): ProfileEnrichment {
  if (!businessManagedSignal(profile) || enrichment.signals.includes("business_managed")) {
    return enrichment;
  }
  const signals = [...enrichment.signals, "business_managed" as const];
  return { ...enrichment, enriched: true, signals };
}

export type ProfileEnrichmentFixture = {
  observations?: ReadonlyArray<EnrichmentRow>;
  attributedPublicContact?: boolean;
  confirmedPermit?: boolean;
  oshaRendered?: boolean;
  disciplinePublic?: boolean;
  businessManaged?: { active: boolean; hasBusinessSuppliedContent: boolean } | null;
};

/** Fixture twin of the SQL predicate. Sunbiz and a bare license add no signal. */
export function resolveProfileEnrichment(fixture: ProfileEnrichmentFixture): ProfileEnrichment {
  const flags = signalsFromFlags({
    business_contact: (fixture.observations ?? []).some(enrichmentObservationIsVisible),
    public_contact: fixture.attributedPublicContact === true,
    confirmed_permit: fixture.confirmedPermit === true,
    osha: fixture.oshaRendered === true,
    discipline: fixture.disciplinePublic === true,
    business_managed: businessManagedSignal(fixture.businessManaged),
  });
  return { ...flags, contentChangedAt: null };
}

type DisciplinePredicateRow = {
  sourceSystem: string;
  publicationState?: string | null;
  identityState?: string | null;
  contractorId?: string | null;
  licenseId?: string | null;
  linkedToContractor: boolean;
  correctionHold?: boolean;
  retractionHold?: boolean;
};

function disciplineRowPassesCommonGates(row: DisciplinePredicateRow): boolean {
  return Boolean(row.linkedToContractor)
    && !row.correctionHold
    && !row.retractionHold
    && row.publicationState !== "WITHHELD"
    && row.sourceSystem !== "fl_dfs";
}

/** Twin of `ENRICHMENT_DISCIPLINE_PREDICATE_SQL`. The publication gate is not applied. */
export function disciplineRowEnriches(row: DisciplinePredicateRow): boolean {
  if (!disciplineRowPassesCommonGates(row)) return false;
  if (row.sourceSystem === "fl_dbpr") {
    return (
      (row.identityState === "EXACT" || row.identityState === "DETERMINISTIC")
      && Boolean(row.licenseId)
    );
  }
  return true;
}

/** Twin of `RENDERED_DISCIPLINE_PREDICATE_SQL`. INTERNAL DBPR stays hidden while the gate is off. */
export function disciplineRowIsPublic(row: DisciplinePredicateRow, gateActive: boolean): boolean {
  if (!disciplineRowPassesCommonGates(row)) return false;
  if (row.sourceSystem === "fl_dbpr") {
    if (!gateActive) return false;
    return (
      row.publicationState === "PUBLIC_ELIGIBLE"
      && (row.identityState === "EXACT" || row.identityState === "DETERMINISTIC")
      && Boolean(row.contractorId)
      && Boolean(row.licenseId)
    );
  }
  return true;
}

export function profileIndexRobots(enriched: boolean): { index: boolean; follow: true } {
  return { index: enriched, follow: true };
}

export function enrichmentValueLooksVisible(field: string, value: string): boolean {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned || PLACEHOLDER.test(cleaned)) return false;
  if (field === "website") {
    try {
      const url = new URL(cleaned);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }
  if (field === "email") return EMAIL.test(cleaned);
  return field === "phone" || field === "specialty" || field === "address_location";
}
