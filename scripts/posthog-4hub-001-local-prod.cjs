// POSTHOG-4HUB-001 local production-mode browser test of the enabled path.
// Prerequisite: `next build` and `next start` of this hub with a synthetic key:
//   NEXT_PUBLIC_POSTHOG_ACTIVATION=enabled NEXT_PUBLIC_POSTHOG_KEY=phc_..._SYNTHETIC
//   NEXT_PUBLIC_POSTHOG_HOST=https://collector.invalid VERCEL_ENV=production NEXT_PUBLIC_VERCEL_ENV=production
// The browser requests the hub's canonical www host; every such request is
// answered from the local server. Requests to the synthetic collector are
// recorded and answered locally. Every other outbound request is aborted,
// so nothing reaches PostHog or any third party.
//
// Env: LOCAL_PROD_URL (default http://127.0.0.1:3311), CHROMIUM_PATH (optional),
//      LOCAL_PROD_PAGES (comma-separated extra public paths to visit).
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const repoRoot = path.resolve(__dirname, '..');
const webRoot = fs.existsSync(path.join(repoRoot, 'apps/web/src/lib/analytics/hub-config.ts')) ? path.join(repoRoot, 'apps/web') : repoRoot;
const srcRoot = fs.existsSync(path.join(webRoot, 'src/lib/analytics')) ? path.join(webRoot, 'src') : webRoot;
const hubConfig = fs.readFileSync(path.join(srcRoot, 'lib/analytics/hub-config.ts'), 'utf8');
const HUB = /ANALYTICS_HUB = ["']([a-z]+)["']/.exec(hubConfig)[1];
const HOST = /ANALYTICS_CANONICAL_HOST = ["']([^"']+)["']/.exec(hubConfig)[1];
const EXTRA_MODULE_PATHS = (process.env.POSTHOG_4HUB_MODULE_PATHS || '').split(path.delimiter).filter(Boolean);
const { chromium } = require(require.resolve('playwright', { paths: [webRoot, repoRoot, ...EXTRA_MODULE_PATHS] }));

const LOCAL = (process.env.LOCAL_PROD_URL || 'http://127.0.0.1:3311').replace(/\/$/, '');
const COLLECTOR = 'https://collector.invalid';
const SECRET = 'MARKQ_private_question';
const EMAIL = 'pat.example@example.com';
const MARKERS = [SECRET, EMAIL, 'pat.example%40', 'MARK_fragment', 'MARK_term', 'MARK_gclid', 'utm_term', 'gclid'];
const QUERY = `?utm_source=news&utm_medium=email&utm_campaign=jan&utm_term=MARK_term&gclid=MARK_gclid&q=${SECRET}&email=${encodeURIComponent(EMAIL)}#MARK_fragment`;
const EXTRA = (process.env.LOCAL_PROD_PAGES || '')
  .split(',')
  .map((p) => p.trim())
  .filter(Boolean)
  .map((p) => (p.startsWith('/') ? p : `/${p}`));
// Pages that must never be collected (path, optionally with a filter query).
const EXCLUDED = (process.env.LOCAL_PROD_EXCLUDED_PAGES || '')
  .split(',')
  .map((p) => p.trim())
  .filter(Boolean)
  .map((p) => (p.startsWith('/') ? p : `/${p}`));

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
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'ok' : 'not ok'} - ${name}${ok ? '' : ` ${JSON.stringify(detail)}`}`);
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function newContext(browser, init = []) {
  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });
  const requests = [];
  const blocked = new Set();
  await ctx.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === COLLECTOR || /posthog\.com$/.test(url.hostname)) {
      requests.push({ url: url.href, body: decodeBody(request.postDataBuffer()) });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":1}' });
    }
    if (url.host === HOST) {
      try {
        const headers = { ...request.headers() };
        delete headers.host;
        const res = await fetch(`${LOCAL}${url.pathname}${url.search}`, {
          method: request.method(),
          headers,
          body: ['GET', 'HEAD'].includes(request.method()) ? undefined : request.postDataBuffer(),
          redirect: 'manual',
        });
        const out = {};
        res.headers.forEach((value, key) => {
          if (!['content-encoding', 'content-length', 'transfer-encoding'].includes(key)) out[key] = value;
        });
        if (out.location) out.location = out.location.replace(LOCAL, `https://${HOST}`);
        return route.fulfill({ status: res.status, headers: out, body: Buffer.from(await res.arrayBuffer()) });
      } catch (error) {
        return route.abort();
      }
    }
    blocked.add(url.origin);
    return route.abort();
  });
  await ctx.addInitScript({ content: HUMAN_BASELINE });
  for (const script of init) await ctx.addInitScript({ content: script });
  return { ctx, requests, blocked };
}

async function phStorage(page) {
  return page.evaluate(() => ({
    ls: Object.keys(localStorage).filter((k) => k.startsWith('ph_') || k.startsWith('__ph')),
    cookies: document.cookie.split(';').map((c) => c.trim().split('=')[0]).filter((c) => c.startsWith('ph_')),
  }));
}

async function visitPublicPages(page) {
  await page.goto(`https://${HOST}/${QUERY}`, { waitUntil: 'load' });
  await wait(2500);
  // Client-side navigation through a same-site link, when the page has one.
  const internal = await page.$(`a[href^="/"]:not([href^="/api"]):not([href*="#"])`);
  if (internal) {
    await internal.click().catch(() => undefined);
    await wait(2500);
  }
  for (const extra of EXTRA) {
    await page.goto(`https://${HOST}${extra}${QUERY}`, { waitUntil: 'load' });
    await wait(1500);
  }
  await page.goto(`https://${HOST}/privacy`, { waitUntil: 'load' });
  await wait(4500);
}

(async () => {
  const launch = { args: ['--disable-blink-features=AutomationControlled'] };
  if (process.env.CHROMIUM_PATH) launch.executablePath = process.env.CHROMIUM_PATH;
  const browser = await chromium.launch(launch);
  try {
    // 1. Enabled by default: events are generated, sanitized, and stamped.
    {
      const { ctx, requests } = await newContext(browser);
      const page = await ctx.newPage();
      await visitPublicPages(page);
      const events = requests.flatMap((r) => eventsIn(r.body));
      const names = [...new Set(events.map((e) => e.event))];
      check('enabled build: events generated', events.length > 0, { names });
      check('enabled build: $pageview sent', names.includes('$pageview'), { names });
      const json = JSON.stringify(requests);
      const leaked = MARKERS.filter((m) => json.includes(m));
      check('enabled build: no query, fragment, search text, email, or click id in any request', leaked.length === 0, { leaked });
      const unstamped = events.filter((e) => e.properties?.hub !== HUB || e.properties?.environment !== 'production');
      check(`enabled build: every event stamped hub=${HUB}, environment=production`, unstamped.length === 0, {
        unstamped: unstamped.map((e) => e.event),
      });
      const urls = events.map((e) => e.properties?.$current_url).filter(Boolean);
      check('enabled build: URLs keep only utm_source/medium/campaign', urls.length > 0 && urls.every((u) => !/[?&](?!utm_source=|utm_medium=|utm_campaign=)[^=&]+=/.test(u)), { urls: urls.slice(0, 5) });
      check('enabled build: no identify without a signed-in account', !events.some((e) => e.event === '$identify'), {});

      // Privacy page text and control.
      const text = await page.textContent('main');
      check('privacy page: describes GPC/DNT', /Global Privacy Control/.test(text || '') && /Do Not Track/.test(text || ''), {});
      check('privacy page: describes the 12-month opt-out', /12 months/.test(text || ''), {});
      const control = await page.$('[data-privacy-choices-state]');
      check('privacy page: Privacy choices control rendered', Boolean(control), {});
      const footerLink = await page.$('a[href="/privacy#privacy-choices"]');
      check('footer: Privacy choices link on every page', Boolean(footerLink), {});

      // 1b. Excluded pages (care-needs tools, condition filters, etc.) send nothing about themselves.
      for (const excluded of EXCLUDED) {
        const bare = excluded.split('?')[0];
        const start = requests.length;
        await page.goto(`https://${HOST}${excluded}`, { waitUntil: 'load' });
        await wait(3000);
        // Leave again so a pageleave for the excluded page would be flushed if one were created.
        await page.goto(`https://${HOST}/privacy`, { waitUntil: 'load' });
        await wait(3000);
        const later = requests.slice(start).flatMap((r) => eventsIn(r.body));
        const leaked = later.filter((e) => {
          const props = e.properties || {};
          return [props.$current_url, props.$pathname].some(
            (v) => typeof v === 'string' && (v === bare || v.endsWith(bare) || v.includes(`${bare}?`)),
          );
        });
        check(`excluded page ${excluded}: no event about it`, leaked.length === 0, {
          leaked: leaked.map((e) => `${e.event} ${e.properties?.$current_url}`),
        });
      }

      // 2. Opt out: collection stops immediately, storage is cleared, and the choice is remembered.
      await page.click('text=Opt out of analytics');
      await wait(500);
      const before = requests.length;
      const storage = await phStorage(page);
      check('opt-out: PostHog storage and cookies cleared', storage.ls.length + storage.cookies.length === 0, storage);
      const state = await page.getAttribute('[data-privacy-choices-state]', 'data-privacy-choices-state');
      check('opt-out: control shows opted out', state === 'opted_out', { state });
      const other = await ctx.newPage();
      await other.goto(`https://${HOST}/`, { waitUntil: 'load' });
      await page.goto(`https://${HOST}/${QUERY}`, { waitUntil: 'load' });
      await wait(4500);
      const after = requests.slice(before).flatMap((r) => eventsIn(r.body));
      check('opt-out: no events after opting out (this tab and a new tab)', after.length === 0, { after: after.map((e) => e.event) });
      await ctx.close();
    }

    // 3. GPC and DNT: zero PostHog requests, zero storage, signal shown as honored.
    for (const [label, script] of [
      ['GPC', "Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true })"],
      ['DNT', "Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => '1', configurable: true })"],
    ]) {
      const { ctx, requests } = await newContext(browser, [script]);
      const page = await ctx.newPage();
      await visitPublicPages(page);
      const storage = await phStorage(page);
      check(`${label}: zero PostHog requests`, requests.length === 0, { n: requests.length, urls: requests.map((r) => r.url).slice(0, 3) });
      check(`${label}: no PostHog storage or cookies`, storage.ls.length + storage.cookies.length === 0, storage);
      const honored = await page.$('[data-privacy-signal-honored]');
      check(`${label}: privacy page shows the signal is honored`, Boolean(honored), {});
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`# hub ${HUB} local production build`);
  console.log(`# tests ${results.length}`);
  console.log(`# pass ${results.length - failed.length}`);
  console.log(`# fail ${failed.length}`);
  process.exit(failed.length ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
