import "server-only";

import { createClientIfConfigured } from "@/lib/supabase/server";
import { isSupabaseConfigured, missingSupabaseEnvNames } from "@/lib/supabase/config";
import {
  authCallbackUrl,
  resolveSiteOrigin,
  sanitizePostLoginPath,
} from "@/lib/my-contractor/auth-constants";

export type RequestMagicLinkResult =
  | { ok: true; delivery: "supabase"; emailRedirectTo: string }
  | { ok: false; status: number; error: string; missingEnv?: string[] };

export const MAGIC_LINK_RATE_LIMIT_MESSAGE =
  "Too many email requests. Please wait a few minutes and try again.";

export function isMagicLinkRateLimitError(
  error: { message?: string; status?: number; code?: string } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.status === 429) return true;
  const code = (error.code || "").toLowerCase();
  if (code.includes("rate_limit") || code.includes("over_email_send_rate_limit")) return true;
  const message = (error.message || "").toLowerCase();
  return (
    message.includes("too many") ||
    message.includes("rate limit") ||
    message.includes("email rate") ||
    (message.includes("rate") && message.includes("email"))
  );
}

export async function requestMagicLink(
  emailRaw: string,
  nextRaw?: string | null,
  request?: Request | null,
): Promise<RequestMagicLinkResult> {
  const email = emailRaw.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    return { ok: false, status: 400, error: "Enter a valid email address." };
  }
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      status: 503,
      error: "Sign-in is not configured yet. Guest research stays on this device.",
      missingEnv: missingSupabaseEnvNames(),
    };
  }

  const nextPath = sanitizePostLoginPath(nextRaw);
  const emailRedirectTo = authCallbackUrl(nextPath, resolveSiteOrigin(request));

  const supabase = await createClientIfConfigured();
  if (!supabase) {
    return {
      ok: false,
      status: 503,
      error: "Sign-in is not configured yet.",
      missingEnv: missingSupabaseEnvNames(),
    };
  }

  try {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo,
        shouldCreateUser: true,
      },
    });
    if (error) {
      return {
        ok: false,
        status: 500,
        error: isMagicLinkRateLimitError(error)
          ? MAGIC_LINK_RATE_LIMIT_MESSAGE
          : "Could not send the sign-in link. Please try again shortly.",
      };
    }
    return { ok: true, delivery: "supabase", emailRedirectTo };
  } catch {
    return {
      ok: false,
      status: 500,
      error: "Could not send the sign-in link. Please try again shortly.",
    };
  }
}
