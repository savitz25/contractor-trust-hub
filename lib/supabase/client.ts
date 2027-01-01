"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";

let browserClient: ReturnType<typeof createBrowserClient> | null = null;

/**
 * Browser Supabase client — Client Components only.
 * Returns null when env vars are missing (guest-mode fallback).
 */
export function createBrowserSupabaseClient() {
  if (!isSupabaseConfigured()) return null;

  if (!browserClient) {
    browserClient = createBrowserClient(getSupabaseUrl()!, getSupabaseAnonKey()!);
  }
  return browserClient;
}

export { isSupabaseConfigured };
