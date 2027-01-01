import { MY_CONTRACTOR_PATH } from "@/lib/my-contractor/types";

export const AUTH_CALLBACK_PATH = "/auth/callback";
export const AUTH_CONFIRM_PATH = "/auth/confirm";
export const HUB_CANONICAL_ORIGIN = "https://www.contractortrusthub.com";
const HUB_HOST_FRAGMENT = "contractortrusthub.com";

export function resolveSiteOrigin(request?: Request | null): string {
  if (request) {
    const hostRaw = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    if (
      process.env.NODE_ENV === "development" &&
      (hostRaw.startsWith("localhost") || hostRaw.startsWith("127.0.0.1"))
    ) {
      const proto = (request.headers.get("x-forwarded-proto") || "http").split(",")[0].trim();
      return `${proto}://${hostRaw}`.replace(/\/$/, "");
    }
    if (hostRaw.endsWith(".vercel.app")) {
      const proto = (request.headers.get("x-forwarded-proto") || "https").split(",")[0].trim();
      return `${proto}://${hostRaw}`.replace(/\/$/, "");
    }
  }

  const env = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "");
  if (env) {
    try {
      if (new URL(env).hostname.toLowerCase().includes(HUB_HOST_FRAGMENT)) {
        return env;
      }
    } catch {
      /* ignore */
    }
  }

  if (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") {
    return env || "http://localhost:3000";
  }

  return HUB_CANONICAL_ORIGIN;
}

export function sanitizePostLoginPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) {
    return MY_CONTRACTOR_PATH;
  }
  if (next.startsWith("/auth/")) return MY_CONTRACTOR_PATH;
  try {
    const parsed = new URL(next, HUB_CANONICAL_ORIGIN);
    if (parsed.origin !== new URL(HUB_CANONICAL_ORIGIN).origin) {
      return MY_CONTRACTOR_PATH;
    }
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}` || MY_CONTRACTOR_PATH;
    if (parsed.pathname.startsWith("//") || path.startsWith("//")) return MY_CONTRACTOR_PATH;
    return path;
  } catch {
    return MY_CONTRACTOR_PATH;
  }
}

export function contractorAuthSuccessUrl(next?: string | null, origin?: string): string {
  const path = sanitizePostLoginPath(next);
  const url = new URL(path, origin || HUB_CANONICAL_ORIGIN);
  url.searchParams.set("auth", "success");
  return url.toString();
}

export function contractorAuthErrorUrl(next?: string | null, origin?: string): string {
  const path = sanitizePostLoginPath(next);
  const url = new URL(path, origin || HUB_CANONICAL_ORIGIN);
  url.searchParams.set("auth", "error");
  return url.toString();
}

export function authCallbackUrl(nextPath: string, origin?: string): string {
  const base = (origin || HUB_CANONICAL_ORIGIN).replace(/\/$/, "");
  const next = sanitizePostLoginPath(nextPath);
  return `${base}${AUTH_CALLBACK_PATH}?next=${encodeURIComponent(next)}&hub=contractor`;
}
