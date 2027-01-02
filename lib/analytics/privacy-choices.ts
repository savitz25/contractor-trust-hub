/**
 * Privacy choices: the visitor's analytics opt-out for this hub.
 *
 * - The opt-out is stored per hub under its own key and lasts 12 months.
 * - If browser storage cannot be read, analytics stays off (fail closed).
 * - If storage cannot be written, the opt-out still holds for this page and is
 *   broadcast to other open tabs of this hub.
 * - Other tabs learn about a change through the `storage` event and, where
 *   available, a BroadcastChannel.
 * - Clearing PostHog storage removes every `ph_` / `__ph` key and cookie.
 */
import { ANALYTICS_HUB } from './hub-config';

export const ANALYTICS_OPT_OUT_STORAGE_KEY = `trusthub_analytics_opt_out_${ANALYTICS_HUB}`;
export const ANALYTICS_OPT_OUT_CHANNEL = `trusthub-analytics-${ANALYTICS_HUB}`;
/** 12 months. */
export const ANALYTICS_OPT_OUT_TTL_MS = 365 * 24 * 60 * 60 * 1000;

export type AnalyticsOptOutState = 'opted_out' | 'not_opted_out' | 'unknown';

type OptOutRecord = { v: 1; hub: string; at: number };

let pageOptOut = false;

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage;
}

function parseRecord(raw: string | null): OptOutRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OptOutRecord>;
    if (parsed && parsed.v === 1 && typeof parsed.at === 'number' && Number.isFinite(parsed.at)) {
      return { v: 1, hub: String(parsed.hub ?? ''), at: parsed.at };
    }
  } catch {
    /* fall through */
  }
  // An unreadable value is still an opt-out. Keep it for the full 12 months from now.
  return { v: 1, hub: ANALYTICS_HUB, at: Date.now() };
}

/** Current opt-out state. `unknown` means storage could not be read; callers treat it as off. */
export function readAnalyticsOptOut(now: number = Date.now()): AnalyticsOptOutState {
  if (pageOptOut) return 'opted_out';
  if (typeof window === 'undefined') return 'not_opted_out';
  let raw: string | null;
  try {
    const store = storage();
    if (!store) return 'unknown';
    raw = store.getItem(ANALYTICS_OPT_OUT_STORAGE_KEY);
  } catch {
    return 'unknown';
  }
  const record = parseRecord(raw);
  if (!record) return 'not_opted_out';
  if (now - record.at >= ANALYTICS_OPT_OUT_TTL_MS || record.at > now + ANALYTICS_OPT_OUT_TTL_MS) {
    try {
      storage()?.removeItem(ANALYTICS_OPT_OUT_STORAGE_KEY);
    } catch {
      return 'unknown';
    }
    return 'not_opted_out';
  }
  return 'opted_out';
}

/** True when analytics must stay off because of an opt-out or unreadable storage. */
export function analyticsOptOutBlocks(): boolean {
  return readAnalyticsOptOut() !== 'not_opted_out';
}

/** When the stored opt-out ends, or null when there is none. */
export function analyticsOptOutExpiresAt(): Date | null {
  try {
    const record = parseRecord(storage()?.getItem(ANALYTICS_OPT_OUT_STORAGE_KEY) ?? null);
    return record ? new Date(record.at + ANALYTICS_OPT_OUT_TTL_MS) : null;
  } catch {
    return null;
  }
}

function clearStoreKeys(store: Storage | null | undefined): void {
  if (!store) return;
  const keys: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (key && (key.startsWith('ph_') || key.startsWith('__ph'))) keys.push(key);
  }
  for (const key of keys) store.removeItem(key);
}

function cookieDomains(): string[] {
  const host = window.location.hostname;
  const parts = host.split('.');
  const out = new Set<string>(['', host]);
  for (let i = 0; i < parts.length - 1; i += 1) out.add(`.${parts.slice(i).join('.')}`);
  return [...out];
}

/** Remove PostHog localStorage, sessionStorage, and cookies for this site. */
export function clearPosthogBrowserStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    clearStoreKeys(window.localStorage);
  } catch {
    /* storage blocked */
  }
  try {
    clearStoreKeys(window.sessionStorage);
  } catch {
    /* storage blocked */
  }
  try {
    const names = document.cookie
      .split(';')
      .map((part) => part.split('=')[0]?.trim() || '')
      .filter((name) => name.startsWith('ph_') || name.startsWith('__ph'));
    for (const name of names) {
      for (const domain of cookieDomains()) {
        const scope = domain ? `; domain=${domain}` : '';
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${scope}; SameSite=Lax`;
      }
    }
  } catch {
    /* cookies blocked */
  }
}

type Listener = (state: AnalyticsOptOutState) => void;
const listeners = new Set<Listener>();
let channel: BroadcastChannel | null = null;
let subscribed = false;

function notify(): void {
  const state = readAnalyticsOptOut();
  for (const listener of listeners) {
    try {
      listener(state);
    } catch {
      /* a listener must not break the others */
    }
  }
}

function ensureSubscribed(): void {
  if (subscribed || typeof window === 'undefined') return;
  subscribed = true;
  window.addEventListener('storage', (event) => {
    if (event.key === ANALYTICS_OPT_OUT_STORAGE_KEY || event.key === null) notify();
  });
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(ANALYTICS_OPT_OUT_CHANNEL);
      channel.onmessage = (event: MessageEvent) => {
        if (event.data === 'opt_out') pageOptOut = true;
        if (event.data === 'opt_in') pageOptOut = false;
        notify();
      };
    }
  } catch {
    channel = null;
  }
}

/** Called for opt-out changes in this tab and in other tabs of this hub. */
export function subscribeAnalyticsOptOut(listener: Listener): () => void {
  ensureSubscribed();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Opt out now. Returns true when the choice was saved for 12 months.
 * When storage fails the opt-out still holds for this page and is broadcast.
 */
export function setAnalyticsOptOut(now: number = Date.now()): boolean {
  pageOptOut = true;
  let saved = false;
  try {
    const record: OptOutRecord = { v: 1, hub: ANALYTICS_HUB, at: now };
    storage()?.setItem(ANALYTICS_OPT_OUT_STORAGE_KEY, JSON.stringify(record));
    saved = storage()?.getItem(ANALYTICS_OPT_OUT_STORAGE_KEY) != null;
  } catch {
    saved = false;
  }
  clearPosthogBrowserStorage();
  ensureSubscribed();
  try {
    channel?.postMessage('opt_out');
  } catch {
    /* no channel */
  }
  notify();
  return saved;
}

/** Remove the opt-out. Analytics can resume on the next page load. */
export function clearAnalyticsOptOut(): boolean {
  let cleared = false;
  try {
    storage()?.removeItem(ANALYTICS_OPT_OUT_STORAGE_KEY);
    cleared = true;
  } catch {
    cleared = false;
  }
  if (cleared) pageOptOut = false;
  ensureSubscribed();
  try {
    if (cleared) channel?.postMessage('opt_in');
  } catch {
    /* no channel */
  }
  notify();
  return cleared;
}

export function resetAnalyticsOptOutForTests(): void {
  pageOptOut = false;
  listeners.clear();
  try {
    channel?.close();
  } catch {
    /* ignore */
  }
  channel = null;
  subscribed = false;
}
