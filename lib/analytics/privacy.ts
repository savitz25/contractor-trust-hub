/**
 * Trust Hub analytics privacy (POSTHOG-4HUB-001, ported from Lender #113/#115/#117).
 * Raw search text never leaves the browser as an event property or URL query.
 * Hub-specific values (hub tag, canonical host, private route names, custom
 * property allowlist) live in ./hub-config.
 */

import { analyticsEnvironment } from './environment';
import {
  ANALYTICS_BRAND_TITLE,
  ANALYTICS_CUSTOM_PROPERTY_ALLOWLIST,
  ANALYTICS_HUB,
  ANALYTICS_IDENTIFY_ALLOWED,
  ANALYTICS_TITLE_REPLACED_PATHS,
  ANALYTICS_URL_BASE,
  analyticsPrivateRouteName,
} from './hub-config';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isOpaqueTrustHubId(value: string): boolean {
  return UUID.test(value.trim());
}

/** Account id only. Email and other identifiers stay off the analytics response. */
export function analyticsDistinctId(userId: string | null | undefined): string | null {
  if (typeof userId !== 'string' || !isOpaqueTrustHubId(userId)) return null;
  return userId;
}

export function stateCode(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const upper = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(upper) ? upper : undefined;
}

export function boundedToken(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return /^[A-Za-z0-9_.:-]{1,40}$/.test(trimmed) ? trimmed : undefined;
}

export const SENSITIVE_QUERY_KEYS = [
  'q',
  'query',
  'question',
  'search',
  'text',
  'prompt',
  'keyword',
  'term',
  'input',
  'email',
  'name',
  'phone',
  'token',
  'code',
  'password',
  'access_token',
  'refresh_token',
  'session',
  'note',
  'notes',
  'body',
  'message',
  'otp',
  'auth_error',
  'error',
  'error_code',
  'error_description',
  'error_uri',
  'handoff',
] as const;

/** Substring match on the parameter name so variants (authError, id_token) are covered. */
const SENSITIVE_QUERY_KEY_PATTERN =
  /token|email|code|password|note|error|handoff|secret|otp|query|question|search|prompt|message|phone|ssn/i;

const FREE_TEXT_VALUE_MAX = 80;

export function isSensitiveQueryKey(key: string): boolean {
  let decoded = key;
  try {
    decoded = decodeURIComponent(key);
  } catch {
    decoded = key;
  }
  const lower = decoded.trim().toLowerCase();
  if ((SENSITIVE_QUERY_KEYS as readonly string[]).includes(lower)) return true;
  return SENSITIVE_QUERY_KEY_PATTERN.test(lower);
}

/** Values that are sentences, addresses, or other unbounded text rather than a short code. */
export function isFreeTextQueryValue(value: string): boolean {
  const decoded = value.replace(/\+/g, ' ');
  if (/\s/.test(decoded)) return true;
  if (decoded.includes('@')) return true;
  return decoded.length > FREE_TEXT_VALUE_MAX;
}

export const FORBIDDEN_EVENT_KEYS = [
  'q',
  'query',
  'question',
  'email',
  'name',
  'first_name',
  'last_name',
  'phone',
  'address',
  'ssn',
  'password',
  'token',
  'authorization',
  'cookie',
  'nmls',
  'note',
  'notes',
  'body',
  'message',
  'href',
  'url',
  'search',
  'auth_error',
  'error',
  'error_message',
  'error_description',
  'handoff',
  '$input_value',
  'input_value',
  '$el_value',
] as const;

/** SDK ingest fields. Stripping `token` makes posthog-js drop the event. */
export const POSTHOG_RESERVED_KEYS = [
  'token',
  'distinct_id',
  'timestamp',
  'uuid',
  'event',
  'offset',
  'api_key',
] as const;

export function isPosthogReservedKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower.startsWith('$')) return true;
  return (POSTHOG_RESERVED_KEYS as readonly string[]).includes(lower);
}

const PAGE_URL_PROPERTY_KEYS = [
  '$current_url',
  '$referrer',
  '$initial_current_url',
  '$session_entry_url',
  '$entry_current_url',
  '$initial_referrer',
  '$session_entry_referrer',
  '$prev_pageview_url',
] as const;

const PATHNAME_PROPERTY_KEYS = [
  '$pathname',
  '$prev_pageview_pathname',
  '$initial_pathname',
  '$session_entry_pathname',
] as const;

const AUTOCAPTURE_URL_KEYS = [
  '$external_click_url',
  '$el_href',
  'attr__href',
  'attr__action',
  'attr__formaction',
  'attr__src',
] as const;

const URL_BASE = ANALYTICS_URL_BASE;
const URL_BASE_HOST = new URL(ANALYTICS_URL_BASE).host;

/** Campaign params that may remain on analytics URLs. Names must match exactly. */
export const ALLOWED_CAMPAIGN_QUERY_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'] as const;

/**
 * Click IDs and campaign keys posthog-js 1.447.7 extracts from the page URL.
 * Source: @posthog/browser-common CAMPAIGN_PARAMS / PERSONAL_DATA_CAMPAIGN_PARAMS.
 */
export const SDK_CAMPAIGN_AND_CLICK_ID_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'gad_source',
  'mc_cid',
  'gclid',
  'gclsrc',
  'dclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'msclkid',
  'twclid',
  'li_fat_id',
  'igshid',
  'ttclid',
  'rdt_cid',
  'epik',
  'qclid',
  'sccid',
  'oppref',
  'bfcid',
  'irclid',
  '_kx',
] as const;

const SDK_CAMPAIGN_AND_CLICK_ID_KEY_SET = new Set<string>(SDK_CAMPAIGN_AND_CLICK_ID_KEYS);

/** Referrer search-keyword properties posthog-js writes on every capture. */
const SEARCH_KEYWORD_PROPERTY_STEMS = new Set(['search_engine', 'ph_keyword', 'search_query', 'keyword']);

const CAMPAIGN_PROPERTY_PREFIXES = ['initial_', 'session_entry_', 'session_'] as const;

function dropQueryAndHash(raw: string): string {
  return raw.split('#')[0]?.split('?')[0] || '';
}

function isSafeCampaignQueryValue(value: string): boolean {
  if (isFreeTextQueryValue(value)) return false;
  const decoded = decodeAnalyticsPart(value);
  if (decoded == null) return false;
  if (decoded !== value && isFreeTextQueryValue(decoded)) return false;
  return !queryValueIsUnsafe(value);
}

/** Rebuild the query with only safe utm_source, utm_medium, and utm_campaign values. */
function rebuildAllowedCampaignQuery(url: URL): void {
  const kept: Array<[string, string]> = [];
  for (const key of ALLOWED_CAMPAIGN_QUERY_KEYS) {
    if (![...url.searchParams.keys()].includes(key)) continue;
    for (const value of url.searchParams.getAll(key)) {
      if (isSafeCampaignQueryValue(value)) kept.push([key, value]);
    }
  }
  url.search = '';
  for (const [key, value] of kept) url.searchParams.append(key, value);
}

function isPathnamePropertyKey(key: string): boolean {
  if ((PATHNAME_PROPERTY_KEYS as readonly string[]).includes(key)) return true;
  const lower = key.toLowerCase();
  return lower === 'pathname' || lower.endsWith('_pathname');
}

function isUrlPropertyKey(key: string): boolean {
  if ((PAGE_URL_PROPERTY_KEYS as readonly string[]).includes(key)) return true;
  if ((AUTOCAPTURE_URL_KEYS as readonly string[]).includes(key)) return true;
  const lower = key.toLowerCase();
  return lower === '$referrer' || lower === 'referrer' || lower.endsWith('_url') || lower.endsWith('_referrer');
}

function campaignPropertyStem(key: string): string {
  let stem = key.trim();
  if (stem.startsWith('$')) stem = stem.slice(1);
  let changed = true;
  while (changed) {
    changed = false;
    const lower = stem.toLowerCase();
    for (const prefix of CAMPAIGN_PROPERTY_PREFIXES) {
      if (!lower.startsWith(prefix)) continue;
      stem = stem.slice(prefix.length);
      if (stem.startsWith('$')) stem = stem.slice(1);
      changed = true;
      break;
    }
  }
  return stem;
}

function isAllowedCampaignPropertyKey(key: string): boolean {
  return (ALLOWED_CAMPAIGN_QUERY_KEYS as readonly string[]).includes(key);
}

/** True for utm_*, click IDs, and search-keyword keys, including $initial_ / $session_entry_ variants. */
export function isCampaignLikePropertyKey(key: string): boolean {
  const stem = campaignPropertyStem(key);
  const lower = stem.toLowerCase();
  if (lower.startsWith('utm_')) return true;
  if (SDK_CAMPAIGN_AND_CLICK_ID_KEY_SET.has(lower)) return true;
  if (SEARCH_KEYWORD_PROPERTY_STEMS.has(lower)) return true;
  return false;
}

function campaignPropertyValueIsSafe(value: unknown): boolean {
  return typeof value === 'string' && isSafeCampaignQueryValue(value);
}

/** Drop campaign, click-ID, and search-keyword properties except safe utm_source/medium/campaign. */
export function scrubCampaignProperties(bag: Record<string, unknown>): void {
  for (const key of Object.keys(bag)) {
    if (!isCampaignLikePropertyKey(key)) continue;
    if (isAllowedCampaignPropertyKey(key) && campaignPropertyValueIsSafe(bag[key])) continue;
    delete bag[key];
  }
}

export function sanitizeAnalyticsUrl(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw, URL_BASE);
    rebuildAllowedCampaignQuery(url);
    url.hash = '';
    url.username = '';
    url.password = '';
    return hardenAnalyticsUrl(`${url.origin}${url.pathname}${url.search}`);
  } catch {
    const pathOnly = dropQueryAndHash(String(raw).trim());
    return pathOnly || undefined;
  }
}

/** Pathname props never carry a query or hash. */
export function sanitizeAnalyticsPathname(raw: string | undefined | null): string {
  if (!raw) return '/';
  const trimmed = raw.trim();
  if (!trimmed) return '/';
  const absolute =
    trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? trimmed
      : `${URL_BASE}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
  const sanitized = sanitizeAnalyticsUrl(absolute);
  if (!sanitized) return dropQueryAndHash(trimmed) || '/';
  try {
    const url = new URL(sanitized);
    return url.pathname || '/';
  } catch {
    return dropQueryAndHash(trimmed) || '/';
  }
}

/** Strip query strings from hrefs and other URLs recorded in `$elements_chain`. */
export function sanitizeElementsChainQueries(chain: string): string {
  const withoutHrefQueries = chain.replace(
    /((?:attr__?)?(?:href|src|action|formaction)=")((?:[^"\\]|\\.)*)"/gi,
    (_match, prefix: string, rawUrl: string) => {
      const cleaned = sanitizeAnalyticsUrl(rawUrl.replace(/\\"/g, '"'));
      return `${prefix}${cleaned ?? ''}"`;
    },
  );
  return withoutHrefQueries.replace(/\?[^"'\s;]*/g, '').replace(/#[^"'\s;]*/g, '');
}

export function redactSensitiveParamsInText(text: string): string {
  return text.replace(/([?&]|&amp;)([^=&;"'\s]+)=([^&;"'\s]*)/g, (match, lead: string, key: string, value: string) => {
    let decodedKey = key;
    let decodedValue = value;
    try {
      decodedKey = decodeURIComponent(key);
    } catch {
      decodedKey = key;
    }
    try {
      decodedValue = decodeURIComponent(value);
    } catch {
      decodedValue = value;
    }
    if (isSensitiveQueryKey(decodedKey) || isFreeTextQueryValue(decodedValue)) {
      return `${lead}${key}=[redacted]`;
    }
    return match;
  });
}

export function sanitizeCapturedNetworkRequest<T extends { name?: string }>(request: T): T {
  if (typeof request.name === 'string') {
    request.name = sanitizeAnalyticsUrl(request.name) ?? request.name.split('#')[0]?.split('?')[0] ?? request.name;
  }
  return request;
}

/** Attributes whose text can reconstruct income, debts, DTI, or typed values. */
export const REPLAY_VALUE_ATTRIBUTES = [
  'aria-valuenow',
  'aria-valuetext',
  'aria-label',
  'title',
  'placeholder',
  'value',
  'alt',
  'label',
] as const;

/** Positioning declarations that encode a slider or the DTI bar. Colors stay. */
const REPLAY_STYLE_POSITION = /(width|min-width|max-width|height|left|right|top|bottom|flex-basis|transform)\s*:\s*[^;]*/gi;

/** URL attributes recorded by rrweb. Query and hash are removed before compression. */
const REPLAY_URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'formaction', 'srcset', 'xlink:href']);

/**
 * data-* values copied from search text, typed input, or URL parameters.
 * Static flags and public catalog ids are not in this list.
 */
export const REPLAY_PRIVATE_DATA_ATTRIBUTES = [
  'data-searched-name',
  'data-journey-src',
  'data-journey-state',
  'data-journey-county',
  'data-embed-src',
  'data-entity',
] as const;

const REPLAY_PRIVATE_DATA_ATTRIBUTE_SET = new Set<string>(REPLAY_PRIVATE_DATA_ATTRIBUTES);
const REPLAY_URL_BASE = 'https://replay-mask.invalid/base/';

export function maskReplayStyleValue(value: string): string {
  return value.replace(REPLAY_STYLE_POSITION, (part) => part.replace(/\d+(?:\.\d+)?/g, '0'));
}

function replayStars(value: string): string {
  return '*'.repeat(Math.max(value.length, 1));
}

/** Origin + path only. Relative stays relative. Anything that does not parse is starred. */
function maskReplayUrlValue(raw: string): string {
  const value = raw.trim();
  if (!value || /[\u0000-\u0020]/.test(value)) return replayStars(raw);
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:/i.test(value)) return replayStars(raw);

  if (value.startsWith('//')) {
    try {
      const url = new URL(`https:${value}`);
      if (!url.host || (url.protocol !== 'http:' && url.protocol !== 'https:')) return replayStars(raw);
      return `//${url.host}${url.pathname}`;
    } catch {
      return replayStars(raw);
    }
  }

  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (!url.host || (url.protocol !== 'http:' && url.protocol !== 'https:')) return replayStars(raw);
      return `${url.protocol}//${url.host}${url.pathname}`;
    } catch {
      return replayStars(raw);
    }
  }

  const cutAt = value.search(/[?#]/);
  const kept = cutAt === -1 ? value : value.slice(0, cutAt);
  try {
    const parsed = new URL(value, REPLAY_URL_BASE);
    if (parsed.origin !== 'https://replay-mask.invalid') return replayStars(raw);
  } catch {
    return replayStars(raw);
  }
  if (kept === '') return '';
  if (kept.includes('\\')) return replayStars(raw);
  try {
    const url = new URL(kept, REPLAY_URL_BASE);
    if (url.origin !== 'https://replay-mask.invalid') return replayStars(raw);
    if (kept.startsWith('/')) return url.pathname;
    const basePath = '/base/';
    if (url.pathname.startsWith(basePath)) return url.pathname.slice(basePath.length);
    return url.pathname;
  } catch {
    return replayStars(raw);
  }
}

function maskReplaySrcset(raw: string): string {
  const pieces = raw.split(',');
  const masked: string[] = [];
  for (const piece of pieces) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const space = trimmed.search(/\s/);
    const urlPart = space === -1 ? trimmed : trimmed.slice(0, space);
    const descriptor = space === -1 ? '' : trimmed.slice(space);
    const next = maskReplayUrlValue(urlPart);
    if (!next || next.includes('*')) return replayStars(raw);
    masked.push(`${next}${descriptor}`);
  }
  if (!masked.length) return replayStars(raw);
  return masked.join(', ');
}

function savedLenderHref(
  cleaned: string,
  element?: { closest?: (selector: string) => unknown } | null,
): string {
  if (!cleaned || cleaned.includes('*') || !element?.closest?.('[data-saved-lender]')) return cleaned;
  const rewrite = (pathname: string, prefix: string): string | null => {
    if (!/^\/lenders\/[^/]+\/?$/.test(pathname)) return null;
    return `${prefix}/lenders/[masked]`;
  };
  try {
    if (/^https?:\/\//i.test(cleaned)) {
      const url = new URL(cleaned);
      return rewrite(url.pathname, `${url.protocol}//${url.host}`) ?? cleaned;
    }
    if (cleaned.startsWith('//')) {
      const url = new URL(`https:${cleaned}`);
      return rewrite(url.pathname, `//${url.host}`) ?? cleaned;
    }
  } catch {
    return replayStars(cleaned);
  }
  const path = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  const next = rewrite(path, '');
  if (!next) return cleaned;
  return cleaned.startsWith('/') ? next : next.slice(1);
}

/**
 * Recorder-time attribute mask. Runs from session_recording.maskAttributeFn
 * before rrweb compresses the snapshot. aria-label is masked when it carries
 * a value (digits, money, percent, email) or sits in a data-ph-mask region.
 * Static control names stay so the live accessible name is not the thing we strip.
 * URL attributes keep origin and path only, because rrweb expands #hash links
 * to the full page URL before this function runs.
 */
export function maskReplayDomAttribute(
  name: string,
  value: string,
  element?: { closest?: (selector: string) => unknown } | null,
  maskedRegion = false,
): string {
  const lower = name.toLowerCase();
  if (
    lower === 'aria-valuenow' ||
    lower === 'aria-valuetext' ||
    lower === 'value' ||
    lower === 'placeholder' ||
    lower === 'title' ||
    lower === 'alt' ||
    lower === 'label'
  ) {
    return '*'.repeat(value.length);
  }
  if (lower === 'aria-label') {
    const inMask = maskedRegion || Boolean(element?.closest?.('[data-ph-mask]'));
    if (inMask || /[@$%]|\d/.test(value)) return '*'.repeat(value.length);
    return value;
  }
  if (lower === 'style') return maskReplayStyleValue(value);
  if (REPLAY_PRIVATE_DATA_ATTRIBUTE_SET.has(lower)) return replayStars(value);
  if (lower === 'srcset') return maskReplaySrcset(value);
  if (REPLAY_URL_ATTRIBUTES.has(lower)) {
    const stripped = maskReplayUrlValue(value);
    return lower === 'href' ? savedLenderHref(stripped, element) : stripped;
  }
  return value;
}

/** Session replay attribute mask. Same rules as the recorder mask. */
export function maskReplayAttribute(
  name: string,
  value: string,
  element?: { closest?: (selector: string) => unknown } | null,
): string {
  return maskReplayDomAttribute(name, value, element);
}

/** Autocapture element fields that can echo user-entered text (labels, values, tooltips). */
const AUTOCAPTURE_TEXT_KEYS = [
  '$el_text',
  'text',
  'attr__aria-label',
  'attr__title',
  'attr__value',
  'attr__placeholder',
  'attr__alt',
  'attr__data-searched-name',
] as const;

const ELEMENTS_CHAIN_TEXT_PATTERN =
  /(?<=[:"])(?:text|attr__aria-label|attr__title|attr__value|attr__placeholder|attr__alt|attr__data-searched-name)="(?:[^"\\]|\\.)*"/g;

/** Session replay / heatmap events. Snapshots stay and are masked before send. */
export const REPLAY_EVENT_NAMES = ['$snapshot', '$snapshot_items', '$heatmap', '$$heatmap'] as const;

/** Packed rrweb snapshots. These bodies stay opaque so gzip bytes are not rewritten. */
export const SNAPSHOT_REPLAY_EVENT_NAMES = ['$snapshot', '$snapshot_items'] as const;

export function isReplayEvent(event: string | undefined | null): boolean {
  return typeof event === 'string' && (REPLAY_EVENT_NAMES as readonly string[]).includes(event);
}

export function isSnapshotReplayEvent(event: string | undefined | null): boolean {
  return typeof event === 'string' && (SNAPSHOT_REPLAY_EVENT_NAMES as readonly string[]).includes(event);
}

export function stripElementsChainText(chain: string): string {
  return chain.replace(ELEMENTS_CHAIN_TEXT_PATTERN, '');
}

/** Same selector as session_recording.maskTextSelector. Kept in sync by privacy.test.ts. */
export const REPLAY_MASK_TEXT_SELECTOR = '*';

const REPLAY_TEXT_ATTRS = new Set<string>([...REPLAY_VALUE_ATTRIBUTES, 'style', 'data-searched-name']);

function replayAttributeMap(attributes: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(attributes)) {
    for (const item of attributes) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      if (typeof record.name !== 'string') continue;
      out[record.name.toLowerCase()] = record.value == null ? '' : String(record.value);
    }
    return out;
  }
  if (attributes && typeof attributes === 'object') {
    for (const [key, value] of Object.entries(attributes as Record<string, unknown>)) {
      out[key.toLowerCase()] = value == null ? '' : String(value);
    }
  }
  return out;
}

function elementMatchesMaskSelector(tagName: string, attributes: unknown, selector: string): boolean {
  const tag = tagName.toLowerCase();
  const attrs = replayAttributeMap(attributes);
  return selector.split(',').some((part) => {
    const sel = part.trim();
    if (sel === '*') return true;
    if (sel === 'input' || sel === 'textarea') return tag === sel;
    if (sel === '[contenteditable]') return Object.prototype.hasOwnProperty.call(attrs, 'contenteditable');
    if (sel === '[data-ph-mask]') return Object.prototype.hasOwnProperty.call(attrs, 'data-ph-mask');
    if (sel === '.ph-no-capture') return (attrs.class ?? '').split(/\s+/).includes('ph-no-capture');
    if (sel === '[data-private-note]') return Object.prototype.hasOwnProperty.call(attrs, 'data-private-note');
    if (sel === 'a[href^="mailto:"]') return tag === 'a' && (attrs.href ?? '').toLowerCase().startsWith('mailto:');
    if (sel === 'form[action*="claim"]') return tag === 'form' && (attrs.action ?? '').toLowerCase().includes('claim');
    if (sel === 'form[action*="my-lending"]') {
      return tag === 'form' && (attrs.action ?? '').toLowerCase().includes('my-lending');
    }
    return false;
  });
}

function maskReplayString(value: string): string {
  return '*'.repeat(value.length);
}

const SAVED_LENDER_REGION = {
  closest(selector: string) {
    return selector === '[data-saved-lender]' ? SAVED_LENDER_REGION : null;
  },
};

function maskReplayAttributes(attributes: unknown, maskValues: boolean, savedLender: boolean): void {
  if (!attributes || typeof attributes !== 'object') return;
  const element = savedLender ? SAVED_LENDER_REGION : undefined;
  const apply = (name: string, value: string): string | null => {
    const lower = name.toLowerCase();
    const url = REPLAY_URL_ATTRIBUTES.has(lower);
    const privateData = REPLAY_PRIVATE_DATA_ATTRIBUTE_SET.has(lower);
    if (!url && !privateData && !(maskValues && REPLAY_TEXT_ATTRS.has(lower))) return null;
    return maskReplayDomAttribute(name, value, element, maskValues);
  };
  if (Array.isArray(attributes)) {
    for (const item of attributes) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const name = typeof record.name === 'string' ? record.name : '';
      if (typeof record.value !== 'string') continue;
      const next = apply(name, record.value);
      if (next != null) record.value = next;
    }
    return;
  }
  const record = attributes as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (typeof value !== 'string') continue;
    const next = apply(key, value);
    if (next != null) record[key] = next;
  }
}

function isReplayElement(obj: Record<string, unknown>): boolean {
  return typeof obj.tagName === 'string' || (obj.type === 2 && obj.attributes != null && typeof obj.attributes === 'object');
}

function selectorMasksAllText(selector: string): boolean {
  return selector.split(',').some((part) => part.trim() === '*');
}

/**
 * Applies maskTextSelector to an rrweb-style snapshot.
 * '*' masks every text node, later mutation, and text attribute.
 * A narrower selector masks that element and its descendants.
 */
export function maskReplaySnapshotText(
  node: unknown,
  selector: string = REPLAY_MASK_TEXT_SELECTOR,
  depth = 0,
  inherited = false,
  savedLender = false,
): void {
  if (depth > 48 || node == null || typeof node !== 'object') return;
  const maskAll = selectorMasksAllText(selector);
  if (Array.isArray(node)) {
    for (const item of node) maskReplaySnapshotText(item, selector, depth + 1, inherited || maskAll, savedLender);
    return;
  }
  const obj = node as Record<string, unknown>;
  const attrs = replayAttributeMap(obj.attributes);
  const inSavedLender = savedLender || Object.prototype.hasOwnProperty.call(attrs, 'data-saved-lender');
  const masked =
    maskAll ||
    inherited ||
    (isReplayElement(obj) &&
      elementMatchesMaskSelector(
        typeof obj.tagName === 'string' ? obj.tagName : 'div',
        obj.attributes,
        selector,
      ));
  if (masked && typeof obj.textContent === 'string') obj.textContent = maskReplayString(obj.textContent);
  if (obj.attributes != null) maskReplayAttributes(obj.attributes, masked, inSavedLender);
  if (
    masked &&
    typeof obj.value === 'string' &&
    typeof obj.id === 'number' &&
    obj.name == null &&
    typeof obj.tagName !== 'string' &&
    obj.textContent == null
  ) {
    obj.value = maskReplayString(obj.value);
  }
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') maskReplaySnapshotText(value, selector, depth + 1, masked, inSavedLender);
  }
}

/** Partial rrweb compression (cv / gzip string fields) is already packed. Do not scrub it. */
function snapshotRecordIsCompressed(node: unknown): boolean {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  const obj = node as Record<string, unknown>;
  if (typeof obj.cv === 'string') return true;
  if (typeof obj.data === 'string') return true;
  const data = obj.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const fields = data as Record<string, unknown>;
    if (
      typeof fields.texts === 'string' ||
      typeof fields.attributes === 'string' ||
      typeof fields.adds === 'string' ||
      typeof fields.removes === 'string'
    ) {
      return true;
    }
  }
  return false;
}

function maskUncompressedSnapshot(node: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) maskUncompressedSnapshot(item);
    return;
  }
  if (snapshotRecordIsCompressed(node)) return;
  maskReplaySnapshotText(node, REPLAY_MASK_TEXT_SELECTOR);
  sanitizeReplaySnapshotHrefs(node);
}

function sanitizeReplaySnapshotHrefs(node: unknown, depth = 0): void {
  if (depth > 8 || node == null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) sanitizeReplaySnapshotHrefs(item, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.href === 'string') {
    const cleaned = sanitizeAnalyticsUrl(obj.href);
    if (cleaned) obj.href = cleaned;
  }
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') sanitizeReplaySnapshotHrefs(value, depth + 1);
  }
}

function stripAutocaptureText(properties: Record<string, unknown>): void {
  scrubPrivateElementAttributes(properties);
  delete properties.$el_text;
  if (typeof properties.$elements_chain === 'string') {
    properties.$elements_chain = stripElementsChainText(properties.$elements_chain);
  }
  if (Array.isArray(properties.$elements)) {
    for (const element of properties.$elements) {
      if (!element || typeof element !== 'object') continue;
      const record = element as Record<string, unknown>;
      for (const key of AUTOCAPTURE_TEXT_KEYS) delete record[key];
    }
  }
}

function sanitizeUrlProperties(target: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(target)) {
    if (typeof value !== 'string') continue;
    if (isPathnamePropertyKey(key)) {
      target[key] = sanitizeAnalyticsPathname(value);
      continue;
    }
    if (isUrlPropertyKey(key)) {
      target[key] = sanitizeAnalyticsUrl(value);
    }
  }
  scrubCampaignProperties(target);
}

const SDK_VALUE_KEYS = new Set(['$input_value', '$el_value', '$el_input_value']);

function deleteForbiddenKeys(properties: Record<string, unknown>): void {
  for (const key of Object.keys(properties)) {
    // Value-bearing SDK fields never leave the browser, even though other `$` keys are kept.
    if (SDK_VALUE_KEYS.has(key.toLowerCase())) {
      delete properties[key];
      continue;
    }
    if (isPosthogReservedKey(key)) continue;
    const lower = key.toLowerCase();
    if ((FORBIDDEN_EVENT_KEYS as readonly string[]).includes(lower)) delete properties[key];
  }
}

function scrubEmailIdentity(properties: Record<string, unknown>): void {
  for (const key of ['distinct_id', 'email', '$email']) {
    const value = properties[key];
    if (typeof value === 'string' && value.includes('@')) delete properties[key];
  }
}

export function sanitizePageviewProperties(properties: Record<string, unknown>): Record<string, unknown> {
  sanitizeUrlProperties(properties);
  for (const bag of ['$set', '$set_once'] as const) {
    const nested = properties[bag];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      sanitizeUrlProperties(nested as Record<string, unknown>);
      deleteForbiddenKeys(nested as Record<string, unknown>);
      scrubEmailIdentity(nested as Record<string, unknown>);
    }
  }
  // Compressed replay payloads are masked in the recorder, before gzip.
  // Walking them here cannot see attributes and must not rewrite packed bytes.
  maskUncompressedSnapshot(properties.$snapshot_data);
  sanitizeAutocaptureUrls(properties);
  stripAutocaptureText(properties);
  const path = String(properties.$pathname || properties.$current_url || '');
  if (titleIsReplaced(path)) {
    properties.$title = ANALYTICS_BRAND_TITLE;
    properties.title = ANALYTICS_BRAND_TITLE;
  }
  deleteForbiddenKeys(properties);
  scrubCampaignProperties(properties);
  scrubEmailIdentity(properties);
  return properties;
}

const EXTRA_IDENTITY_KEYS = [
  'otp',
  'secret',
  'access_token',
  'refresh_token',
  'id_token',
  'session',
  'credential',
  'credentials',
] as const;

function nestedPropertyBag(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/**
 * Drops emails, search text, sign-in fields, and auth-shaped keys from one property bag.
 * Person bags also drop protocol ids. Event properties keep distinct_id and token.
 */
function scrubIdentityProperties(bag: Record<string, unknown>, personBag = false): void {
  sanitizeUrlProperties(bag);
  scrubCampaignProperties(bag);
  for (const key of Object.keys(bag)) {
    if (personBag && (isProtocolField(key) || SDK_PROPERTY_CONTROL_FIELDS.has(key))) {
      delete bag[key];
      continue;
    }
    if (isCampaignLikePropertyKey(key)) {
      if (!(isAllowedCampaignPropertyKey(key) && campaignPropertyValueIsSafe(bag[key]))) delete bag[key];
      continue;
    }
    if (isPosthogReservedKey(key)) continue;
    if (isSensitiveAnalyticsPropertyKey(key)) {
      delete bag[key];
      continue;
    }
    const lower = key.toLowerCase();
    if ((FORBIDDEN_EVENT_KEYS as readonly string[]).includes(lower)) {
      delete bag[key];
      continue;
    }
    if ((EXTRA_IDENTITY_KEYS as readonly string[]).includes(lower)) {
      delete bag[key];
      continue;
    }
    if (/email|password|token|ssn|phone|secret|otp|authorization|cookie/.test(lower)) {
      delete bag[key];
      continue;
    }
    const value = bag[key];
    if (typeof value === 'string' && value.includes('@')) delete bag[key];
  }
  for (const key of ['distinct_id', 'email', '$email']) {
    const value = bag[key];
    if (typeof value === 'string' && value.includes('@')) delete bag[key];
  }
}

/**
 * Last pass for identify, capture, pageview, and custom events.
 * Clears a client-supplied network address and asks PostHog not to add a location.
 * PostHog can still see the request address. Storage of that address is a project setting.
 */
function finishPrivacyPayload(event: {
  properties?: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}): void {
  if (event.properties) {
    scrubIdentityProperties(event.properties);
    const set = nestedPropertyBag(event.properties.$set);
    const once = nestedPropertyBag(event.properties.$set_once);
    if (set) scrubIdentityProperties(set, true);
    if (once) scrubIdentityProperties(once, true);
    for (const key of Object.keys(event.properties)) {
      if (key === '$ip' || key.startsWith('$exception')) delete event.properties[key];
    }
    event.properties.$geoip_disable = true;
  }
  if (event.$set) scrubIdentityProperties(event.$set, true);
  if (event.$set_once) scrubIdentityProperties(event.$set_once, true);
}

/** Added by the sanitizer. `$geoip_disable` asks PostHog to skip location enrichment for this event. */
export type SanitizedCaptureProperties = {
  $geoip_disable?: boolean;
  hub?: typeof ANALYTICS_HUB;
  environment?: ReturnType<typeof analyticsEnvironment>;
};

export type SanitizedCaptureEvent<T> = T extends null
  ? null
  : T extends { properties?: infer P }
    ? Omit<T, 'properties'> & {
        properties: NonNullable<P> & SanitizedCaptureProperties;
      }
    : T;

/** `$exception` autocapture is never sent. Exception properties are removed from every event. */
export function suppressExceptionCapture<
  T extends { event?: string; properties?: Record<string, unknown> } | null,
>(event: T): T | null {
  if (!event) return event;
  if (event.properties) {
    for (const key of Object.keys(event.properties)) {
      if (key.startsWith('$exception')) delete event.properties[key];
    }
  }
  if (event.event === '$exception') return null;
  return event;
}

/** Strip query and hash from a heatmap URL key. Throws when the key cannot be cleaned. */
export function stripHeatmapUrlKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('heatmap url key is empty');
  try {
    const url = new URL(trimmed, URL_BASE);
    url.search = '';
    url.hash = '';
    url.username = '';
    url.password = '';
    const absolute = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.startsWith('//');
    const cleaned = absolute ? `${url.origin}${url.pathname}` : url.pathname || '/';
    if (!cleaned || cleaned.includes('?') || cleaned.includes('#')) {
      throw new Error('heatmap url key still contains a query or hash');
    }
    return cleaned;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('heatmap url')) throw error;
    const withoutHash = trimmed.split('#')[0] || '';
    const withoutQuery = withoutHash.split('?')[0] || '';
    if (!withoutQuery || withoutQuery.includes('?') || withoutQuery.includes('#')) {
      throw new Error('heatmap url key sanitize failed');
    }
    return withoutQuery;
  }
}

function heatmapDataRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('heatmap data is not an object');
    }
    return parsed as Record<string, unknown>;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('heatmap data is not an object');
  }
  return value as Record<string, unknown>;
}

/** Rewrite `$heatmap_data` keys so query strings and hashes never leave the browser. */
export function sanitizeHeatmapData(properties: Record<string, unknown>): void {
  if (!('$heatmap_data' in properties)) return;
  const source = heatmapDataRecord(properties.$heatmap_data);
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    const nextKey = stripHeatmapUrlKey(key);
    if (nextKey in cleaned && Array.isArray(cleaned[nextKey]) && Array.isArray(value)) {
      cleaned[nextKey] = [...(cleaned[nextKey] as unknown[]), ...value];
    } else if (!(nextKey in cleaned)) {
      cleaned[nextKey] = value;
    }
  }
  properties.$heatmap_data = cleaned;
}

function isHeatmapCapture(event: { event?: string; properties?: Record<string, unknown> }): boolean {
  if (event.event === '$heatmap' || event.event === '$$heatmap') return true;
  return Boolean(event.properties && '$heatmap_data' in event.properties);
}

export function sanitizeCaptureResult<
  T extends {
    event?: string;
    properties?: Record<string, unknown>;
    $set?: Record<string, unknown>;
    $set_once?: Record<string, unknown>;
  } | null,
>(event: T): SanitizedCaptureEvent<T> | null {
  if (!event) return event as SanitizedCaptureEvent<T>;
  if (!enforceIdentityRules(event)) return null;
  try {
    if (event.properties) sanitizePageviewProperties(event.properties);
  } catch {
    if (event.properties) {
      for (const key of [...PAGE_URL_PROPERTY_KEYS, ...PATHNAME_PROPERTY_KEYS]) {
        delete event.properties[key];
      }
    }
  }
  if (isHeatmapCapture(event)) {
    try {
      if (event.properties) sanitizeHeatmapData(event.properties);
    } catch {
      return null;
    }
  }
  finishPrivacyPayload(event);
  restrictPersonProperties(event);
  applyCustomPropertyAllowlist(event);
  stampHubAndEnvironment(event);
  return event as SanitizedCaptureEvent<T>;
}

function isSameSiteAnalyticsHost(host: string): boolean {
  if (host === URL_BASE_HOST) return true;
  try {
    return typeof window !== 'undefined' && host === window.location.host;
  } catch {
    return false;
  }
}

function titleIsReplaced(path: string): boolean {
  let pathname = path;
  try {
    pathname = new URL(path, URL_BASE).pathname;
  } catch {
    pathname = path.split('?')[0]?.split('#')[0] || '/';
  }
  return ANALYTICS_TITLE_REPLACED_PATHS.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** PostHog anonymous ids are UUIDs (v7 today). Any other shape is not sent. */
const ANY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Identity events the hubs never need. */
const DROPPED_IDENTITY_EVENTS = new Set(['$create_alias', '$merge_dangerously']);

/**
 * $identify carries only an opaque account UUID and the hub tag.
 * An email, or any other identifier, drops the whole event. A hub that is
 * anonymous-only drops every $identify. $groupidentify keeps a bounded group
 * key and no group properties.
 */
export function enforceIdentityRules(event: {
  event?: string;
  properties?: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}): boolean {
  const name = event.event;
  if (typeof name !== 'string') return true;
  if (DROPPED_IDENTITY_EVENTS.has(name)) return false;
  const props = event.properties ?? {};
  if (name === '$groupidentify') {
    const key = props.$group_key;
    const type = props.$group_type;
    if (typeof key !== 'string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(key) || ANALYTICS_EMAIL.test(key)) return false;
    if (typeof type !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(type)) return false;
    props.$group_set = {};
    return true;
  }
  if (name !== '$identify') return true;
  if (!ANALYTICS_IDENTIFY_ALLOWED) return false;
  const distinctId = props.distinct_id;
  if (typeof distinctId !== 'string' || !isOpaqueTrustHubId(distinctId)) return false;
  const anon = props.$anon_distinct_id;
  if (anon != null && (typeof anon !== 'string' || !ANY_UUID.test(anon))) return false;
  for (const bag of [props.$set, props.$set_once, event.$set, event.$set_once]) {
    if (!bag || typeof bag !== 'object' || Array.isArray(bag)) continue;
    for (const value of Object.values(bag as Record<string, unknown>)) {
      if (typeof value === 'string' && ANALYTICS_EMAIL.test(value)) return false;
    }
  }
  return true;
}

/** Person properties may carry the hub tag and sanitized SDK `$` fields only. */
const PERSON_PROPERTY_ALLOWLIST = new Set(['hub', 'environment']);

function restrictPersonBag(bag: unknown, identify: boolean): void {
  if (!bag || typeof bag !== 'object' || Array.isArray(bag)) return;
  const record = bag as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (identify) {
      if (key !== 'hub') delete record[key];
      continue;
    }
    if (key.startsWith('$')) continue;
    if (!PERSON_PROPERTY_ALLOWLIST.has(key)) delete record[key];
  }
  if ('hub' in record) record.hub = ANALYTICS_HUB;
}

function restrictPersonProperties(event: {
  event?: string;
  properties?: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}): void {
  const identify = event.event === '$identify';
  restrictPersonBag(event.properties?.$set, identify);
  restrictPersonBag(event.properties?.$set_once, identify);
  restrictPersonBag(event.$set, identify);
  restrictPersonBag(event.$set_once, identify);
  if (identify && event.properties) {
    for (const key of Object.keys(event.properties)) {
      if (key.startsWith('$') || (POSTHOG_RESERVED_KEYS as readonly string[]).includes(key)) continue;
      if (key !== 'hub' && key !== 'environment') delete event.properties[key];
    }
  }
}

const SAFE_PROPERTY_VALUE = /^[A-Za-z0-9][A-Za-z0-9_.:/\[\]-]{0,120}$/;

/**
 * Custom events (names without `$`) keep only allowlisted properties with
 * bounded values. SDK `$` fields stay on the URL and autocapture sanitizers.
 */
export function applyCustomPropertyAllowlist(event: { event?: string; properties?: Record<string, unknown> }): void {
  if (!event.properties || typeof event.event !== 'string' || event.event.startsWith('$')) return;
  for (const [key, value] of Object.entries(event.properties)) {
    if (key.startsWith('$')) continue;
    if ((POSTHOG_RESERVED_KEYS as readonly string[]).includes(key)) continue;
    if (!ANALYTICS_CUSTOM_PROPERTY_ALLOWLIST.has(key)) {
      delete event.properties[key];
      continue;
    }
    if (typeof value === 'boolean') continue;
    if (typeof value === 'number' && Number.isFinite(value)) continue;
    if (typeof value === 'string' && SAFE_PROPERTY_VALUE.test(value) && !ANALYTICS_EMAIL.test(value)) continue;
    delete event.properties[key];
  }
}

/** Strip query strings from URL-shaped autocapture text, including `$el_text`. */
export function sanitizeAutocaptureTextUrls(text: string): string {
  const withAbsolute = text.replace(/https?:\/\/[^\s"'<>]+/gi, (raw) => sanitizeAnalyticsUrl(raw) ?? '');
  return withAbsolute.replace(/(^|[\s"'=(])(\/[^\s"'<>?]*)\?[^\s"'<>]*/g, '$1$2');
}

function sanitizeAutocaptureUrls(properties: Record<string, unknown>): void {
  for (const key of AUTOCAPTURE_URL_KEYS) {
    if (typeof properties[key] === 'string') {
      properties[key] = sanitizeAnalyticsUrl(properties[key] as string) ?? '[redacted]';
    }
  }
  if (typeof properties.$el_text === 'string') {
    properties.$el_text = sanitizeAutocaptureTextUrls(properties.$el_text);
  }
  if (typeof properties.$elements_chain === 'string') {
    properties.$elements_chain = sanitizeElementsChainQueries(properties.$elements_chain);
  }
  if (Array.isArray(properties.$elements)) {
    for (const element of properties.$elements) {
      if (!element || typeof element !== 'object') continue;
      const record = element as Record<string, unknown>;
      for (const key of AUTOCAPTURE_URL_KEYS) {
        if (typeof record[key] === 'string') {
          record[key] = sanitizeAnalyticsUrl(record[key] as string) ?? '[redacted]';
        }
      }
      if (typeof record.href === 'string') {
        record.href = sanitizeAnalyticsUrl(record.href) ?? '[redacted]';
      }
      if (typeof record.$el_text === 'string') {
        record.$el_text = sanitizeAutocaptureTextUrls(record.$el_text);
      }
    }
  }
}

/**
 * Super properties from posthog.register do not always reach `$identify`.
 * Stamp the same hub and environment values other events already use.
 */
function stampHubAndEnvironment(event: { properties?: Record<string, unknown> }): void {
  if (!event.properties) event.properties = {};
  event.properties.hub = ANALYTICS_HUB;
  event.properties.environment = analyticsEnvironment();
}

export function stripForbiddenProperties(
  props: Record<string, unknown> | undefined,
): Record<string, string | number | boolean> {
  const cleaned: Record<string, string | number | boolean> = {};
  if (!props) return cleaned;
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('$')) {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        cleaned[key] = value;
      }
      continue;
    }
    const lower = key.toLowerCase();
    if ((FORBIDDEN_EVENT_KEYS as readonly string[]).includes(lower)) continue;
    if (/email|password|token|ssn|phone|nmls/.test(lower)) continue;
    if (value === null || value === undefined) continue;
    if (typeof value === 'string' && value.includes('@')) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      cleaned[key] = value;
    }
  }
  return cleaned;
}


const ANALYTICS_EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

function decodeAnalyticsPart(value: string): string | null {
  let current = value;
  try {
    for (let i = 0; i < 3; i++) {
      const next = decodeURIComponent(current.replace(/\+/g, ' '));
      if (next === current) return current;
      current = next;
    }
    return current;
  } catch {
    return null;
  }
}

/** Auth-shaped property names. stateCode, zipCode, countryCode, and areaCode stay. */
export function isSensitiveAnalyticsPropertyKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower === 'statecode' || lower === 'zipcode' || lower === 'countrycode' || lower === 'areacode') {
    return false;
  }
    if (lower === 'code' || lower === 'authcode' || /(^|_)code$/.test(lower)) return true;
  if (lower === 'q' || lower === 'query' || lower === 'question' || lower === 'search' || lower === 'searchterm') return true;
  return /email|password|token|ssn|phone|secret|otp|authorization|cookie|credential|^notes?$/.test(lower);
}

function queryValueIsUnsafe(value: string): boolean {
  const decoded = decodeAnalyticsPart(value);
  if (decoded == null) return true;
  if (ANALYTICS_EMAIL.test(decoded) || /PRIVATE_/i.test(decoded)) return true;
  return /[?&#](?:authcode|auth_code|code|otp|password|access_token|refresh_token|email|q|query|question|search|searchterm)=/i.test(decoded);
}

/** Second pass: email-shaped values, nested secrets, path emails, and undecodable text fail closed. */
export function hardenAnalyticsUrl(sanitized: string | undefined): string | undefined {
  if (!sanitized) return undefined;
  let url: URL;
  try {
    url = new URL(sanitized);
  } catch {
    return undefined;
  }
  const kept: string[] = [];
  for (const segment of url.pathname.split('/')) {
    if (segment === '') {
      kept.push('');
      continue;
    }
    const decoded = decodeAnalyticsPart(segment);
    if (decoded == null || ANALYTICS_EMAIL.test(decoded) || /PRIVATE_/i.test(decoded)) continue;
    kept.push(segment);
  }
  const path = kept.join('/') || '/';
  const joined = path.startsWith('/') ? path : `/${path}`;
  url.pathname = isSameSiteAnalyticsHost(url.host) ? analyticsPrivateRouteName(joined) : joined;
  rebuildAllowedCampaignQuery(url);
  url.hash = '';
  url.username = '';
  url.password = '';
  const href = `${url.origin}${url.pathname}${url.search}`;
  const decodedHref = decodeAnalyticsPart(href);
  if (
    decodedHref == null ||
    ANALYTICS_EMAIL.test(decodedHref) ||
    /PRIVATE_/i.test(decodedHref) ||
    /[?&](?:code|auth_code)=/i.test(decodedHref)
  ) {
    return `${url.origin}${url.pathname}`;
  }
  return href;
}

function attributeValueIsPrivate(value: string): boolean {
  return /private_|@/i.test(value) || ANALYTICS_EMAIL.test(value);
}

function scrubPrivateElementAttributes(properties: Record<string, unknown>): void {
  if (typeof properties.$elements_chain === 'string') {
    properties.$elements_chain = properties.$elements_chain.replace(
      /attr__?[A-Za-z0-9_-]*="(?:[^"\\]|\\.)*"/g,
      (match) => {
        const parsed = /^attr__?([A-Za-z0-9_-]*)="((?:[^"\\]|\\.)*)"$/.exec(match);
        if (!parsed) return '';
        const name = parsed[1];
        const attrValue = parsed[2];
        if (name == null || attrValue == null) return '';
        const lower = name.toLowerCase();
        if (lower.startsWith('data-') || lower === 'note' || lower === 'notes' || attributeValueIsPrivate(attrValue)) {
          return '';
        }
        return match;
      },
    );
  }
  if (!Array.isArray(properties.$elements)) return;
  for (const element of properties.$elements) {
    if (!element || typeof element !== 'object') continue;
    const record = element as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!key.startsWith('attr')) continue;
      const name = key.replace(/^attr__?/, '').toLowerCase();
      const value = record[key];
      if (name.startsWith('data-') || name === 'note' || name === 'notes') {
        delete record[key];
        continue;
      }
      if (typeof value === 'string' && attributeValueIsPrivate(value)) delete record[key];
    }
  }
}

function isProtocolField(key: string): boolean {
  return key === 'token' || key === 'api_key' || key === 'distinct_id' || key === '$device_id';
}

/**
 * posthog-js writes these on each event's properties. Move's live allowlist
 * keeps every `$` key plus token, distinct_id, timestamp, uuid, offset, and
 * api_key. `$current_url` and other `$` URL fields stay on the sanitizer.
 */
const SDK_PROPERTY_CONTROL_FIELDS = new Set([
  'distinct_id',
  'token',
  'api_key',
  'timestamp',
  'uuid',
  'offset',
  '$device_id',
  '$session_id',
  '$window_id',
  '$insert_id',
  '$lib',
  '$lib_version',
  '$time',
  '$sent_at',
]);

function controlValueForProperties(value: unknown): unknown {
  const next = sanitizeOutboundValue(value, 'other');
  if (next == null || next === '') return undefined;
  return next;
}

function isPersonBag(key: string): boolean {
  return (
    key === 'person_properties' ||
    key === '$set' ||
    key === '$set_once' ||
    key === '$groups' ||
    key === 'group_properties' ||
    key === 'user_properties' ||
    key === '$user_properties'
  );
}

/**
 * Protocol ids stay on the request envelope and inside event properties,
 * where posthog-js puts distinct_id and token. Person bags still drop them.
 * Emails, PRIVATE_ values, URL codes, and raw search text are still removed.
 */
function sanitizeOutboundValue(
  value: unknown,
  where: 'root' | 'event' | 'props' | 'person' | 'other' = 'root',
  key = '',
): unknown {
  if (Array.isArray(value)) {
    const itemWhere = where === 'root' ? 'event' : 'other';
    return value.map((item) => sanitizeOutboundValue(item, itemWhere, key));
  }
  if (value && typeof value === 'object') {
    if (isAnalyticsEventRecord(value) && isSnapshotReplayEvent(String(value.event))) {
      return value;
    }
    const out: Record<string, unknown> = {};
    for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
      const envelope = where === 'root' || where === 'event';
      if (where === 'props' && SDK_PROPERTY_CONTROL_FIELDS.has(childKey)) {
        const next = controlValueForProperties(child);
        if (next !== undefined) out[childKey] = next;
        continue;
      }
      if (isProtocolField(childKey)) {
        if (envelope) out[childKey] = child;
        continue;
      }
      if ((where === 'person' || !childKey.startsWith('$')) && isSensitiveAnalyticsPropertyKey(childKey)) continue;
      // Person and group bags (including flags-request person_properties) keep
      // SDK `$` fields and the hub tag only. Names and other custom traits are dropped.
      if (where === 'person' && !childKey.startsWith('$') && !PERSON_PROPERTY_ALLOWLIST.has(childKey)) continue;
      if (where === 'person' && childKey === 'hub') {
        out.hub = ANALYTICS_HUB;
        continue;
      }
      if (isCampaignLikePropertyKey(childKey)) {
        if (!(isAllowedCampaignPropertyKey(childKey) && campaignPropertyValueIsSafe(child))) continue;
      }
      let nextWhere: 'root' | 'event' | 'props' | 'person' | 'other' = where === 'person' ? 'person' : 'other';
      if (childKey === 'batch' || childKey === 'events') nextWhere = 'root';
      else if (childKey === 'properties') nextWhere = 'props';
      else if (isPersonBag(childKey)) nextWhere = 'person';
      const next = sanitizeOutboundValue(child, nextWhere, childKey);
      if (next !== undefined) out[childKey] = next;
    }
    return out;
  }
  if (typeof value === 'string') {
    if (isPathnamePropertyKey(key)) return sanitizeAnalyticsPathname(value);
    if (key === '$elements_chain') return sanitizeElementsChainQueries(value);
    if (isUrlPropertyKey(key) || value.includes('://') || value.includes('?') || value.startsWith('/')) {
      return hardenAnalyticsUrl(sanitizeAnalyticsUrl(value)) || '';
    }
    if (ANALYTICS_EMAIL.test(value) || /PRIVATE_/i.test(value)) return '';
  }
  return value;
}

function isAnalyticsEventRecord(value: unknown): value is { event: string } {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && typeof (value as { event?: unknown }).event === 'string';
}

function analyticsEventsInBody(parsed: unknown): Array<{ event: string }> {
  if (isAnalyticsEventRecord(parsed)) return [parsed];
  if (!parsed || typeof parsed !== 'object') return [];
  const obj = parsed as Record<string, unknown>;
  const lists = [obj.batch, obj.events, obj.data];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    const events = list.filter(isAnalyticsEventRecord);
    if (events.length > 0) return events;
  }
  return [];
}

/**
 * Run the same capture sanitizer used by before_send on every non-snapshot event
 * in an outbound body, including `$heatmap` / `$$heatmap`.
 */
function sanitizeCapturedEventsInPayload(value: unknown): boolean {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const item = value[index];
      if (isAnalyticsEventRecord(item) && !isSnapshotReplayEvent(item.event)) {
        const next = sanitizeCaptureResult(
          item as {
            event?: string;
            properties?: Record<string, unknown>;
            $set?: Record<string, unknown>;
            $set_once?: Record<string, unknown>;
          },
        );
        if (!next) return false;
        value[index] = next;
        continue;
      }
      if (!sanitizeCapturedEventsInPayload(item)) return false;
    }
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  const record = value as Record<string, unknown>;
  if (isAnalyticsEventRecord(record) && !isSnapshotReplayEvent(record.event)) {
    return Boolean(
      sanitizeCaptureResult(
        record as {
          event?: string;
          properties?: Record<string, unknown>;
          $set?: Record<string, unknown>;
          $set_once?: Record<string, unknown>;
        },
      ),
    );
  }
  for (const child of Object.values(record)) {
    if (!sanitizeCapturedEventsInPayload(child)) return false;
  }
  return true;
}

/**
 * Replay batches are not URL text. A compressed snapshot string can contain
 * "?" and stray "%" bytes. Rewriting or decodeURIComponent-dropping those
 * bytes corrupts the batch. Property stripping applies only to non-snapshot events.
 */
const IDENTIFIER_KEYS = new Set(['distinct_id', '$anon_distinct_id', '$device_id', '$user_id', 'alias', '$distinct_id']);

/**
 * True when any identifier in the payload is email-shaped. posthog-js keeps a
 * local distinct id even when the $identify event is dropped, so the whole
 * request (events, flags, or config) is dropped instead.
 */
function carriesPersonalIdentifier(value: unknown, depth = 0): boolean {
  if (depth > 12 || value == null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => carriesPersonalIdentifier(item, depth + 1));
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (IDENTIFIER_KEYS.has(key) && typeof child === 'string' && (child.includes('@') || ANALYTICS_EMAIL.test(child))) {
      return true;
    }
    if (child && typeof child === 'object' && carriesPersonalIdentifier(child, depth + 1)) return true;
  }
  return false;
}

export function sanitizeAnalyticsRequestBody(body: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (carriesPersonalIdentifier(parsed)) return null;
  const events = analyticsEventsInBody(parsed);
  const replay = events.some((event) => isSnapshotReplayEvent(event.event));
  const plain = events.some((event) => !isSnapshotReplayEvent(event.event));
  if (replay && !plain) return body;
  if (!sanitizeCapturedEventsInPayload(parsed)) return null;
  let encoded: string;
  try {
    encoded = JSON.stringify(sanitizeOutboundValue(parsed));
  } catch {
    return null;
  }
  if (replay) return encoded;
  let decoded = encoded;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  if (/PRIVATE_|qa@example|qa%40example|[?&](?:authcode|auth_code|code)=/i.test(decoded)) return null;
  return encoded;
}

function analyticsEndpoint(pathname: string): boolean {
  return /\/(?:flags|decide|e|capture|batch|engage|s|config)(?:\/|$)|\/i\/v|\/array\//i.test(pathname);
}

function configuredAnalyticsHost(): string | null {
  try {
    const raw = process.env.NEXT_PUBLIC_POSTHOG_HOST;
    if (typeof raw !== 'string' || raw.length === 0) return null;
    return new URL(raw).host;
  } catch {
    return null;
  }
}

function isVerifiedPosthogDestination(raw: string): boolean {
  if (!raw) return false;
  try {
    const base = typeof window !== 'undefined' ? window.location.href : 'https://collector.invalid';
    const url = new URL(raw, base);
    const host = configuredAnalyticsHost();
    if (!host || url.host !== host) return false;
    return analyticsEndpoint(url.pathname);
  } catch {
    return false;
  }
}

function sanitizeDestinationUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    for (const key of [...url.searchParams.keys()]) {
      const decodedKey = decodeAnalyticsPart(key);
      const values = url.searchParams.getAll(key);
      if (
        decodedKey == null ||
        isSensitiveAnalyticsPropertyKey(decodedKey) ||
        values.some((value) => queryValueIsUnsafe(value))
      ) {
        url.searchParams.delete(key);
      }
    }
    url.hash = '';
    url.username = '';
    url.password = '';
    if (url.searchParams.get('compression') === 'base64') url.searchParams.delete('compression');
    return url.toString();
  } catch {
    return null;
  }
}

function textLooksLikeReplay(text: string): boolean {
  return text.includes('"$snapshot"') || text.includes('"$snapshot_items"');
}

function bytesLookLikeReplay(bytes: Uint8Array): boolean {
  try {
    return textLooksLikeReplay(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
  } catch {
    return false;
  }
}

function originalEncoded(bytes: Uint8Array): { body: BodyInit; contentType: string; gzip: boolean } {
  return {
    body: bytesToArrayBuffer(bytes),
    contentType: isGzipBytes(bytes) ? 'text/plain' : 'application/json',
    gzip: isGzipBytes(bytes),
  };
}

function emptyAnalyticsResponse(): Response {
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
}

function finishBlockedRequest(xhr: XMLHttpRequest): void {
  queueMicrotask(() => {
    try {
      Object.defineProperty(xhr, 'readyState', { configurable: true, get: () => 4 });
      Object.defineProperty(xhr, 'status', { configurable: true, get: () => 200 });
      Object.defineProperty(xhr, 'responseText', { configurable: true, get: () => '{}' });
      Object.defineProperty(xhr, 'response', { configurable: true, get: () => '{}' });
      xhr.dispatchEvent(new Event('readystatechange'));
      xhr.dispatchEvent(new Event('load'));
      xhr.dispatchEvent(new Event('loadend'));
    } catch {
      /* The SDK already stopped this request. */
    }
  });
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let length = 0;
  for (const chunk of chunks) length += chunk.byteLength;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function isGzipBytes(bytes: Uint8Array): boolean {
  const first = bytes[0];
  const second = bytes[1];
  return bytes.byteLength >= 2 && first === 0x1f && second === 0x8b;
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

async function gzipCodec(name: 'CompressionStream' | 'DecompressionStream', bytes: Uint8Array): Promise<Uint8Array | null> {
  const ctor = (globalThis as unknown as Record<string, unknown>)[name];
  if (typeof ctor !== 'function') return null;
  try {
    const codec = new (ctor as new (format: string) => TransformStream<Uint8Array, Uint8Array>)('gzip');
    return new Uint8Array(await new Response(new Blob([bytesToArrayBuffer(bytes)]).stream().pipeThrough(codec)).arrayBuffer());
  } catch {
    return null;
  }
}

function decodeBase64Form(text: string): string | null {
  if (!text.startsWith('data=')) return null;
  try {
    const binary = atob(decodeURIComponent(text.slice(5)));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

async function plaintextFromBytes(bytes: Uint8Array): Promise<{ text: string; kind: 'json' | 'form' | 'gzip' } | null> {
  let raw = bytes;
  let kind: 'json' | 'form' | 'gzip' = 'json';
  if (isGzipBytes(bytes)) {
    const inflated = await gzipCodec('DecompressionStream', bytes);
    if (!inflated) return null;
    raw = inflated;
    kind = 'gzip';
  }
  let text = '';
  try {
    text = new TextDecoder().decode(raw);
  } catch {
    return null;
  }
  if (text.startsWith('data=')) {
    const decoded = decodeBase64Form(text);
    if (decoded == null) return null;
    return { text: decoded, kind: 'form' };
  }
  return { text, kind };
}

async function encodePlaintext(
  text: string,
  kind: 'json' | 'form' | 'gzip',
): Promise<{ body: BodyInit; contentType: string; gzip: boolean } | null> {
  if (kind === 'form') return { body: text, contentType: 'application/json', gzip: false };
  if (kind === 'gzip') {
    const packed = await gzipCodec('CompressionStream', new TextEncoder().encode(text));
    if (packed) return { body: bytesToArrayBuffer(packed), contentType: 'text/plain', gzip: true };
  }
  return { body: text, contentType: 'application/json', gzip: false };
}

function bytesFromParts(parts: BlobPart[], blobParts: WeakMap<Blob, BlobPart[]>): Uint8Array | null {
  const chunks: Uint8Array[] = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      chunks.push(new TextEncoder().encode(part));
      continue;
    }
    if (part instanceof ArrayBuffer) {
      chunks.push(new Uint8Array(part));
      continue;
    }
    if (ArrayBuffer.isView(part)) {
      chunks.push(new Uint8Array(part.buffer, part.byteOffset, part.byteLength));
      continue;
    }
    if (part instanceof Blob) {
      const nested = blobParts.get(part);
      if (!nested) return null;
      const inner = bytesFromParts(nested, blobParts);
      if (!inner) return null;
      chunks.push(inner);
      continue;
    }
    return null;
  }
  return concatBytes(chunks);
}

async function readBodyBytes(input: RequestInfo | URL, init: RequestInit | undefined): Promise<Uint8Array | null | 'unsupported'> {
  const direct = init && 'body' in init ? init.body : undefined;
  if (direct == null) {
    if (typeof Request !== 'undefined' && input instanceof Request) {
      const buf = await input.clone().arrayBuffer();
      if (buf.byteLength === 0) return null;
      return new Uint8Array(buf);
    }
    return null;
  }
  if (typeof direct === 'string') return new TextEncoder().encode(direct);
  if (typeof URLSearchParams !== 'undefined' && direct instanceof URLSearchParams) {
    return new TextEncoder().encode(direct.toString());
  }
  if (typeof Blob !== 'undefined' && direct instanceof Blob) return new Uint8Array(await direct.arrayBuffer());
  if (direct instanceof ArrayBuffer) return new Uint8Array(direct);
  if (ArrayBuffer.isView(direct)) return new Uint8Array(direct.buffer, direct.byteOffset, direct.byteLength);
  return 'unsupported';
}

let analyticsTransportGuarded = false;

/** Sanitize verified PostHog destinations. Other origins, including lookalike paths, pass through. */
export function installAnalyticsTransportGuard(): void {
  if (analyticsTransportGuarded || typeof window === 'undefined') return;
  analyticsTransportGuarded = true;
  const originalFetch = window.fetch.bind(window);
  const nativeBlob = window.Blob;
  const blobParts = new WeakMap<Blob, BlobPart[]>();
  const RecordingBlob = function RecordingBlob(parts?: BlobPart[], options?: BlobPropertyBag): Blob {
    const blob = new nativeBlob(parts || [], options);
    if (parts && parts.length > 0) blobParts.set(blob, parts.slice());
    return blob;
  } as unknown as typeof Blob;
  RecordingBlob.prototype = nativeBlob.prototype;
  window.Blob = RecordingBlob;

  const requestUrl = (input: RequestInfo | URL): string => {
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.href;
    return input.url;
  };

  const forwardFetch = (
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    safeUrl: string,
    encoded: { body: BodyInit; contentType: string; gzip: boolean } | null,
  ): Promise<Response> => {
    const request = typeof Request !== 'undefined' && input instanceof Request ? input : null;
    const headers = new Headers(init?.headers || request?.headers);
    const method = init?.method || request?.method || 'GET';
    if (encoded) {
      headers.set('content-type', encoded.contentType);
      if (encoded.gzip) headers.set('content-encoding', 'gzip');
      else headers.delete('content-encoding');
    }
    headers.delete('content-length');
    const nextInit: RequestInit = {
      method,
      headers,
      credentials: init?.credentials || request?.credentials,
      keepalive: init?.keepalive ?? request?.keepalive,
      cache: init?.cache || request?.cache,
      redirect: init?.redirect || request?.redirect,
      referrer: init?.referrer || request?.referrer,
      integrity: init?.integrity || request?.integrity,
      mode: init?.mode || request?.mode,
    };
    if (encoded && method !== 'GET' && method !== 'HEAD') nextInit.body = encoded.body;
    return originalFetch(safeUrl, nextInit);
  };

  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const target = requestUrl(input);
    if (!isVerifiedPosthogDestination(target)) return originalFetch(input, init);
    const safeUrl = sanitizeDestinationUrl(target);
    if (!safeUrl) return Promise.resolve(emptyAnalyticsResponse());
    return (async () => {
      const bytes = await readBodyBytes(input, init);
      if (bytes === 'unsupported') return emptyAnalyticsResponse();
      if (bytes == null) return forwardFetch(input, init, safeUrl, null);
      const decoded = await plaintextFromBytes(bytes);
      if (!decoded) {
        if (bytesLookLikeReplay(bytes)) return forwardFetch(input, init, safeUrl, originalEncoded(bytes));
        return emptyAnalyticsResponse();
      }
      const next = sanitizeAnalyticsRequestBody(decoded.text);
      if (next == null) {
        if (textLooksLikeReplay(decoded.text) || bytesLookLikeReplay(bytes)) {
          return forwardFetch(input, init, safeUrl, originalEncoded(bytes));
        }
        return emptyAnalyticsResponse();
      }
      const encoded = await encodePlaintext(next, decoded.kind);
      if (!encoded) {
        if (textLooksLikeReplay(decoded.text)) return forwardFetch(input, init, safeUrl, originalEncoded(bytes));
        return emptyAnalyticsResponse();
      }
      return forwardFetch(input, init, safeUrl, encoded);
    })().catch(() => emptyAnalyticsResponse());
  };

  const xhrProto = XMLHttpRequest.prototype;
  const originalOpen = xhrProto.open;
  const originalSend = xhrProto.send;
  xhrProto.open = function open(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null,
  ): void {
    const raw = String(url ?? '');
    const record = this as XMLHttpRequest & { __trusthubUrl?: string; __trusthubBlock?: boolean };
    record.__trusthubBlock = false;
    record.__trusthubUrl = raw;
    if (isVerifiedPosthogDestination(raw)) {
      const safe = sanitizeDestinationUrl(raw);
      if (!safe) record.__trusthubBlock = true;
      else record.__trusthubUrl = safe;
    }
    originalOpen.call(this, method, record.__trusthubUrl || raw, async ?? true, username ?? null, password ?? null);
  } as typeof xhrProto.open;
  xhrProto.send = function send(this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null): void {
    const record = this as XMLHttpRequest & { __trusthubUrl?: string; __trusthubBlock?: boolean };
    const url = record.__trusthubUrl || '';
    if (record.__trusthubBlock) {
      finishBlockedRequest(this);
      return;
    }
    if (!isVerifiedPosthogDestination(url)) {
      originalSend.call(this, body ?? null);
      return;
    }
    const safeUrl = sanitizeDestinationUrl(url);
    if (!safeUrl) {
      finishBlockedRequest(this);
      return;
    }
    const postBytes = async (payload: Uint8Array): Promise<void> => {
      const decoded = await plaintextFromBytes(payload);
      const replay = !decoded ? bytesLookLikeReplay(payload) : textLooksLikeReplay(decoded.text) || bytesLookLikeReplay(payload);
      if (!decoded || replay && sanitizeAnalyticsRequestBody(decoded.text) == null) {
        if (!replay) return;
        const packed = originalEncoded(payload);
        await originalFetch(safeUrl, {
          method: 'POST',
          body: packed.body,
          headers: {
            'content-type': packed.contentType,
            ...(packed.gzip ? { 'content-encoding': 'gzip' } : {}),
          },
          keepalive: true,
        });
        return;
      }
      const next = sanitizeAnalyticsRequestBody(decoded.text);
      if (next == null) return;
      const encoded = await encodePlaintext(next, decoded.kind);
      if (!encoded) return;
      await originalFetch(safeUrl, {
        method: 'POST',
        body: encoded.body,
        headers: {
          'content-type': encoded.contentType,
          ...(encoded.gzip ? { 'content-encoding': 'gzip' } : {}),
        },
        keepalive: true,
      });
    };
    if (typeof body === 'string') {
      const next = sanitizeAnalyticsRequestBody(body);
      if (next == null) {
        if (textLooksLikeReplay(body)) {
          originalSend.call(this, body);
          return;
        }
        finishBlockedRequest(this);
        return;
      }
      originalSend.call(this, next);
      return;
    }
    const bytes =
      body instanceof ArrayBuffer
        ? new Uint8Array(body)
        : ArrayBuffer.isView(body)
          ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
          : body instanceof Blob
            ? bytesFromParts(blobParts.get(body) || [], blobParts)
            : null;
    finishBlockedRequest(this);
    if (bytes) {
      void postBytes(bytes);
      return;
    }
    if (body instanceof Blob) {
      void body.arrayBuffer().then((buf) => postBytes(new Uint8Array(buf)));
    }
  } as typeof xhrProto.send;

  if (typeof navigator.sendBeacon === 'function') {
    const originalBeacon = navigator.sendBeacon.bind(navigator);
    const deliver = async (safeUrl: string, bytes: Uint8Array): Promise<void> => {
      const decoded = await plaintextFromBytes(bytes);
      const replay = decoded ? textLooksLikeReplay(decoded.text) : bytesLookLikeReplay(bytes);
      if (!decoded || !sanitizeAnalyticsRequestBody(decoded.text)) {
        if (!replay) return;
        const packed = originalEncoded(bytes);
        await originalFetch(safeUrl, {
          method: 'POST',
          body: packed.body,
          headers: {
            'content-type': packed.contentType,
            ...(packed.gzip ? { 'content-encoding': 'gzip' } : {}),
          },
          keepalive: true,
        });
        return;
      }
      const next = sanitizeAnalyticsRequestBody(decoded.text);
      if (next == null) return;
      const encoded = await encodePlaintext(next, decoded.kind);
      if (!encoded) return;
      const payload =
        typeof encoded.body === 'string' ? encoded.body : new nativeBlob([encoded.body as BlobPart], { type: encoded.contentType });
      if (!originalBeacon(safeUrl, payload)) {
        await originalFetch(safeUrl, {
          method: 'POST',
          body: encoded.body,
          headers: { 'content-type': encoded.contentType },
          keepalive: true,
        });
      }
    };
    navigator.sendBeacon = (url: string | URL, data?: BodyInit | null): boolean => {
      const target = String(url);
      if (!isVerifiedPosthogDestination(target)) return originalBeacon(url, data);
      const safeUrl = sanitizeDestinationUrl(target);
      if (!safeUrl) return true;
      if (data == null) return originalBeacon(safeUrl);
      if (typeof data === 'string') {
        void deliver(safeUrl, new TextEncoder().encode(data));
        return true;
      }
      if (data instanceof URLSearchParams) {
        void deliver(safeUrl, new TextEncoder().encode(data.toString()));
        return true;
      }
      if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        void deliver(safeUrl, bytes);
        return true;
      }
      if (data instanceof Blob) {
        const recorded = blobParts.get(data);
        const bytes = recorded ? bytesFromParts(recorded, blobParts) : null;
        if (bytes) {
          void deliver(safeUrl, bytes);
          return true;
        }
        void data.arrayBuffer().then((buf) => deliver(safeUrl, new Uint8Array(buf)));
        return true;
      }
      return true;
    };
  }
}

/* Contractor-specific helpers kept from the previous module. */

export const FREE_TEXT_QUERY_KEYS = [
  'q',
  'query',
  'question',
  'search',
  'term',
  'terms',
  'text',
  'keyword',
  'keywords',
  'prompt',
  'message',
  'note',
  'notes',
  'body',
  'name',
] as const;

export function safeSlug(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const slug = value.trim();
  return /^[a-z0-9][a-z0-9-]{0,120}$/i.test(slug) ? slug : undefined;
}
