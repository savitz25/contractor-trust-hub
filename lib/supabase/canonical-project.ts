/**
 * Canonical Contractor Trust Hub Supabase project.
 * Production service-role clients must target jhjztnisugdsuliriajp.
 * A future Contractor QA project is admitted only outside production, and
 * only when an explicit server flag plus a 20-character project ref are set.
 */
export const CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF = "jhjztnisugdsuliriajp";
export const CANONICAL_CONTRACTOR_SUPABASE_URL = `https://${CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF}.supabase.co`;

/** Server-only service-role admission for a future Contractor QA project. Never a NEXT_PUBLIC flag. */
export const CONTRACTOR_QA_SUPABASE_APPROVAL_ENV = "CONTRACTOR_QA_SUPABASE_APPROVED";
export const CONTRACTOR_QA_SUPABASE_PROJECT_REF_ENV = "CONTRACTOR_QA_SUPABASE_PROJECT_REF";

const PROJECT_REF = /^[a-z0-9]{20}$/;

export function extractSupabaseProjectRef(url: string | undefined | null): string | null {
  if (!url?.trim()) return null;
  try {
    const host = new URL(url.trim()).hostname;
    const m = host.match(/^([a-z0-9]+)\.supabase\.co$/i);
    return m?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

export function isCanonicalContractorSupabaseUrl(url: string | undefined | null): boolean {
  return extractSupabaseProjectRef(url) === CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF;
}

export function readContractorQaProjectRef(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const ref = env[CONTRACTOR_QA_SUPABASE_PROJECT_REF_ENV]?.trim().toLowerCase();
  if (!ref || !PROJECT_REF.test(ref)) return null;
  if (ref === CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF) return null;
  return ref;
}

export function contractorQaSupabaseUrl(ref: string): string {
  return `https://${ref}.supabase.co`;
}
