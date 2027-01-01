import { createRequire } from "node:module";
import path from "node:path";
import { queryOne } from "@/lib/db";
import { asLicenseStatus } from "./format";
import { renderedDisciplineSql } from "./profile-enrichment";
import type { ContractorDetail, DisciplineDetail, EntityDetail, LicenseDetail } from "./types";

const require = createRequire(path.join(process.cwd(), "package.json"));
const parsePgDate = require("postgres-date") as (isoDate: string) => Date | number | null;

/**
 * Dates travel as Postgres text, then through the same parser node-pg uses,
 * so one JSON read produces the ISO strings the old per-table Date columns produced.
 */
export function isoFromPgText(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = parsePgDate(value);
  if (parsed instanceof Date && !Number.isNaN(parsed.getTime())) return parsed.toISOString();
  return null;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asConfidence(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

/**
 * One round trip for the public Trust Report identity.
 * License, entity, and discipline rows stay under the same predicates as the
 * four-query loader. Entity source is applied by the caller after home_state
 * resolves the evidence state — the slug lookup and that filter are one statement.
 */
export function trustReportReadSql(): string {
  return `
    WITH found AS (
      SELECT id, slug, display_name, legal_name, dba_name,
             primary_city, primary_county, home_state, is_thin_profile
      FROM contractors
      WHERE slug = $1
      LIMIT 1
    )
    SELECT
      found.id,
      found.slug,
      found.display_name,
      found.legal_name,
      found.dba_name,
      found.primary_city,
      found.primary_county,
      found.home_state,
      found.is_thin_profile,
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', l.id,
            'external_key', l.external_key,
            'occupation_code', l.occupation_code,
            'license_number', l.license_number,
            'status_normalized', l.status_normalized,
            'primary_status', l.primary_status,
            'secondary_status', l.secondary_status,
            'original_licensure_date', l.original_licensure_date::text,
            'effective_date', l.effective_date::text,
            'expiration_date', l.expiration_date::text,
            'address_line_1', l.address_line_1,
            'city', l.city,
            'state', l.state,
            'postal_code', l.postal_code,
            'county_name', l.county_name,
            'board_number', l.board_number,
            'last_verified_at', l.last_verified_at::text,
            'source_system', l.source_system
          )
          ORDER BY
            CASE l.status_normalized WHEN 'active' THEN 0 WHEN 'current' THEN 1 ELSE 2 END,
            l.external_key
        )
        FROM licenses l
        WHERE l.contractor_id = found.id
      ), '[]'::json) AS licenses,
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', e.id,
            'external_key', e.external_key,
            'legal_name', e.legal_name,
            'status', e.status,
            'entity_type', e.entity_type,
            'formation_date', e.formation_date::text,
            'principal_address', e.principal_address,
            'city', e.city,
            'state', e.state,
            'postal_code', e.postal_code,
            'registered_agent_name', e.registered_agent_name,
            'officers', e.officers,
            'match_method', ce.match_method,
            'confidence', ce.confidence,
            'last_verified_at', e.last_verified_at::text,
            'source_system', e.source_system
          )
          ORDER BY ce.confidence DESC NULLS LAST
        )
        FROM contractor_entities ce
        JOIN entities e ON e.id = ce.entity_id
        WHERE ce.contractor_id = found.id
          AND ce.role IN ('sunbiz_entity', 'linked', 'entity')
          AND ce.confidence IS NOT NULL
          AND ce.confidence >= $2
      ), '[]'::json) AS entities,
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', disc.id,
            'complaint_number', disc.complaint_number,
            'license_type', disc.license_type,
            'classification', disc.classification,
            'disposition', disc.disposition,
            'disposition_date', disc.disposition_date_text,
            'discipline_description', disc.discipline_description,
            'violation_code', disc.violation_code,
            'entered_date', disc.entered_date_text,
            'source_dataset', disc.source_dataset,
            'last_verified_at', disc.last_verified_at_text
          )
          ORDER BY disc.disposition_date DESC NULLS LAST, disc.entered_date DESC NULLS LAST
        )
        FROM (
          SELECT
            d.id,
            d.complaint_number,
            d.license_type,
            d.classification,
            d.disposition,
            d.disposition_date,
            d.disposition_date::text AS disposition_date_text,
            d.discipline_description,
            d.violation_code,
            d.entered_date,
            d.entered_date::text AS entered_date_text,
            d.source_dataset,
            d.last_verified_at::text AS last_verified_at_text
          FROM discipline_actions d
          WHERE ${renderedDisciplineSql("found.id")}
          ORDER BY d.disposition_date DESC NULLS LAST, d.entered_date DESC NULLS LAST
          LIMIT 50
        ) disc
      ), '[]'::json) AS discipline
    FROM found
  `;
}

type TrustReportRow = {
  id: string;
  slug: string;
  display_name: string;
  legal_name: string | null;
  dba_name: string | null;
  primary_city: string | null;
  primary_county: string | null;
  home_state: string | null;
  is_thin_profile: boolean;
  licenses: unknown;
  entities: unknown;
  discipline: unknown;
};

function mapLicense(value: unknown): LicenseDetail | null {
  const row = asRecord(value);
  if (!row) return null;
  return {
    id: asString(row.id),
    externalKey: asString(row.external_key),
    occupationCode: asString(row.occupation_code),
    licenseNumber: asNullableString(row.license_number),
    statusNormalized: asLicenseStatus(asNullableString(row.status_normalized)),
    primaryStatus: asNullableString(row.primary_status),
    secondaryStatus: asNullableString(row.secondary_status),
    originalLicensureDate: isoFromPgText(row.original_licensure_date),
    effectiveDate: isoFromPgText(row.effective_date),
    expirationDate: isoFromPgText(row.expiration_date),
    addressLine1: asNullableString(row.address_line_1),
    city: asNullableString(row.city),
    state: asNullableString(row.state),
    postalCode: asNullableString(row.postal_code),
    countyName: asNullableString(row.county_name),
    boardNumber: asNullableString(row.board_number),
    lastVerifiedAt: isoFromPgText(row.last_verified_at),
    sourceSystem: asString(row.source_system),
  };
}

function mapEntity(value: unknown): EntityDetail | null {
  const row = asRecord(value);
  if (!row) return null;
  return {
    id: asString(row.id),
    externalKey: asString(row.external_key),
    legalName: asString(row.legal_name),
    status: asNullableString(row.status),
    entityType: asNullableString(row.entity_type),
    formationDate: isoFromPgText(row.formation_date),
    principalAddress: asNullableString(row.principal_address),
    city: asNullableString(row.city),
    state: asNullableString(row.state),
    postalCode: asNullableString(row.postal_code),
    registeredAgentName: asNullableString(row.registered_agent_name),
    officers: Array.isArray(row.officers) ? (row.officers as EntityDetail["officers"]) : [],
    matchMethod: asNullableString(row.match_method),
    matchConfidence: asConfidence(row.confidence),
    lastVerifiedAt: isoFromPgText(row.last_verified_at),
    sourceSystem: asString(row.source_system),
  };
}

function mapDiscipline(value: unknown): DisciplineDetail | null {
  const row = asRecord(value);
  if (!row) return null;
  return {
    id: asString(row.id),
    complaintNumber: asNullableString(row.complaint_number),
    licenseType: asNullableString(row.license_type),
    classification: asNullableString(row.classification),
    disposition: asNullableString(row.disposition),
    dispositionDate: isoFromPgText(row.disposition_date),
    disciplineDescription: asNullableString(row.discipline_description),
    violationCode: asNullableString(row.violation_code),
    enteredDate: isoFromPgText(row.entered_date),
    sourceDataset: asString(row.source_dataset),
    lastVerifiedAt: isoFromPgText(row.last_verified_at),
  };
}

export function mapTrustReportRow(row: TrustReportRow): ContractorDetail {
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.display_name,
    legalName: row.legal_name,
    dbaName: row.dba_name,
    primaryCity: row.primary_city,
    primaryCounty: row.primary_county,
    homeState: row.home_state,
    isThinProfile: row.is_thin_profile === true,
    licenses: asRows(row.licenses).map(mapLicense).filter((row): row is LicenseDetail => row !== null),
    entities: asRows(row.entities).map(mapEntity).filter((row): row is EntityDetail => row !== null),
    discipline: asRows(row.discipline).map(mapDiscipline).filter((row): row is DisciplineDetail => row !== null),
  };
}

/** Drop links from a different evidence registry. Order from the SQL is preserved. */
export function entitiesForEvidenceSource(entities: EntityDetail[], entitySource: string): EntityDetail[] {
  return entities.filter((entity) => entity.sourceSystem === entitySource);
}

export async function loadTrustReportBySlug(
  slug: string,
  minEntityConfidence: number
): Promise<ContractorDetail | null> {
  const row = await queryOne<TrustReportRow>(trustReportReadSql(), [slug, minEntityConfidence]);
  if (!row) return null;
  return mapTrustReportRow(row);
}
