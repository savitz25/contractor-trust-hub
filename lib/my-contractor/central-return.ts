/** Production Ask account origins. Local and staging origins are not in this list. */
export const PRODUCTION_ASK_RETURN_ORIGINS = [
  "https://www.asktrusthub.com",
  "https://asktrusthub.com",
] as const;

const STAGING_ASK_RETURN_ORIGIN = "https://conumers-trust-hub.vercel.app";
const DEVELOPMENT_ASK_RETURN_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"] as const;

const ACCOUNT_PATHS = new Set(["/my", "/my/saved", "/my/projects", "/my/you", "/my/profile-save"]);

const ACCOUNT_UUID_PATH =
  /^\/my\/(projects|sessions)\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function centralReturnRuntime(
  env: { NODE_ENV?: string; VERCEL_ENV?: string } = {
    NODE_ENV: process.env.NODE_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
  },
): "production" | "preview" | "development" {
  if (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "staging") return "preview";
  if (env.VERCEL_ENV === "production" || env.NODE_ENV === "production") return "production";
  if (env.NODE_ENV === "development" || env.NODE_ENV === "test") return "development";
  return "production";
}

export function askReturnOrigins(runtime: string | undefined): readonly string[] {
  if (runtime === "development" || runtime === "test") {
    return [...PRODUCTION_ASK_RETURN_ORIGINS, ...DEVELOPMENT_ASK_RETURN_ORIGINS];
  }
  if (runtime === "preview" || runtime === "staging") {
    return [...PRODUCTION_ASK_RETURN_ORIGINS, STAGING_ASK_RETURN_ORIGIN];
  }
  return PRODUCTION_ASK_RETURN_ORIGINS;
}

function allowedAccountPath(pathname: string): boolean {
  return ACCOUNT_PATHS.has(pathname) || ACCOUNT_UUID_PATH.test(pathname);
}

export function safeCentralReturn(raw: string | undefined | null, runtime?: string): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!askReturnOrigins(runtime).includes(url.origin)) return null;
  if (!allowedAccountPath(url.pathname)) return null;
  return `${url.origin}${url.pathname}`;
}
