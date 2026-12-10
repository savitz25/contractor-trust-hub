/**
 * Standardized TrustHub Sentry scrubber.
 * Independent of the consent modules. Drops credentials, session material,
 * contact data, addresses, and claim or research fields before an event can leave.
 */
import { SENTRY_HUB } from "./hub";

export const SENSITIVE_HEADER_NAMES = [
  "authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-csrf-token",
  "x-supabase-auth",
  "apikey",
  "proxy-authorization",
  "x-forwarded-for",
  "x-real-ip",
  "forwarded",
  "true-client-ip",
  "cf-connecting-ip",
  "x-vercel-forwarded-for",
] as const;

const SENSITIVE_KEYS = new Set([
  "email",
  "password",
  "passwd",
  "pwd",
  "token",
  "secret",
  "ssn",
  "phone",
  "telephone",
  "mobile",
  "address",
  "street",
  "addr",
  "postal",
  "zip",
  "zipcode",
  "cookie",
  "cookies",
  "authorization",
  "session",
  "jwt",
  "otp",
  "claim",
  "claimnumber",
  "policynumber",
  "policy",
  "diagnosis",
  "medical",
  "dob",
  "dateofbirth",
  "note",
  "notes",
  "research",
  "memberid",
  "beneficiary",
  "apikey",
  "accesstoken",
  "refreshtoken",
  "credential",
  "credentials",
  "ip",
  "ipaddress",
  "forwarded",
  "query",
  "question",
  "q",
  "body",
  "requestbody",
  "nmls",
  "npn",
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]+/g;
const BEARER_RE = /(?:Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi;
const STREET_RE =
  /\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){0,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl|Terrace|Ter)\b\.?/gi;

const OPAQUE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SentryLikeRequest = {
  url?: string;
  query_string?: string | Record<string, unknown> | Array<[string, string]> | null;
  headers?: Record<string, string> | Array<[string, string]>;
  cookies?: unknown;
  data?: unknown;
  env?: unknown;
};

export type SentryLikeBreadcrumb = {
  category?: string;
  message?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
};

export type SentryLikeEvent = {
  request?: SentryLikeRequest;
  user?: {
    id?: string | number;
    email?: string;
    ip_address?: string | null;
    username?: string;
    [key: string]: unknown;
  } | null;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, string>;
  breadcrumbs?: { values?: SentryLikeBreadcrumb[] } | SentryLikeBreadcrumb[];
  transaction?: string;
  message?: string;
  exception?: unknown;
  spans?: unknown;
  [key: string]: unknown;
};

export function isSensitiveSentryKey(key: string): boolean {
  const norm = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (SENSITIVE_KEYS.has(norm)) return true;
  return /(email|password|passwd|secret|token|ssn|phone|address|street|postal|zipcode|cookie|session|jwt|otp|claim|diagnosis|beneficiary|credential)$/.test(
    norm,
  );
}

export function redactSecretText(value: string): string {
  return value
    .replace(BEARER_RE, (match) => match.split(/\s+/)[0] + " [Filtered]")
    .replace(JWT_RE, "[Filtered JWT]")
    .replace(EMAIL_RE, "[Filtered Email]")
    .replace(PHONE_RE, "[Filtered Phone]")
    .replace(STREET_RE, "[Filtered Address]");
}

export function isPrivateSentryPath(pathname: string): boolean {
  const path = pathname.split("?")[0].toLowerCase();
  return SENTRY_HUB.privatePathPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function pathnameFromUrl(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return new URL(raw, SENTRY_HUB.siteOrigin).pathname;
  } catch {
    return raw.split("?")[0];
  }
}

function sensitiveQueryValue(value: string): boolean {
  return (
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(value) ||
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]{10,}/.test(value) ||
    /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}/.test(value) ||
    /bearer\s+/i.test(value)
  );
}

function sanitizeQueryString(query: SentryLikeRequest["query_string"]): SentryLikeRequest["query_string"] {
  if (!query) return query;
  if (typeof query === "string") {
    const params = new URLSearchParams(query.replace(/^\?/, ""));
    const kept = new URLSearchParams();
    for (const [key, value] of params.entries()) {
      if (isSensitiveSentryKey(key) || sensitiveQueryValue(value)) continue;
      kept.append(key, redactSecretText(value));
    }
    return kept.toString();
  }
  if (Array.isArray(query)) {
    return query.filter(([key, value]) => !isSensitiveSentryKey(String(key)) && !sensitiveQueryValue(String(value)));
  }
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(query)) {
    if (isSensitiveSentryKey(key)) continue;
    if (typeof value === "string" && sensitiveQueryValue(value)) continue;
    cleaned[key] = typeof value === "string" ? redactSecretText(value) : value;
  }
  return cleaned;
}

function sanitizeHeaders(headers: SentryLikeRequest["headers"]): Record<string, string> | undefined {
  if (!headers) return undefined;
  const entries = Array.isArray(headers) ? headers : Object.entries(headers);
  const cleaned: Record<string, string> = {};
  for (const [key, value] of entries) {
    const name = String(key);
    const lower = name.toLowerCase();
    if (
      SENSITIVE_HEADER_NAMES.includes(lower as (typeof SENSITIVE_HEADER_NAMES)[number]) ||
      isSensitiveSentryKey(name)
    ) {
      continue;
    }
    const raw = String(value);
    if (lower === "referer" || lower === "referrer") {
      cleaned[name] = sanitizeUrl(raw);
      continue;
    }
    cleaned[name] = redactSecretText(raw);
  }
  return cleaned;
}

function sanitizeUrl(raw: string): string {
  try {
    const url = new URL(raw, SENTRY_HUB.siteOrigin);
    url.username = "";
    url.password = "";
    url.hash = "";
    const kept = new URLSearchParams();
    for (const [key, value] of url.searchParams.entries()) {
      if (isSensitiveSentryKey(key) || sensitiveQueryValue(value)) continue;
      kept.append(key, redactSecretText(value));
    }
    url.search = kept.toString() ? `?${kept.toString()}` : "";
    if (isPrivateSentryPath(url.pathname)) url.search = "";
    return url.toString();
  } catch {
    return "[Filtered]";
  }
}

function scrubUnknown(value: unknown, depth: number): unknown {
  if (depth > 8) return "[Filtered]";
  if (typeof value === "string") {
    if (/^https?:\/\//i.test(value) || value.startsWith("/")) return sanitizeUrl(value);
    return redactSecretText(value);
  }
  if (Array.isArray(value)) return value.map((item) => scrubUnknown(item, depth + 1));
  if (value && typeof value === "object") return scrubRecord(value as Record<string, unknown>, depth);
  return value;
}

function scrubRecord(input: Record<string, unknown> | undefined, depth = 0): Record<string, unknown> | undefined {
  if (!input) return input;
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (isSensitiveSentryKey(key)) continue;
    cleaned[key] = scrubUnknown(value, depth + 1);
  }
  return cleaned;
}

export function scrubTrustHubSentryBreadcrumb(
  breadcrumb: SentryLikeBreadcrumb | null,
): SentryLikeBreadcrumb | null {
  if (!breadcrumb) return breadcrumb;
  const category = String(breadcrumb.category || "");
  if (category === "ui.input" || category.startsWith("ui.input")) return null;
  if (category === "console" && /password|authorization|secret|cookie|bearer/i.test(String(breadcrumb.message || ""))) {
    return null;
  }
  const next: SentryLikeBreadcrumb = { ...breadcrumb };
  if (typeof next.message === "string") next.message = redactSecretText(next.message);
  if (next.data && typeof next.data === "object") next.data = scrubRecord(next.data);
  return next;
}

export function scrubTrustHubSentryEvent<T extends SentryLikeEvent>(event: T): T | null {
  if (!event || typeof event !== "object") return null;
  const next = { ...event };
  const path = pathnameFromUrl(next.request?.url);

  if (next.request) {
    const request = { ...next.request };
    if (typeof request.url === "string") request.url = sanitizeUrl(request.url);
    request.query_string = isPrivateSentryPath(path) ? "" : sanitizeQueryString(request.query_string);
    request.headers = sanitizeHeaders(request.headers);
    delete request.cookies;
    delete request.data;
    delete request.env;
    next.request = request;
  }

  if (next.user) {
    const id = next.user.id == null ? undefined : String(next.user.id);
    next.user = id && OPAQUE_ID_RE.test(id) ? { id } : null;
  }

  if (next.extra) next.extra = scrubRecord(next.extra);
  if (next.contexts) next.contexts = scrubRecord(next.contexts);
  if (next.tags) {
    const tags: Record<string, string> = {};
    for (const [key, value] of Object.entries(next.tags)) {
      if (isSensitiveSentryKey(key)) continue;
      tags[key] = redactSecretText(String(value));
    }
    next.tags = tags;
  }

  if (typeof next.transaction === "string") {
    next.transaction = next.transaction.split("?")[0].split("#")[0];
  }
  if (typeof next.message === "string") next.message = redactSecretText(next.message);
  if (next.exception && typeof next.exception === "object") {
    next.exception = scrubRecord(next.exception as Record<string, unknown>);
  }
  if (Array.isArray(next.spans)) {
    next.spans = next.spans.map((span) =>
      span && typeof span === "object" ? scrubRecord(span as Record<string, unknown>) : span,
    );
  }

  const crumbs = Array.isArray(next.breadcrumbs) ? next.breadcrumbs : next.breadcrumbs?.values;
  if (crumbs) {
    const cleaned = crumbs
      .map((crumb) => scrubTrustHubSentryBreadcrumb(crumb))
      .filter((crumb): crumb is SentryLikeBreadcrumb => Boolean(crumb));
    if (Array.isArray(next.breadcrumbs)) next.breadcrumbs = cleaned;
    else next.breadcrumbs = { ...next.breadcrumbs, values: cleaned };
  }

  return next;
}
