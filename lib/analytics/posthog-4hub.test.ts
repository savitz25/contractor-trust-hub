/**
 * POSTHOG-4HUB-001 unit tests: default-off latch, environment and host gate,
 * GPC/DNT, opt-out (12-month expiry, other tabs, storage failure), URL and
 * person-property sanitization, $identify rules, excluded routes, private
 * route names, and hub/environment tags on every event.
 * Hub-specific inputs come from ./posthog-4hub.cases.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import {
  isPosthogExcludedPath,
  posthogDisabledReason,
  resetRuntimeAnalyticsEnvironmentForTests,
  setRuntimeAnalyticsEnvironment,
  shouldEnablePosthog,
} from './environment';
import {
  ANALYTICS_CANONICAL_HOST,
  ANALYTICS_HUB,
  ANALYTICS_IDENTIFY_ALLOWED,
  ANALYTICS_SESSION_REPLAY,
  analyticsPrivateRouteName,
} from './hub-config';
import { POSTHOG_INIT_CONFIG, posthogBeforeSend } from './posthog-browser';
import { sanitizeCaptureResult } from './privacy';
import {
  ANALYTICS_OPT_OUT_STORAGE_KEY,
  ANALYTICS_OPT_OUT_TTL_MS,
  analyticsOptOutBlocks,
  clearAnalyticsOptOut,
  clearPosthogBrowserStorage,
  readAnalyticsOptOut,
  resetAnalyticsOptOutForTests,
  setAnalyticsOptOut,
  subscribeAnalyticsOptOut,
} from './privacy-choices';
import { EXCLUDED_ROUTE_CASES, PRIVATE_ROUTE_CASES } from './posthog-4hub.cases';

const UUID = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
const ANON = '0192f7e2-1c3b-7a4d-9e5f-6a7b8c9d0e1f';
const EMAIL = 'pat.example@example.com';
const SECRET = 'MARK_private_question_text';

class MemoryStorage {
  private map = new Map<string, string>();
  failRead = false;
  failWrite = false;
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    if (this.failRead) throw new Error('storage blocked');
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrite) throw new Error('quota');
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    if (this.failWrite) throw new Error('storage blocked');
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

type FakeWindow = EventTarget & {
  location: { hostname: string; host: string; pathname: string; href: string };
  localStorage: MemoryStorage;
  sessionStorage: MemoryStorage;
};

let win: FakeWindow;
let cookies: Map<string, string>;
let nav: { webdriver: boolean; doNotTrack: string | null; globalPrivacyControl?: boolean; cookieEnabled: boolean };
const savedEnv = { ...process.env };

function setGlobal(key: string, value: unknown): void {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

function visit(hostname: string, pathname = '/'): void {
  win.location.hostname = hostname;
  win.location.host = hostname;
  win.location.pathname = pathname;
  win.location.href = `https://${hostname}${pathname}`;
}

function enableEverything(): void {
  process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION = 'enabled';
  process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_synthetic_4hub_test_key';
  process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://us.i.posthog.com';
  setRuntimeAnalyticsEnvironment('production');
  visit(ANALYTICS_CANONICAL_HOST, '/');
}

beforeEach(() => {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('NEXT_PUBLIC_POSTHOG') || key === 'VERCEL_ENV' || key === 'NEXT_PUBLIC_VERCEL_ENV') {
      delete process.env[key];
    }
  }
  resetRuntimeAnalyticsEnvironmentForTests();
  resetAnalyticsOptOutForTests();
  win = Object.assign(new EventTarget(), {
    location: { hostname: '', host: '', pathname: '/', href: '' },
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
  });
  cookies = new Map();
  nav = { webdriver: false, doNotTrack: null, cookieEnabled: true };
  setGlobal('window', win);
  setGlobal('navigator', nav);
  setGlobal('document', {
    get cookie() {
      return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    set cookie(value: string) {
      const [pair, ...attrs] = value.split(';');
      const [name, ...rest] = (pair || '').split('=');
      const expired = attrs.some((attr) => /expires=Thu, 01 Jan 1970/i.test(attr));
      if (!name) return;
      if (expired) cookies.delete(name.trim());
      else cookies.set(name.trim(), rest.join('='));
    },
  });
  visit(ANALYTICS_CANONICAL_HOST, '/');
});

afterEach(() => {
  resetAnalyticsOptOutForTests();
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, savedEnv);
});

test('default off: no activation latch means no analytics even with a key and host', () => {
  process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_synthetic_4hub_test_key';
  process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://us.i.posthog.com';
  setRuntimeAnalyticsEnvironment('production');
  assert.equal(posthogDisabledReason(), 'activation_off');
  for (const value of ['', ' ', 'true', '1', 'yes', 'ENABLED', 'Enabled', ' enabled', 'enabled ', 'on']) {
    process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION = value;
    assert.equal(shouldEnablePosthog(), false, JSON.stringify(value));
  }
  process.env.NEXT_PUBLIC_POSTHOG_ACTIVATION = 'enabled';
  assert.equal(shouldEnablePosthog(), true);
});

test('missing key or host keeps analytics off; there is no default host', () => {
  enableEverything();
  delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  assert.equal(posthogDisabledReason(), 'missing_key');
  process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_synthetic_4hub_test_key';
  delete process.env.NEXT_PUBLIC_POSTHOG_HOST;
  assert.equal(posthogDisabledReason(), 'missing_host');
  process.env.NEXT_PUBLIC_POSTHOG_HOST = 'http://us.i.posthog.com';
  assert.equal(posthogDisabledReason(), 'missing_host');
  process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_old_name_must_not_enable';
  delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://us.i.posthog.com';
  assert.equal(posthogDisabledReason(), 'missing_key');
});

test('only Production on the canonical www host collects', () => {
  enableEverything();
  for (const env of ['preview', 'development', undefined, 'staging']) {
    resetRuntimeAnalyticsEnvironmentForTests();
    setRuntimeAnalyticsEnvironment(env);
    assert.equal(posthogDisabledReason(), 'not_production', String(env));
  }
  setRuntimeAnalyticsEnvironment('production');
  const apex = ANALYTICS_CANONICAL_HOST.replace(/^www\./, '');
  for (const host of ['localhost', '127.0.0.1', apex, `${ANALYTICS_HUB}-trust-hub-git-main.vercel.app`, `preview.${apex}`]) {
    visit(host);
    assert.equal(posthogDisabledReason(), 'not_canonical_host', host);
  }
  visit(ANALYTICS_CANONICAL_HOST);
  assert.equal(posthogDisabledReason(), null);
  process.env.NEXT_PUBLIC_POSTHOG_DEBUG = '1';
  resetRuntimeAnalyticsEnvironmentForTests();
  setRuntimeAnalyticsEnvironment('development');
  assert.equal(posthogDisabledReason(), 'not_production', 'NEXT_PUBLIC_POSTHOG_DEBUG must not bypass the gate');
});

test('automated browsers send nothing', () => {
  enableEverything();
  nav.webdriver = true;
  assert.equal(posthogDisabledReason(), 'automated_browser');
  nav.webdriver = false;
  for (const ua of ['Mozilla/5.0 HeadlessChrome/131.0', 'Googlebot/2.1', 'Mozilla/5.0 Playwright']) {
    (nav as { userAgent?: string }).userAgent = ua;
    assert.equal(posthogDisabledReason(), 'automated_browser', ua);
  }
});

test('GPC and DNT keep analytics off, with no override', () => {
  enableEverything();
  nav.globalPrivacyControl = true;
  assert.equal(posthogDisabledReason(), 'privacy_signal');
  delete nav.globalPrivacyControl;
  for (const value of ['1', 'yes']) {
    nav.doNotTrack = value;
    assert.equal(posthogDisabledReason(), 'privacy_signal', value);
  }
  nav.doNotTrack = '0';
  assert.equal(posthogDisabledReason(), null);
  nav.doNotTrack = '1';
  assert.equal(posthogBeforeSend({ event: '$pageview', properties: {} } as never), null);
});

test('opt-out stops collection, is stored per hub, and expires after 12 months', () => {
  enableEverything();
  const now = Date.now();
  assert.equal(setAnalyticsOptOut(now), true);
  assert.equal(readAnalyticsOptOut(now), 'opted_out');
  assert.equal(posthogDisabledReason(), 'opted_out');
  const raw = win.localStorage.getItem(ANALYTICS_OPT_OUT_STORAGE_KEY);
  assert.ok(raw && raw.includes(`"hub":"${ANALYTICS_HUB}"`));
  assert.ok(ANALYTICS_OPT_OUT_STORAGE_KEY.endsWith(`_${ANALYTICS_HUB}`));
  assert.equal(posthogBeforeSend({ event: '$pageview', properties: {} } as never), null);

  resetAnalyticsOptOutForTests();
  const justBefore = now + ANALYTICS_OPT_OUT_TTL_MS - 60_000;
  assert.equal(readAnalyticsOptOut(justBefore), 'opted_out');
  const afterYear = now + ANALYTICS_OPT_OUT_TTL_MS + 1;
  assert.equal(readAnalyticsOptOut(afterYear), 'not_opted_out');
  assert.equal(win.localStorage.getItem(ANALYTICS_OPT_OUT_STORAGE_KEY), null);
  assert.ok(ANALYTICS_OPT_OUT_TTL_MS >= 365 * 24 * 60 * 60 * 1000);

  setAnalyticsOptOut();
  assert.equal(clearAnalyticsOptOut(), true);
  assert.equal(analyticsOptOutBlocks(), false);
});

test('opt-out in another tab reaches this tab through the storage event', () => {
  enableEverything();
  const seen: string[] = [];
  const stop = subscribeAnalyticsOptOut((state) => seen.push(state));
  // Another tab writes the record; this tab only sees the storage event.
  win.localStorage.setItem(ANALYTICS_OPT_OUT_STORAGE_KEY, JSON.stringify({ v: 1, hub: ANALYTICS_HUB, at: Date.now() }));
  const event = new Event('storage') as Event & { key: string };
  Object.defineProperty(event, 'key', { value: ANALYTICS_OPT_OUT_STORAGE_KEY });
  win.dispatchEvent(event);
  stop();
  assert.deepEqual(seen, ['opted_out']);
  assert.equal(shouldEnablePosthog(), false);
});

test('storage failure keeps analytics off', () => {
  enableEverything();
  win.localStorage.failRead = true;
  assert.equal(readAnalyticsOptOut(), 'unknown');
  assert.equal(posthogDisabledReason(), 'opted_out');
  win.localStorage.failRead = false;
  win.localStorage.failWrite = true;
  assert.equal(setAnalyticsOptOut(), false, 'a failed save is reported');
  assert.equal(shouldEnablePosthog(), false, 'the opt-out still holds for this page');
});

test('opting out clears PostHog storage and cookies', () => {
  win.localStorage.setItem('ph_phc_x_posthog', '{"distinct_id":"abc"}');
  win.localStorage.setItem('__ph_opt_in_out_phc_x', '1');
  win.localStorage.setItem('unrelated', 'keep');
  win.sessionStorage.setItem('ph_phc_x_window_id', 'w');
  cookies.set('ph_phc_x_posthog', 'abc');
  cookies.set('other', 'keep');
  clearPosthogBrowserStorage();
  assert.equal(win.localStorage.getItem('ph_phc_x_posthog'), null);
  assert.equal(win.localStorage.getItem('__ph_opt_in_out_phc_x'), null);
  assert.equal(win.localStorage.getItem('unrelated'), 'keep');
  assert.equal(win.sessionStorage.getItem('ph_phc_x_window_id'), null);
  assert.equal(cookies.has('ph_phc_x_posthog'), false);
  assert.equal(cookies.get('other'), 'keep');
});

const BASE = `https://${ANALYTICS_CANONICAL_HOST}`;
const DIRTY = `${BASE}/search?utm_source=news&utm_medium=email&utm_campaign=jan&utm_term=MARK_term&gclid=MARK_gclid&q=${SECRET}&email=${encodeURIComponent(EMAIL)}&next=${encodeURIComponent(`/x?token=MARK_token&q=${SECRET}`)}#MARK_fragment`;
const MARKERS = ['MARK_term', 'MARK_gclid', SECRET, EMAIL, 'pat.example%40', 'MARK_token', 'MARK_fragment', 'utm_term', 'gclid'];

function assertClean(value: unknown, label: string): void {
  const json = JSON.stringify(value);
  for (const marker of MARKERS) assert.equal(json.includes(marker), false, `${label} still has ${marker}`);
}

test('URL sanitization covers event, person, autocapture, and heatmap properties', () => {
  const event = sanitizeCaptureResult({
    event: '$pageview',
    properties: {
      token: 'phc_synthetic',
      distinct_id: ANON,
      $current_url: DIRTY,
      $referrer: `https://www.google.com/search?q=${SECRET}`,
      $initial_current_url: DIRTY,
      $session_entry_url: DIRTY,
      $pathname: `/search?q=${SECRET}#MARK_fragment`,
      $initial_pathname: `/search?q=${SECRET}`,
      $initial_gclid: 'MARK_gclid',
      $session_entry_utm_term: 'MARK_term',
      utm_term: 'MARK_term',
      ph_keyword: SECRET,
      $search_engine: 'google',
      $elements_chain: `a:attr__href="${DIRTY}"text="${SECRET}"`,
      $el_text: SECRET,
      $heatmap_data: { [DIRTY]: [{ x: 1 }] },
      $set: { $current_url: DIRTY, email: EMAIL, name: 'Pat Example', $initial_referrer: DIRTY },
      $set_once: { $initial_current_url: DIRTY, $initial_utm_term: 'MARK_term', phone: '555-0100' },
    },
  });
  assert.ok(event);
  assertClean(event, 'pageview');
  assert.equal(event.properties.$current_url, `${BASE}/search?utm_source=news&utm_medium=email&utm_campaign=jan`);
  assert.equal(event.properties.$pathname, '/search');
  assert.equal(event.properties.hub, ANALYTICS_HUB);
  assert.equal(event.properties.token, 'phc_synthetic');
});

test('repeatedly encoded values and fragments are removed', () => {
  const twice = encodeURIComponent(encodeURIComponent(`?email=${EMAIL}&q=${SECRET}`));
  const event = sanitizeCaptureResult({
    event: '$pageview',
    properties: { $current_url: `${BASE}/a?utm_source=${twice}&x=${twice}#${twice}` },
  });
  assertClean(event, 'encoded');
  assert.equal(event?.properties.$current_url, `${BASE}/a`);
});

test('private account pages send a generic route name', () => {
  for (const [input, expected] of PRIVATE_ROUTE_CASES) {
    assert.equal(analyticsPrivateRouteName(input), expected, input);
    const event = sanitizeCaptureResult({ event: '$pageview', properties: { $current_url: `${BASE}${input}`, $pathname: input } });
    assert.equal(event?.properties.$pathname, expected, input);
    assert.equal(event?.properties.$current_url, `${BASE}${expected}`, input);
  }
});

test('admin, sign-in callback, password-reset, and handoff routes are never collected', () => {
  enableEverything();
  for (const path of [...EXCLUDED_ROUTE_CASES, '/admin', '/admin/users', '/auth/callback', '/auth/confirm']) {
    assert.equal(isPosthogExcludedPath(path), true, path);
    visit(ANALYTICS_CANONICAL_HOST, path);
    assert.equal(posthogBeforeSend({ event: '$pageview', properties: {} } as never), null, path);
  }
  visit(ANALYTICS_CANONICAL_HOST, '/');
  assert.equal(isPosthogExcludedPath('/'), false);
});

test('$identify: email or invalid identifiers drop the event', () => {
  enableEverything();
  const bad = [
    { distinct_id: EMAIL },
    { distinct_id: UUID, $anon_distinct_id: EMAIL },
    { distinct_id: UUID, $anon_distinct_id: 'device-123' },
    { distinct_id: 'user_12345' },
    { distinct_id: UUID, $set: { email: EMAIL } },
  ];
  for (const properties of bad) {
    assert.equal(posthogBeforeSend({ event: '$identify', properties } as never), null, JSON.stringify(properties));
  }
  const good = posthogBeforeSend({
    event: '$identify',
    properties: { distinct_id: UUID, $anon_distinct_id: ANON, $set: { hub: ANALYTICS_HUB, plan: 'x' }, $set_once: { a: 1 }, extra: 'x' },
  } as never);
  if (!ANALYTICS_IDENTIFY_ALLOWED) {
    assert.equal(good, null, 'anonymous-only hub drops every $identify');
    return;
  }
  assert.ok(good);
  const props = good.properties as Record<string, unknown>;
  assert.deepEqual(props.$set, { hub: ANALYTICS_HUB });
  assert.deepEqual(props.$set_once, {});
  assert.equal(props.extra, undefined);
  assert.equal(props.hub, ANALYTICS_HUB);
  assert.equal(props.environment, 'production');
});

test('every event is stamped with hub and environment=production', () => {
  enableEverything();
  const names = ['$pageview', '$pageleave', '$set', '$set_once', '$autocapture', 'search_submitted'];
  for (const name of names) {
    const out = posthogBeforeSend({ event: name, properties: { hub: 'other', environment: 'preview' } } as never);
    assert.ok(out, name);
    assert.equal(out.properties.hub, ANALYTICS_HUB, name);
    assert.equal(out.properties.environment, 'production', name);
  }
  const group = posthogBeforeSend({
    event: '$groupidentify',
    properties: { $group_type: 'company', $group_key: 'acme', $group_set: { email: EMAIL } },
  } as never);
  assert.ok(group);
  assert.equal(group.properties.hub, ANALYTICS_HUB);
  assert.deepEqual(group.properties.$group_set, {});
  assert.equal(posthogBeforeSend({ event: '$groupidentify', properties: { $group_type: 'company', $group_key: EMAIL } } as never), null);
  for (const name of ['$create_alias', '$merge_dangerously']) {
    assert.equal(posthogBeforeSend({ event: name, properties: { alias: UUID } } as never), null, name);
  }
});

test('custom events keep only allowlisted properties', () => {
  enableEverything();
  const out = posthogBeforeSend({
    event: 'search_submitted',
    properties: {
      token: 'phc_synthetic',
      distinct_id: ANON,
      surface: 'hero',
      state: 'FL',
      zip: '33101',
      zip_code: '33101',
      address: '1 Main St',
      condition: 'diabetes',
      income: 90000,
      note: SECRET,
      nonce: 'MARK_nonce',
      free_text: `hello ${SECRET}`,
    },
  } as never);
  assert.ok(out);
  const props = out.properties as Record<string, unknown>;
  assert.equal(props.surface, 'hero');
  assert.equal(props.state, 'FL');
  for (const key of ['zip', 'zip_code', 'address', 'condition', 'income', 'note', 'nonce', 'free_text']) {
    assert.equal(props[key], undefined, key);
  }
  assert.equal(props.token, 'phc_synthetic');
});

test('SDK config: campaign params never saved; heatmaps, surveys, dead clicks, exceptions off', () => {
  assert.equal(POSTHOG_INIT_CONFIG.save_campaign_params, false);
  assert.deepEqual([...POSTHOG_INIT_CONFIG.custom_campaign_params], []);
  assert.equal(POSTHOG_INIT_CONFIG.capture_heatmaps, false);
  assert.equal(POSTHOG_INIT_CONFIG.enable_heatmaps, false);
  assert.equal(POSTHOG_INIT_CONFIG.disable_surveys, true);
  assert.equal(POSTHOG_INIT_CONFIG.capture_dead_clicks, false);
  assert.equal(POSTHOG_INIT_CONFIG.capture_exceptions, false);
  assert.equal(POSTHOG_INIT_CONFIG.mask_all_text, true);
  assert.equal(POSTHOG_INIT_CONFIG.disable_session_recording, !ANALYTICS_SESSION_REPLAY);
  assert.equal(POSTHOG_INIT_CONFIG.session_recording.maskTextSelector, '*');
  assert.equal(POSTHOG_INIT_CONFIG.session_recording.maskAllInputs, true);
});

test('value-bearing SDK fields never leave the browser', () => {
  for (const event of ['$pageview', '$autocapture', '$pageleave']) {
    const out = sanitizeCaptureResult({
      event,
      properties: { token: 't', $input_value: 'MARK_input', $el_value: 'MARK_value', $el_input_value: 'MARK_el' },
    });
    const json = JSON.stringify(out);
    assert.equal(/MARK_/.test(json), false, `${event}: ${json}`);
  }
});
