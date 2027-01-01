import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getServiceRoleSupabaseTarget, isSupabaseAdminConfigured } from "@/lib/supabase/config";

/**
 * Privileged Supabase client — SERVER ONLY.
 * Bypasses RLS via service_role. Never import in client components.
 * Production service-role traffic targets Contractor canonical jhjztnisugdsuliriajp.
 */
export function createAdminClient() {
  const target = getServiceRoleSupabaseTarget();
  if (!target) {
    throw new Error("Supabase admin client requires SUPABASE_SERVICE_ROLE_KEY (server-only).");
  }

  return createClient(target.url, target.key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function createAdminClientIfConfigured() {
  if (!isSupabaseAdminConfigured()) return null;
  return createAdminClient();
}
