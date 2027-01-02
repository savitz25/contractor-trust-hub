// POSTHOG-4HUB-001 real-SDK browser test.
// Bundles this hub's analytics modules with real posthog-js, loads them in
// Chromium on the hub's canonical host (served locally by request
// interception), and records every request to a synthetic collector.
// Offline only: the key is synthetic, the collector host is .invalid, and every
// other outbound request is aborted. No PostHog project is contacted.
//
// Usage: node scripts/posthog-4hub-001-sdk-browser.cjs
// Env:   CHROMIUM_PATH (optional) - a Chromium binary when Playwright's own is not installed.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const repoRoot = path.resolve(__dirname, '..');
const webRoot = fs.existsSync(path.join(repoRoot, 'apps/web/src/lib/analytics/environment.ts'))
  ? path.join(repoRoot, 'apps/web')
  : repoRoot;
const srcRoot = fs.existsSync(path.join(webRoot, 'src/lib/analytics')) ? path.join(webRoot, 'src') : webRoot;
const dir = path.join(srcRoot, 'lib/analytics');
const modulesDir = [path.join(webRoot, 'node_modules'), path.join(repoRoot, 'node_modules')].find((p) =>
  fs.existsSync(path.join(p, 'posthog-js')),
);
if (!modulesDir) {
  console.error('posthog-js is not installed');
  process.exit(1);
}
const EXTRA_MODULE_PATHS = (process.env.POSTHOG_4HUB_MODULE_PATHS || '').split(path.delimiter).filter(Boolean);
// Optional extra lookup paths (for a checkout without Playwright installed locally).
const req = (name) => require(require.resolve(name, { paths: [webRoot, repoRoot, ...EXTRA_MODULE_PATHS] }));
const esbuild = req('esbuild');
const { chromium } = req('playwright');

const hubConfig = fs.readFileSync(path.join(dir, 'hub-config.ts'), 'utf8');
const HUB = /ANALYTICS_HUB = ["']([a-z]+)["']/.exec(hubConfig)[1];
const HOST = /ANALYTICS_CANONICAL_HOST = ["']([^"']+)["']/.exec(hubConfig)[1];
const IDENTIFY = /ANALYTICS_IDENTIFY_ALLOWED = true/.test(hubConfig);
const KEY = 'phc_POSTHOG_4HUB_001_SYNTHETIC_OFFLINE_ONLY';
const COLLECTOR = 'https://collector.invalid';
const UUID = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
const EMAIL = 'pat.example@example.com';
const SECRET = 'MARKQ_private_question';
const MARKERS = [SECRET, EMAIL, 'pat.example%40', 'MARK_fragment', 'MARK_term', 'MARK_gclid', 'MARK_token', 'utm_term', 'gclid', 'Pat Example'];
const PAGE_QUERY = `?utm_source=news&utm_medium=email&utm_campaign=jan&utm_term=MARK_term&gclid=MARK_gclid&q=${SECRET}&email=${encodeURIComponent(EMAIL)}#MARK_fragment`;

const bundles = new Map();
async function bundle(defines) {
  const cacheKey = JSON.stringify(defines);
  if (bundles.has(cacheKey)) return bundles.get(cacheKey);
  const contents = [
    `import * as env from ${JSON.stringify(path.join(dir, 'environment.ts'))};`,
    `import * as privacy from ${JSON.stringify(path.join(dir, 'privacy.ts'))};`,
    `import * as choices from ${JSON.stringify(path.join(dir, 'privacy-choices.ts'))};`,
    `import * as client from ${JSON.stringify(path.join(dir, 'posthog-browser.ts'))};`,
    'window.qa = { env, privacy, choices, client };',
  ].join('\n');
  const define = { 'process.env.NODE_ENV': '"production"' };
  for (const [name, value] of Object.entries(defines)) {
    define[`process.env.${name}`] = value === undefined ? 'undefined' : JSON.stringify(value);
  }
  const built = await esbuild.build({
    stdin: { contents, resolveDir: webRoot, loader: 'ts' },
    nodePaths: [modulesDir],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    logLevel: 'silent',
    define,
  });
  const text = built.outputFiles[0].text;
  bundles.set(cacheKey, text);
  return text;
}

function decodeBody(buffer) {
  if (!buffer || buffer.length === 0) return null;
  let bytes = buffer;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = zlib.gunzipSync(bytes);
  let text = bytes.toString('utf8');
  if (text.startsWith('data=')) text = Buffer.from(decodeURIComponent(text.slice(5)), 'base64').toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function eventsIn(body) {
  if (!body || typeof body !== 'object') return [];
  if (Array.isArray(body)) return body.flatMap(eventsIn);
  if (typeof body.event === 'string') return [body];
  return [body.batch, body.events, body.data].filter(Array.isArray).flatMap(eventsIn);
}

const ENABLED = {
  NEXT_PUBLIC_POSTHOG_ACTIVATION: 'enabled',
  NEXT_PUBLIC_POSTHOG_KEY: KEY,
  NEXT_PUBLIC_POSTHOG_HOST: COLLECTOR,
  NEXT_PUBLIC_VERCEL_ENV: 'production',
  VERCEL_ENV: 'production',
};

async function openPage(browser, { defines = ENABLED, host = HOST, pathname = '/', init = [], context } = {}) {
  // A normal desktop Chrome user agent: headless Chromium's default UA trips posthog-js's own bot filter.
  const ctx =
    context ||
    (await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    }));
  const requests = ctx.__requests || [];
  ctx.__requests = requests;
  const script = await bundle(defines);
  if (!ctx.__routed) {
    ctx.__routed = true;
    await ctx.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === COLLECTOR) {
        requests.push({ url: url.href, body: decodeBody(route.request().postDataBuffer()) });
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":1}' });
      }
      if (url.pathname === '/__qa.js') return route.fulfill({ status: 200, contentType: 'text/javascript', body: ctx.__script });
      if (url.host === ctx.__host) {
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: `<!doctype html><html><head><title>Search ${SECRET}</title><script src="/__qa.js"></script></head><body><a id="link" href="/search?q=${SECRET}&token=MARK_token">Results for ${SECRET}</a><button id="btn">Save</button></body></html>`,
        });
      }
      return route.abort();
    });
  }
  ctx.__script = script;
  ctx.__host = host;
  const page = await ctx.newPage();
  await page.addInitScript({ content: HUMAN_BASELINE });
  for (const fn of init) await page.addInitScript(fn);
  await page.goto(`https://${host}${pathname}${PAGE_QUERY}`);
  await page.waitForFunction(() => Boolean(window.qa));
  return { ctx, page, requests };
}

async function boot(page) {
  return page.evaluate(async () => {
    window.qa.env.setRuntimeAnalyticsEnvironment('production');
    window.qa.client.watchPosthogOptOut();
    const ph = await window.qa.client.getPosthogBrowser();
    return { loaded: Boolean(ph), reason: window.qa.env.posthogDisabledReason() };
  });
}

async function storageState(page) {
  return page.evaluate(() => ({
    ls: Object.keys(localStorage).filter((k) => k.startsWith('ph_') || k.startsWith('__ph')),
    ss: Object.keys(sessionStorage).filter((k) => k.startsWith('ph_') || k.startsWith('__ph')),
    cookies: document.cookie.split(';').map((c) => c.trim()).filter((c) => c.startsWith('ph_')),
  }));
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A human visitor baseline. Playwright's headless shell (used in CI) reports navigator.webdriver = true
// and a "HeadlessChrome" brand in navigator.userAgentData even when the user agent is overridden.
// Our gate and posthog-js's own bot filter (correctly) treat that as automated, so the enabled-path
// scenarios present a normal desktop Chrome. The automated-browser scenario still sets webdriver = true.
const HUMAN_BASELINE = [
  "Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });",
  'if (navigator.userAgentData) {',
  "  const brands = [{ brand: 'Google Chrome', version: '131' }, { brand: 'Chromium', version: '131' }, { brand: 'Not_A Brand', version: '24' }];",
  "  const data = { brands, mobile: false, platform: 'Windows', getHighEntropyValues: async () => ({ brands, mobile: false, platform: 'Windows' }), toJSON: () => ({ brands, mobile: false, platform: 'Windows' }) };",
  "  Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => data, configurable: true });",
  '}',
].join('\n');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'ok' : 'not ok'} - ${name}${ok ? '' : ` ${JSON.stringify(detail)}`}`);
}

async function exerciseAll(page) {
  await page.evaluate(
    async ({ UUID, EMAIL, SECRET, IDENTIFY }) => {
      const ph = await window.qa.client.getPosthogBrowser();
      ph.capture('$pageview', { $current_url: location.href, $pathname: location.pathname });
      ph.capture('search_submitted', { surface: 'hero', state: 'FL', query: SECRET, email: EMAIL, zip: '33101' });
      document.getElementById('link').addEventListener('click', (e) => e.preventDefault());
      document.getElementById('link').click();
      ph.setPersonProperties({ email: EMAIL, hub: 'x', name: 'Pat Example', plan: 'y' }, { phone: '555-0100', $initial_referrer: location.href });
      ph.group('company', 'acme', { name: 'Pat Example', email: EMAIL });
      if (IDENTIFY) {
        ph.identify(UUID, { hub: 'x', email: EMAIL });
        ph.reset();
        ph.identify(UUID, { hub: 'ignored' });
      }
      ph.capture('$pageleave', { $current_url: location.href });
    },
    { UUID, EMAIL, SECRET, IDENTIFY },
  );
  await wait(4500);
}

function assertCollected(label, requests) {
  if (process.env.POSTHOG_4HUB_DEBUG) {
    for (const r of requests) console.log('REQ', r.url, JSON.stringify(r.body).slice(0, 600));
  }
  const events = requests.flatMap((r) => eventsIn(r.body));
  const names = [...new Set(events.map((e) => e.event))].sort();
  check(`${label}: events were generated`, events.length > 0, { count: events.length });
  const json = JSON.stringify(requests);
  const leaked = MARKERS.filter((m) => json.includes(m));
  check(`${label}: no query, fragment, search text, email, or click id leaves the browser`, leaked.length === 0, { leaked });
  check(`${label}: safe utm_source/medium/campaign kept`, /utm_source=news/.test(json) && /utm_campaign=jan/.test(json), {});
  const unstamped = events.filter((e) => e.properties?.hub !== HUB || e.properties?.environment !== 'production');
  check(`${label}: every event has hub=${HUB} and environment=production`, unstamped.length === 0, {
    unstamped: unstamped.map((e) => e.event),
  });
  for (const required of ['$pageview', '$pageleave', 'search_submitted', '$set', '$groupidentify']) {
    check(`${label}: ${required} sent and stamped`, names.includes(required), { names });
  }
  const identifies = events.filter((e) => e.event === '$identify');
  // Email-shaped values only: a POSIX locale such as "en-US@posix" in $browser_language is not an email.
  const EMAIL_SHAPE = /[^\s@"]+@[^\s@"]+\.[a-z]{2,}/i;
  const atPaths = [];
  const walk = (value, at) => {
    if (typeof value === 'string') {
      if (EMAIL_SHAPE.test(value)) atPaths.push(`${at}=${value.slice(0, 120)}`);
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        if (EMAIL_SHAPE.test(k)) atPaths.push(`key:${at}.${k}`);
        walk(v, `${at}.${k}`);
      }
    }
  };
  identifies.forEach((e, i) => walk(e, `identify[${i}]`));
  check(`${label}: $identify with an email is dropped`, atPaths.length === 0 && !JSON.stringify(identifies).includes(EMAIL) && !/%40/i.test(JSON.stringify(identifies)), { atPaths });
  if (IDENTIFY) {
    const good = identifies.filter((e) => e.properties?.distinct_id === UUID);
    check(`${label}: $identify carries only the account UUID and hub`, good.length > 0 && good.every((e) => {
      const set = e.properties.$set || {};
      return Object.keys(set).every((k) => k === 'hub') && (e.properties.$set_once == null || Object.keys(e.properties.$set_once).length === 0);
    }), { good: good.length });
  } else {
    check(`${label}: anonymous hub sends no $identify`, identifies.length === 0, { identifies: identifies.length });
  }
  const custom = events.find((e) => e.event === 'search_submitted');
  check(`${label}: custom event keeps only allowlisted properties`, custom && custom.properties.surface === 'hero' && custom.properties.zip === undefined && custom.properties.query === undefined, {});
  return events;
}

async function expectSilent(browser, label, options) {
  const { ctx, page, requests } = await openPage(browser, options);
  const state = await boot(page);
  await page.evaluate(() => {
    window.qa.client.getPosthogBrowser().then((ph) => ph && ph.capture('search_submitted', { surface: 'x' }));
  });
  await wait(1500);
  const storage = await storageState(page);
  check(`${label}: zero PostHog requests`, requests.length === 0, { requests: requests.length, state });
  check(`${label}: no PostHog storage or cookies`, storage.ls.length + storage.ss.length + storage.cookies.length === 0, storage);
  await ctx.close();
  return state;
}

(async () => {
  const launch = { args: ['--disable-blink-features=AutomationControlled'] };
  if (process.env.CHROMIUM_PATH) launch.executablePath = process.env.CHROMIUM_PATH;
  const browser = await chromium.launch(launch);
  try {
    // Enabled path: events are generated, sanitized, and stamped by default.
    {
      const { ctx, page, requests } = await openPage(browser);
      const state = await boot(page);
      check('enabled: SDK loads on the canonical host in production', state.loaded, state);
      await exerciseAll(page);
      assertCollected('enabled', requests);
      const before = requests.length;
      await page.evaluate(() => {
        window.qa.choices.setAnalyticsOptOut();
        window.qa.client.shutdownPosthogForPrivacy();
      });
      await page.evaluate(() => {
        window.qa.client.getPosthogBrowser().then((ph) => ph && ph.capture('search_submitted', { surface: 'after_opt_out' }));
        document.getElementById('btn').click();
      });
      await wait(3500);
      const storage = await storageState(page);
      const afterOptOut = requests.slice(before).flatMap((r) => eventsIn(r.body));
      check('opt-out: no events after the opt-out', afterOptOut.length === 0, {
        extra: requests.slice(before).map((r) => r.url),
      });
      check('opt-out: PostHog storage and cookies cleared', storage.ls.length + storage.ss.length + storage.cookies.length === 0, storage);
      const saved = await page.evaluate(() => localStorage.getItem(window.qa.choices.ANALYTICS_OPT_OUT_STORAGE_KEY));
      check('opt-out: remembered in this browser', Boolean(saved), { saved });
      await ctx.close();
    }

    // A direct posthog.identify(email) by mistake: nothing carrying the email leaves.
    {
      const { ctx, page, requests } = await openPage(browser);
      await boot(page);
      await page.evaluate(async (EMAIL) => {
        const ph = await window.qa.client.getPosthogBrowser();
        ph.identify(EMAIL, { email: EMAIL });
        ph.capture('search_submitted', { surface: 'after_email_identify' });
      }, EMAIL);
      await wait(4500);
      const json = JSON.stringify(requests);
      check('identify(email): no request carries the email', !json.includes(EMAIL) && !json.includes('pat.example%40'), {
        urls: requests.map((r) => r.url),
      });
      await ctx.close();
    }

    // Sign-out: identity resets and hub tags are re-registered.
    {
      const { ctx, page, requests } = await openPage(browser);
      await boot(page);
      const ids = await page.evaluate(async (UUID) => {
        const ph = await window.qa.client.getPosthogBrowser();
        const before = ph.get_distinct_id();
        window.qa.client.resetPosthogIdentity();
        const after = ph.get_distinct_id();
        ph.capture('search_submitted', { surface: 'after_sign_out' });
        return { before, after, tags: { hub: ph.get_property('hub'), environment: ph.get_property('environment') } };
      }, UUID);
      await wait(4000);
      const events = requests.flatMap((r) => eventsIn(r.body)).filter((e) => e.properties?.surface === 'after_sign_out');
      check('sign-out: identity reset to a new anonymous id', ids.before !== ids.after, ids);
      check('sign-out: hub and environment re-registered', ids.tags.hub === HUB && ids.tags.environment === 'production', ids.tags);
      check('sign-out: next event is stamped', events.length === 1 && events[0].properties.hub === HUB, { n: events.length });
      await ctx.close();
    }

    // Opt-out in another tab stops this tab.
    {
      const first = await openPage(browser);
      await boot(first.page);
      const second = await openPage(browser, { context: first.ctx });
      await second.page.evaluate(() => window.qa.choices.setAnalyticsOptOut());
      await wait(500);
      const before = first.requests.length;
      await first.page.evaluate(() => {
        window.qa.client.getPosthogBrowser().then((ph) => ph && ph.capture('search_submitted', { surface: 'other_tab' }));
        const ph = window.qa.client.peekPosthogBrowser();
        if (ph) ph.capture('search_submitted', { surface: 'other_tab_direct' });
      });
      await wait(3500);
      const leaked = first.requests.slice(before).flatMap((r) => eventsIn(r.body)).filter((e) => /other_tab/.test(e.properties?.surface || ''));
      check('opt-out in another tab stops collection here', leaked.length === 0, { leaked: leaked.length });
      await first.ctx.close();
    }

    // Opt-out expires after 12 months.
    {
      const { ctx, page, requests } = await openPage(browser, {
        init: [
          (hub) => {
            localStorage.setItem(`trusthub_analytics_opt_out_${hub}`, JSON.stringify({ v: 1, hub, at: Date.now() - 366 * 86400000 }));
          },
        ].map((fn) => ({ content: `(${fn})(${JSON.stringify(HUB)})` })),
      });
      const state = await boot(page);
      await page.evaluate(async () => (await window.qa.client.getPosthogBrowser())?.capture('search_submitted', { surface: 'expired' }));
      await wait(4000);
      check('opt-out older than 12 months no longer blocks', state.loaded && requests.length > 0, { state, n: requests.length });
      await ctx.close();
    }
    {
      const state = await expectSilent(browser, 'opt-out 11 months old', {
        init: [{ content: `localStorage.setItem('trusthub_analytics_opt_out_${HUB}', JSON.stringify({ v: 1, hub: '${HUB}', at: Date.now() - 330 * 86400000 }))` }],
      });
      check('opt-out 11 months old: reason is opted_out', state.reason === 'opted_out', state);
    }

    // Client-side navigation onto an excluded route.
    {
      const { ctx, page, requests } = await openPage(browser);
      await boot(page);
      await wait(500);
      const before = requests.length;
      await page.evaluate(async () => {
        const ph = await window.qa.client.getPosthogBrowser();
        history.pushState({}, '', '/admin/users?email=x');
        ph.capture('$pageview', { $current_url: location.href });
        ph.capture('search_submitted', { surface: 'admin' });
        history.pushState({}, '', '/auth/callback?code=MARK_token');
        ph.capture('$pageview', { $current_url: location.href });
      });
      await wait(4000);
      check('excluded routes after client-side navigation send nothing', requests.length === before, {
        before,
        after: requests.length,
      });
      await ctx.close();
    }

    // Everything below must make zero PostHog requests and leave no PostHog storage.
    await expectSilent(browser, 'activation missing', { defines: { ...ENABLED, NEXT_PUBLIC_POSTHOG_ACTIVATION: undefined } });
    await expectSilent(browser, 'activation "true"', { defines: { ...ENABLED, NEXT_PUBLIC_POSTHOG_ACTIVATION: 'true' } });
    await expectSilent(browser, 'missing key', { defines: { ...ENABLED, NEXT_PUBLIC_POSTHOG_KEY: undefined } });
    await expectSilent(browser, 'old token name only', {
      defines: { ...ENABLED, NEXT_PUBLIC_POSTHOG_KEY: undefined, NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: KEY },
    });
    await expectSilent(browser, 'missing host', { defines: { ...ENABLED, NEXT_PUBLIC_POSTHOG_HOST: undefined } });
    for (const env of ['preview', 'development']) {
      const { ctx, page, requests } = await openPage(browser, {
        defines: { ...ENABLED, NEXT_PUBLIC_VERCEL_ENV: env, VERCEL_ENV: env, NEXT_PUBLIC_POSTHOG_DEBUG: '1' },
      });
      const state = await page.evaluate(async (e) => {
        window.qa.env.setRuntimeAnalyticsEnvironment(e);
        const ph = await window.qa.client.getPosthogBrowser();
        return { loaded: Boolean(ph), reason: window.qa.env.posthogDisabledReason() };
      }, env);
      await wait(1000);
      check(`${env} (with NEXT_PUBLIC_POSTHOG_DEBUG=1): zero requests`, !state.loaded && requests.length === 0, state);
      await ctx.close();
    }
    await expectSilent(browser, 'preview host', { host: `${HUB}-trust-hub-git-main-example.vercel.app` });
    await expectSilent(browser, 'localhost', { host: 'localhost' });
    await expectSilent(browser, 'GPC', {
      init: [{ content: "Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true })" }],
    });
    await expectSilent(browser, 'DNT=1', {
      init: [{ content: "Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => '1', configurable: true })" }],
    });
    await expectSilent(browser, 'DNT=yes', {
      init: [{ content: "Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => 'yes', configurable: true })" }],
    });
    await expectSilent(browser, 'automated browser (webdriver)', {
      init: [{ content: "Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => true, configurable: true })" }],
    });
    await expectSilent(browser, 'existing opt-out', {
      init: [{ content: `localStorage.setItem('trusthub_analytics_opt_out_${HUB}', JSON.stringify({ v: 1, hub: '${HUB}', at: Date.now() }))` }],
    });
    await expectSilent(browser, 'sign-in callback route', { pathname: '/auth/callback' });
    await expectSilent(browser, 'admin route', { pathname: '/admin' });
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`# hub ${HUB}`);
  console.log(`# tests ${results.length}`);
  console.log(`# pass ${results.length - failed.length}`);
  console.log(`# fail ${failed.length}`);
  process.exit(failed.length ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
