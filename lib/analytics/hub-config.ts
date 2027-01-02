/**
 * Contractor Trust Hub analytics settings (POSTHOG-4HUB-001).
 * Shared PostHog project; hubs are told apart only by the `hub` tag.
 */
export const ANALYTICS_HUB = 'contractor' as const;
export const ANALYTICS_CANONICAL_HOST = 'www.contractortrusthub.com';
export const ANALYTICS_URL_BASE = `https://${ANALYTICS_CANONICAL_HOST}`;
export const ANALYTICS_BRAND_TITLE = 'Contractor Trust Hub';

/** Contractor analytics is anonymous only: no $identify is ever sent. */
export const ANALYTICS_IDENTIFY_ALLOWED = false;
/** Session replay stays off for Contractor. */
export const ANALYTICS_SESSION_REPLAY = false;
/** Autocapture records only links and buttons, never their text. */
export const ANALYTICS_AUTOCAPTURE_ELEMENT_ALLOWLIST: ReadonlyArray<'a' | 'button'> | null = ['a', 'button'];

/** Pages whose document title can echo a question or search. */
export const ANALYTICS_TITLE_REPLACED_PATHS: readonly string[] = ['/ask', '/search', '/verify', '/credentials'];

/** Never collected, including after a client-side navigation. */
export const ANALYTICS_EXCLUDED_PATHS: readonly string[] = ['/account/verify'];
/** Filter query parameters whose presence means the page is never collected. */
export const ANALYTICS_EXCLUDED_QUERY_KEYS: readonly string[] = [];
/** Optional path-segment pattern that is never collected. */
export const ANALYTICS_EXCLUDED_SEGMENT_PATTERN: RegExp | null = null;
export const ANALYTICS_EXCLUDED_PATH_PREFIXES: readonly string[] = [
  '/admin',
  '/api',
  '/auth',
  '/login',
  '/sign-in',
  '/signin',
  '/reset-password',
  '/forgot-password',
  '/update-password',
];

/** Custom event properties that may be sent. Everything else is dropped. */
export const ANALYTICS_CUSTOM_PROPERTY_ALLOWLIST: ReadonlySet<string> = new Set([
  'hub',
  'environment',
  'surface',
  'state',
  'specialist_hub',
  'result_count',
  'capability_state',
  'success',
  'slug',
]);

/**
 * Private account pages send a generic route name, never a record id.
 * Applied to every same-site URL and pathname before it is sent.
 */
const PRIVATE_ROUTES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/account(?:\/.*)?$/i, '/account'],
  [/^\/my-contractor(?:\/.*)?$/i, '/my-contractor'],
  [/^\/projects\/[^/]+(?:\/.*)?$/i, '/projects/[id]'],
  [/^\/passport\/[^/]+(?:\/.*)?$/i, '/passport/[id]'],
  [/^\/property\/(?!results(?:\/|$))[^/]+(?:\/.*)?$/i, '/property/[id]'],
];

export function analyticsPrivateRouteName(pathname: string): string {
  for (const [pattern, name] of PRIVATE_ROUTES) {
    if (pattern.test(pathname)) return name;
  }
  return pathname;
}
