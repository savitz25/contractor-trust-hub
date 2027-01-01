import type { NextRequest } from "next/server";

/**
 * True when the request carries Supabase session cookies worth refreshing.
 * Matches `sb-<ref>-auth-token` and chunked `.0`, `.1`, ΓÇª variants.
 * Skips `auth.getUser()` on anonymous traffic (majority of HTML requests).
 */
export function hasSupabaseAuthCookies(request: NextRequest): boolean {
  return supabaseAuthCookieNames(request.cookies.getAll().map((cookie) => cookie.name)).length > 0;
}

/** Names of Supabase auth cookies to drop after a specialist revocation. */
export function supabaseAuthCookieNames(names: readonly string[]): string[] {
  return names.filter((name) => name.startsWith("sb-") && name.includes("-auth-token"));
}
