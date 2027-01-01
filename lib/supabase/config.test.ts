import assert from "node:assert/strict";
import test from "node:test";
import { isSupabaseConfigured, missingSupabaseEnvNames } from "./config";

test("supabase config stays unconfigured when NEXT_PUBLIC_SUPABASE_URL is missing", () => {
  assert.equal(
    isSupabaseConfigured({
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_ROLE_KEY: "service",
    }),
    false,
  );
  assert.equal(
    missingSupabaseEnvNames({
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_ROLE_KEY: "service",
    }).includes("NEXT_PUBLIC_SUPABASE_URL"),
    true,
  );
});
