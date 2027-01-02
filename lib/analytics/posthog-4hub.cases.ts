/** Contractor inputs for posthog-4hub.test.ts. */
export const PRIVATE_ROUTE_CASES: ReadonlyArray<readonly [string, string]> = [
  ['/account', '/account'],
  ['/account/alerts', '/account'],
  ['/my-contractor', '/my-contractor'],
  ['/my-contractor/projects/3f2b8c1e', '/my-contractor'],
  ['/projects/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e', '/projects/[id]'],
  ['/passport/prop_12345', '/passport/[id]'],
  ['/property/prop_12345', '/property/[id]'],
  ['/property/results', '/property/results'],
  ['/contractors/acme-roofing-fl', '/contractors/acme-roofing-fl'],
];

export const EXCLUDED_ROUTE_CASES: readonly string[] = [
  '/account/verify',
  '/my-contractor/handoff-error',
  '/api/claim/handoff/abc',
  '/auth/callback',
];
