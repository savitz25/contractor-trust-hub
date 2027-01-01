import assert from "node:assert/strict";
import test from "node:test";

import {
  CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF,
  CANONICAL_CONTRACTOR_SUPABASE_URL,
} from "./canonical-project";
import { getServiceRoleSupabaseTarget, isContractorQaSupabaseAdmitted } from "./config";

const CANONICAL = CANONICAL_CONTRACTOR_SUPABASE_PROJECT_REF;
const FUTURE_QA = "abcdefghij1234567890";

function serviceJwt(ref: string, role = "service_role"): string {
  const payload = Buffer.from(JSON.stringify({ ref, role }), "utf8").toString("base64url");
  return `eyJhbGciOiJub25lIn0.${payload}.sig`;
}

test("production service-role targeting requires the Contractor canonical project", () => {
  const key = serviceJwt(CANONICAL);
  const admitted = getServiceRoleSupabaseTarget({
    VERCEL_ENV: "production",
    SUPABASE_SERVICE_ROLE_KEY: key,
    NEXT_PUBLIC_SUPABASE_URL: CANONICAL_CONTRACTOR_SUPABASE_URL,
  });
  assert.deepEqual(admitted, { url: CANONICAL_CONTRACTOR_SUPABASE_URL, key });
  const wrongUrl = getServiceRoleSupabaseTarget({
    VERCEL_ENV: "production",
    SUPABASE_SERVICE_ROLE_KEY: serviceJwt(FUTURE_QA),
    NEXT_PUBLIC_SUPABASE_URL: `https://${FUTURE_QA}.supabase.co`,
  });
  assert.equal(wrongUrl, null);
});

test("a future Contractor QA project is refused in production and without the server flag", () => {
  const qaUrl = `https://${FUTURE_QA}.supabase.co`;
  const qaKey = serviceJwt(FUTURE_QA);
  assert.equal(
    isContractorQaSupabaseAdmitted({
      VERCEL_ENV: "production",
      CONTRACTOR_QA_SUPABASE_APPROVED: "1",
      CONTRACTOR_QA_SUPABASE_PROJECT_REF: FUTURE_QA,
      NEXT_PUBLIC_SUPABASE_URL: qaUrl,
    }),
    false,
  );
  assert.equal(
    isContractorQaSupabaseAdmitted({
      VERCEL_ENV: "preview",
      NEXT_PUBLIC_SUPABASE_URL: qaUrl,
      CONTRACTOR_QA_SUPABASE_PROJECT_REF: FUTURE_QA,
    }),
    false,
  );
  assert.equal(
    isContractorQaSupabaseAdmitted({
      VERCEL_ENV: "preview",
      CONTRACTOR_QA_SUPABASE_APPROVED: "1",
      CONTRACTOR_QA_SUPABASE_PROJECT_REF: FUTURE_QA,
      NEXT_PUBLIC_SUPABASE_URL: qaUrl,
    }),
    true,
  );
  const admitted = getServiceRoleSupabaseTarget({
    VERCEL_ENV: "preview",
    CONTRACTOR_QA_SUPABASE_APPROVED: "1",
    CONTRACTOR_QA_SUPABASE_PROJECT_REF: FUTURE_QA,
    NEXT_PUBLIC_SUPABASE_URL: qaUrl,
    SUPABASE_SERVICE_ROLE_KEY: qaKey,
  });
  assert.deepEqual(admitted, { url: qaUrl, key: qaKey });
  const crossed = getServiceRoleSupabaseTarget({
    VERCEL_ENV: "preview",
    CONTRACTOR_QA_SUPABASE_APPROVED: "1",
    CONTRACTOR_QA_SUPABASE_PROJECT_REF: FUTURE_QA,
    NEXT_PUBLIC_SUPABASE_URL: qaUrl,
    SUPABASE_SERVICE_ROLE_KEY: serviceJwt(CANONICAL),
  });
  assert.equal(crossed, null);
});

test("outside production, existing URL targeting stays available when QA is not admitted", () => {
  const localUrl = "https://example.supabase.co";
  const key = "not-a-jwt";
  const target = getServiceRoleSupabaseTarget({
    VERCEL_ENV: "development",
    NEXT_PUBLIC_SUPABASE_URL: localUrl,
    SUPABASE_SERVICE_ROLE_KEY: key,
  });
  assert.deepEqual(target, { url: localUrl, key });
});
