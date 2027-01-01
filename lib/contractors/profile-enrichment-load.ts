import "server-only";
import { cache } from "react";
import type { QueryResultRow } from "pg";
import { queryOne } from "@/lib/db";
import {
  gateCachedOshaSignal,
  profileEnrichmentCacheReadSql,
  profileEnrichmentCacheReadSqlWithoutOshaStates,
  profileEnrichmentSelectSql,
  signalsFromFlags,
  type ProfileEnrichment,
  type ProfileEnrichmentSignal,
} from "./profile-enrichment";

type CacheRow = QueryResultRow & {
  enriched: boolean;
  signals: string[] | null;
  osha_states?: string[] | null;
  content_changed_at: Date | string | null;
};

type LiveFlagRow = QueryResultRow & Record<ProfileEnrichmentSignal | "content_changed_at", boolean | Date | string | null>;

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: string }).code
    : undefined;
}

function isUndefinedTable(error: unknown): boolean {
  return errorCode(error) === "42P01";
}

function isUndefinedColumn(error: unknown): boolean {
  return errorCode(error) === "42703";
}

function contentChangedAtIso(value: Date | string | null | undefined): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function fromLiveRow(row: LiveFlagRow): ProfileEnrichment {
  const flags = signalsFromFlags({
    business_contact: row.business_contact === true,
    public_contact: row.public_contact === true,
    confirmed_permit: row.confirmed_permit === true,
    osha: row.osha === true,
    discipline: row.discipline === true,
    business_managed: row.business_managed === true,
  });
  const changed = row.content_changed_at;
  return {
    ...flags,
    contentChangedAt: contentChangedAtIso(changed instanceof Date || typeof changed === "string" ? changed : null),
  };
}

/**
 * Robots decision for one profile. Reads the refreshed cache so it matches
 * the sitemap. Before migration 021 is applied, a missing table falls back
 * to the single-contractor predicate. Any other error is rethrown.
 */
function fromCacheRow(row: CacheRow): ProfileEnrichment {
  if (row.enriched !== true) return { enriched: false, signals: [], contentChangedAt: null };
  const signalList = Array.isArray(row.signals) ? row.signals : [];
  const gated = gateCachedOshaSignal(signalList, row.osha_states ?? []);
  const flags = signalsFromFlags({
    business_contact: gated.signals.includes("business_contact"),
    public_contact: gated.signals.includes("public_contact"),
    confirmed_permit: gated.signals.includes("confirmed_permit"),
    osha: gated.oshaAllowed,
    discipline: gated.signals.includes("discipline"),
    business_managed: gated.signals.includes("business_managed"),
  });
  return {
    enriched: flags.enriched,
    signals: flags.signals,
    contentChangedAt: contentChangedAtIso(row.content_changed_at),
  };
}

async function loadProfileEnrichment(contractorId: string): Promise<ProfileEnrichment> {
  try {
    let row: CacheRow | null;
    try {
      row = await queryOne<CacheRow>(profileEnrichmentCacheReadSql(), [contractorId]);
    } catch (error) {
      if (!isUndefinedColumn(error)) throw error;
      const legacy = await queryOne<CacheRow>(profileEnrichmentCacheReadSqlWithoutOshaStates(), [contractorId]);
      row = legacy ? { ...legacy, osha_states: [] } : null;
    }
    if (!row) return { enriched: false, signals: [], contentChangedAt: null };
    return fromCacheRow(row);
  } catch (error) {
    if (!isUndefinedTable(error)) throw error;
    const live = await queryOne<LiveFlagRow>(profileEnrichmentSelectSql(), [contractorId]);
    if (!live) return { enriched: false, signals: [], contentChangedAt: null };
    return fromLiveRow(live);
  }
}

/** One enrichment read per request, shared with generateMetadata. */
export const getProfileEnrichment = cache(loadProfileEnrichment);
