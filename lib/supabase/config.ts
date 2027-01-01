/**
 * Shared Supabase environment configuration.
 * Never import service-role keys in client components.
 * Missing NEXT_PUBLIC_SUPABASE_URL keeps the hub in guest mode.
 * Public URL/anon helpers stay as they were: they read the configured env.
 * Service-role targeting is a separate server-only guard.
 */
import {
  CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF,
  CANONICAL_CONTRACTOR_SUPABASE_URL,
  extractSupabaseProjectRef,
  CONTRACTOR_QA_SUPABASE_APPROVAL_ENV,
  contractorQaSupabaseUrl,
  readContractorQaProjectRef,
} from "./canonical-project";
import { readSupabaseKeyClaims } from "./key-claims";

export const SUPABASE_PUBLIC_ENV_NAMES = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
] as const;

export const SUPABASE_SERVER_ENV_NAMES = ["SUPABASE_SERVICE_ROLE_KEY"] as const;

export const SUPABASE_ACCOUNT_ENV_NAMES = [
  ...SUPABASE_PUBLIC_ENV_NAMES,
  ...SUPABASE_SERVER_ENV_NAMES,
] as const;

function readEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Direct reads so Next.js can inline the public values into the browser bundle. */
const INLINED_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const INLINED_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export function getSupabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env === process.env) {
    return readEnv(INLINED_PUBLIC_SUPABASE_URL) || readEnv(env.SUPABASE_URL);
  }
  return readEnv(env.NEXT_PUBLIC_SUPABASE_URL) || readEnv(env.SUPABASE_URL);
}

export function getSupabaseAnonKey(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env === process.env) return readEnv(INLINED_PUBLIC_SUPABASE_ANON_KEY);
  return readEnv(env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export function getSupabaseServiceRoleKey(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  return readEnv(env.SUPABASE_SERVICE_ROLE_KEY);
}

/** True when public (anon) credentials are present — safe for browser + RSC reads. */
export function isSupabaseConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(getSupabaseUrl(env) && getSupabaseAnonKey(env));
}

/**
 * Future Contractor QA project. False until a 20-character ref is set, the
 * server flag is 1, the URL matches that project, and the deployment is not
 * production. No QA project is assigned yet.
 */
export function isContractorQaSupabaseAdmitted(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const vercel = env.VERCEL_ENV || env.NEXT_PUBLIC_VERCEL_ENV;
  if (vercel?.trim() === "production") return false;
  if (env[CONTRACTOR_QA_SUPABASE_APPROVAL_ENV] !== "1") return false;
  const ref = readContractorQaProjectRef(env);
  if (!ref) return false;
  const url = getSupabaseUrl(env);
  return extractSupabaseProjectRef(url) === ref;
}

/**
 * Service-role clients never follow a mismatched project.
 * Production targets jhjztnisugdsuliriajp only.
 * Admitted Contractor QA (non-production only) may use that project's
 * service-role key against that URL. Cross-project keys stay refused.
 * Outside those gates, existing non-production URL+key targeting is unchanged.
 */
export function getServiceRoleSupabaseTarget(
  env: Record<string, string | undefined> = process.env,
): { url: string; key: string } | null {
  const key = getSupabaseServiceRoleKey(env);
  if (!key) return null;
  const claims = readSupabaseKeyClaims(key);
  if (claims?.role && claims.role !== "service_role") return null;

  const vercel = env.VERCEL_ENV || env.NEXT_PUBLIC_VERCEL_ENV;
  if (vercel?.trim() === "production") {
    if (claims?.ref && claims.ref !== CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF) return null;
    if (claims?.ref === CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF) {
      return { url: CANONICAL_CONTRACTOR_SUPABASE_URL, key };
    }
    const publicUrl = getSupabaseUrl(env);
    if (extractSupabaseProjectRef(publicUrl) !== CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF) {
      return null;
    }
    return publicUrl ? { url: publicUrl, key } : null;
  }

  if (isContractorQaSupabaseAdmitted(env)) {
    const qaRef = readContractorQaProjectRef(env);
    if (!qaRef) return null;
    const qaUrl = contractorQaSupabaseUrl(qaRef);
    if (claims?.ref && claims.ref !== qaRef) return null;
    if (claims?.role === "service_role" && claims.ref === qaRef) {
      return { url: qaUrl, key };
    }
    if (!claims?.ref) return { url: qaUrl, key };
    return null;
  }

  const url = getSupabaseUrl(env);
  if (!url) return null;
  return { url, key };
}

/** True when a service-role client can be built without crossing projects. */
export function isSupabaseAdminConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return getServiceRoleSupabaseTarget(env) !== null;
}

/** Names that must be present before signed-in account features leave guest mode. */
export function missingSupabaseEnvNames(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return SUPABASE_ACCOUNT_ENV_NAMES.filter((name) => !readEnv(env[name]));
}

/** Browser-visible names only. The service-role key is never read in client code. */
export function missingPublicSupabaseEnvNames(
  env: Record<string, string | undefined> = process.env,
): string[] {
  if (env === process.env) {
    const missing: string[] = [];
    if (!readEnv(INLINED_PUBLIC_SUPABASE_URL)) missing.push("NEXT_PUBLIC_SUPABASE_URL");
    if (!readEnv(INLINED_PUBLIC_SUPABASE_ANON_KEY)) missing.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    return missing;
  }
  return SUPABASE_PUBLIC_ENV_NAMES.filter((name) => !readEnv(env[name]));
}
