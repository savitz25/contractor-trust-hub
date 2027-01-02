/**
 * PostHog gate (POSTHOG-4HUB-001). Analytics is off unless every check passes:
 * 1. NEXT_PUBLIC_POSTHOG_ACTIVATION is exactly "enabled"
 * 2. the Vercel environment is production
 * 3. NEXT_PUBLIC_POSTHOG_KEY and NEXT_PUBLIC_POSTHOG_HOST are both set
 * 4. the page is served from this hub's canonical www host
 * 5. the browser is not automated and sends neither GPC nor DNT
 * 6. the visitor has not opted out (and the opt-out record can be read)
 * There is no debug or development override.
 */
import {
  ANALYTICS_CANONICAL_HOST,
  ANALYTICS_EXCLUDED_PATH_PREFIXES,
  ANALYTICS_EXCLUDED_PATHS,
  ANALYTICS_EXCLUDED_QUERY_KEYS,
  ANALYTICS_EXCLUDED_SEGMENT_PATTERN,
} from './hub-config';
import { analyticsOptOutBlocks } from './privacy-choices';

export type AnalyticsEnvironment = 'production' | 'preview' | 'development';

/** Plain env bag. Tests may pass their own; the app uses the literal snapshot below. */
export type AnalyticsEnvInput = Readonly<Record<string, string | undefined>>;

/**
 * Next.js inlines NEXT_PUBLIC_* values only for literal `process.env.NEXT_PUBLIC_X`
 * reads, so every analytics env read goes through this literal snapshot.
 */
export function publicAnalyticsEnv(): AnalyticsEnvInput {
  try {
    return {
      NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
      NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
      NEXT_PUBLIC_POSTHOG_ACTIVATION: process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION,
      NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
      VERCEL_ENV: process.env.VERCEL_ENV,
    };
  } catch {
    return {};
  }
}

let runtimeEnvironment: AnalyticsEnvironment | null = null;

export function normalizeAnalyticsEnvironment(value: string | null | undefined): AnalyticsEnvironment {
  if (value === 'production' || value === 'preview' || value === 'development') return value;
  return 'development';
}

/** Server layouts pass VERCEL_ENV into the client. Process env is the fallback for tests. */
export function setRuntimeAnalyticsEnvironment(value: string | null | undefined): void {
  runtimeEnvironment = normalizeAnalyticsEnvironment(value);
}

/** Alias kept for existing callers. */
export const bindAnalyticsEnvironment = setRuntimeAnalyticsEnvironment;

export function resetRuntimeAnalyticsEnvironmentForTests(): void {
  runtimeEnvironment = null;
}

export function analyticsEnvironment(input: AnalyticsEnvInput = publicAnalyticsEnv()): AnalyticsEnvironment {
  if (runtimeEnvironment) return runtimeEnvironment;
  const vercel = (input.VERCEL_ENV || input.NEXT_PUBLIC_VERCEL_ENV || '').trim().toLowerCase();
  return normalizeAnalyticsEnvironment(vercel);
}

/** The explicit latch. Only the exact string "enabled" turns analytics on. */
export function posthogActivationEnabled(input: AnalyticsEnvInput = publicAnalyticsEnv()): boolean {
  return input.NEXT_PUBLIC_POSTHOG_ACTIVATION === 'enabled';
}

/** Only NEXT_PUBLIC_POSTHOG_KEY enables collection. Older token names are ignored. */
export function posthogProjectToken(input: AnalyticsEnvInput = publicAnalyticsEnv()): string {
  return (input.NEXT_PUBLIC_POSTHOG_KEY || '').trim();
}

export function posthogKey(input: AnalyticsEnvInput = publicAnalyticsEnv()): string {
  return posthogProjectToken(input);
}

/** No default host: a missing host keeps analytics off. */
export function posthogHost(input: AnalyticsEnvInput = publicAnalyticsEnv()): string {
  const raw = (input.NEXT_PUBLIC_POSTHOG_HOST || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? raw : '';
  } catch {
    return '';
  }
}

/** GPC and DNT always turn analytics off. There is no operator override. */
export function posthogHonorsPrivacySignals(): boolean {
  return true;
}

export type BrowserPrivacySignals = { gpc: boolean; dnt: string | null };

export function readBrowserPrivacySignals(): BrowserPrivacySignals {
  if (typeof navigator === 'undefined') return { gpc: false, dnt: null };
  try {
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean; doNotTrack?: string | null };
    const win = (typeof window !== 'undefined' ? window : {}) as { doNotTrack?: string | null };
    const dnt = nav.doNotTrack ?? win.doNotTrack ?? null;
    return { gpc: nav.globalPrivacyControl === true, dnt: dnt == null ? null : String(dnt) };
  } catch {
    // Signals that cannot be read are treated as present.
    return { gpc: true, dnt: '1' };
  }
}

export function privacySignalBlocksPosthog(signal: BrowserPrivacySignals = readBrowserPrivacySignals()): boolean {
  return signal.gpc || signal.dnt === '1' || signal.dnt === 'yes';
}

/** GPC, DNT, or cookies switched off. */
export function analyticsBrowserOptOut(): boolean {
  if (privacySignalBlocksPosthog()) return true;
  try {
    return typeof navigator !== 'undefined' && navigator.cookieEnabled === false;
  } catch {
    return true;
  }
}

export type BrowserSignals = {
  webdriver?: boolean;
  userAgent?: string | null;
};

/** Playwright sets navigator.webdriver; headless browsers and crawlers identify themselves in the UA. */
const AUTOMATED_BROWSER_UA =
  /bot|crawl|spider|slurp|headless|phantom|selenium|puppeteer|playwright|lighthouse|wget|curl\/|python-requests|go-http-client|bytespider|gptbot|claudebot|ahrefs|semrush|pingdom|facebookexternalhit/i;

export function isAutomatedBrowser(signals?: BrowserSignals): boolean {
  try {
    const webdriver = signals?.webdriver ?? (typeof navigator !== 'undefined' && navigator.webdriver === true);
    if (webdriver) return true;
    const userAgent =
      signals && 'userAgent' in signals
        ? signals.userAgent || ''
        : typeof navigator !== 'undefined'
          ? navigator.userAgent || ''
          : '';
    return AUTOMATED_BROWSER_UA.test(userAgent);
  } catch {
    return true;
  }
}

function barePath(pathname: string | null | undefined): string {
  if (!pathname) return '/';
  return pathname.split('?')[0]?.split('#')[0] || '/';
}

export function isPosthogAdminPath(pathname: string | null | undefined): boolean {
  const path = barePath(pathname);
  return path === '/admin' || path.startsWith('/admin/');
}

/** Sign-in, callback, password-reset, and account-handoff routes. */
export function isPosthogAuthPath(pathname: string | null | undefined): boolean {
  const path = barePath(pathname).toLowerCase();
  if (ANALYTICS_EXCLUDED_PATHS.includes(path)) return true;
  if (ANALYTICS_EXCLUDED_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return true;
  return path.split('/').some(
    (segment) =>
      segment === 'handoff' ||
      segment.startsWith('handoff-') ||
      segment.endsWith('-handoff') ||
      (ANALYTICS_EXCLUDED_SEGMENT_PATTERN !== null && ANALYTICS_EXCLUDED_SEGMENT_PATTERN.test(segment)),
  );
}

const EXCLUDED_QUERY_KEYS = new Set(ANALYTICS_EXCLUDED_QUERY_KEYS.map((key) => key.toLowerCase()));

/** A page whose URL carries one of the hub's excluded filter parameters is never collected. */
function hasExcludedQueryKey(value: string | null | undefined): boolean {
  if (EXCLUDED_QUERY_KEYS.size === 0 || !value) return false;
  const start = value.indexOf('?');
  if (start < 0) return false;
  try {
    const params = new URLSearchParams(value.slice(start + 1).split('#')[0]);
    for (const key of params.keys()) {
      if (EXCLUDED_QUERY_KEYS.has(key.toLowerCase())) return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Accepts a pathname, or a pathname with its query string. */
export function isPosthogExcludedPath(pathname: string | null | undefined): boolean {
  return isPosthogAdminPath(pathname) || isPosthogAuthPath(pathname) || hasExcludedQueryKey(pathname);
}

/** The current page's path and query, for exclusion checks. Never sent anywhere. */
export function currentExclusionPath(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.pathname}${window.location.search || ''}`;
}

export function isCanonicalAnalyticsHost(hostname: string | null | undefined): boolean {
  return typeof hostname === 'string' && hostname.toLowerCase() === ANALYTICS_CANONICAL_HOST;
}

export type PosthogDisabledReason =
  | 'activation_off'
  | 'not_production'
  | 'missing_key'
  | 'missing_host'
  | 'not_canonical_host'
  | 'automated_browser'
  | 'privacy_signal'
  | 'opted_out'
  | null;

/** Why analytics is off on this page, or null when it may collect. */
export function posthogDisabledReason(
  input: AnalyticsEnvInput = publicAnalyticsEnv(),
  signals?: BrowserSignals,
): PosthogDisabledReason {
  try {
    if (!posthogActivationEnabled(input)) return 'activation_off';
    if (analyticsEnvironment(input) !== 'production') return 'not_production';
    if (!posthogProjectToken(input)) return 'missing_key';
    if (!posthogHost(input)) return 'missing_host';
    if (typeof window === 'undefined') return 'not_canonical_host';
    if (!isCanonicalAnalyticsHost(window.location.hostname)) return 'not_canonical_host';
    if (isAutomatedBrowser(signals)) return 'automated_browser';
    if (analyticsBrowserOptOut()) return 'privacy_signal';
    if (analyticsOptOutBlocks()) return 'opted_out';
    return null;
  } catch {
    return 'activation_off';
  }
}

export function shouldEnablePosthog(input: AnalyticsEnvInput = publicAnalyticsEnv(), signals?: BrowserSignals): boolean {
  return posthogDisabledReason(input, signals) === null;
}
