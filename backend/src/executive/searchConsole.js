// Google Search Console for Executive Analytics (read-only, official Search Console API, no extra packages).
//
// What it reports, each labelled with its source and never mixed with website visits or video views:
//   - Search performance: Google Search impressions, clicks, click-through rate and average position.
//   - Sitemaps: what Google last downloaded and any errors or warnings it reported.
//   - Indexing: the URL Inspection API's verdict for each page in PROtv's own sitemap (indexed or not, and why).
//     Search Console's page-indexing report itself is not available through any API; this is the official way
//     to measure the same thing for the pages PROtv asks Google to index.
//
// Credentials: a Google service account with read access ("Restricted" user) to the Search Console property.
// SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON is used when set; otherwise the website's existing Firebase service account.
// Keys are only used to sign a token request to Google; they are never logged, stored or returned.
const crypto = require('node:crypto');

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const API = 'https://searchconsole.googleapis.com';
const CANDIDATE_PROPERTIES = ['sc-domain:watchprotv.com', 'https://watchprotv.com/'];

const SETUP = [
  'In Google Cloud (project of the service account), enable the "Google Search Console API". It is free.',
  'In Search Console, open the watchprotv.com property, Settings, Users and permissions, Add user: enter the service account e-mail shown here with permission "Restricted" (read-only).',
  'Return here and select "Sync Search Console".',
];

class SearchConsoleError extends Error {
  constructor(message, { status = 500, kind = 'error' } = {}) { super(message); this.status = status; this.kind = kind; }
}

function serviceAccountFrom(env = process.env) {
  for (const name of ['SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON', 'FIREBASE_SERVICE_ACCOUNT_JSON']) {
    if (!env[name]) continue;
    try {
      const parsed = JSON.parse(env[name]);
      if (parsed.client_email && parsed.private_key) return { email: parsed.client_email, key: parsed.private_key, source: name };
    } catch { /* an unreadable value is treated as absent; it is never echoed */ }
  }
  if (env.FIREBASE_SERVICE_ACCOUNT_KEY) {
    try {
      const parsed = JSON.parse(require('node:fs').readFileSync(env.FIREBASE_SERVICE_ACCOUNT_KEY, 'utf8'));
      if (parsed.client_email && parsed.private_key) return { email: parsed.client_email, key: parsed.private_key, source: 'FIREBASE_SERVICE_ACCOUNT_KEY' };
    } catch { /* absent */ }
  }
  return null;
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

function createSearchConsoleClient({ account, fetchImpl = fetch, now = () => Date.now(), property = process.env.SEARCH_CONSOLE_PROPERTY || '' }) {
  let token = null;
  let site = property;

  async function accessToken() {
    if (!account) throw new SearchConsoleError('No Google service account is configured for Search Console.', { status: 503, kind: 'not-configured' });
    if (token && token.expires > now() + 60_000) return token.value;
    const issued = Math.floor(now() / 1000);
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
      iss: account.email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: issued, exp: issued + 3600,
    })}`;
    const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(account.key, 'base64url');
    const response = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
    });
    if (!response.ok) throw new SearchConsoleError('Google refused the service account sign-in for Search Console.', { status: 502, kind: 'auth' });
    const body = await response.json();
    token = { value: body.access_token, expires: now() + (Number(body.expires_in) || 3600) * 1000 };
    return token.value;
  }

  async function call(pathname, { method = 'GET', body } = {}) {
    const response = await fetchImpl(`${API}${pathname}`, {
      method,
      headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.ok) return response.json();
    let reason = '';
    try { reason = (await response.json())?.error?.message || ''; } catch { /* no body */ }
    if (/has not been used|is disabled|SERVICE_DISABLED/i.test(reason)) {
      throw new SearchConsoleError('The Google Search Console API is not enabled for the service account\'s Google Cloud project.', { status: 503, kind: 'api-disabled' });
    }
    if (response.status === 403) {
      throw new SearchConsoleError('The service account has no access to the watchprotv.com Search Console property yet.', { status: 503, kind: 'no-access' });
    }
    if (response.status === 429) throw new SearchConsoleError('Search Console limits were reached; try again later.', { status: 503, kind: 'quota' });
    throw new SearchConsoleError(`Search Console request failed (${response.status}).`, { status: 502 });
  }

  async function resolveSite() {
    if (site) return site;
    const { siteEntry = [] } = await call('/webmasters/v3/sites');
    const owned = siteEntry.filter((entry) => entry.permissionLevel && entry.permissionLevel !== 'siteUnverifiedUser');
    site = CANDIDATE_PROPERTIES.find((candidate) => owned.some((entry) => entry.siteUrl === candidate)) || '';
    if (!site) throw new SearchConsoleError('The service account has no access to the watchprotv.com Search Console property yet.', { status: 503, kind: 'no-access' });
    return site;
  }

  const sitePath = async () => `/webmasters/v3/sites/${encodeURIComponent(await resolveSite())}`;

  // Google Search performance for the last `days` full days (Search Console data arrives about two days late).
  async function performance(days = 28) {
    const end = now() - 86_400_000;
    const range = { startDate: day(end - (days - 1) * 86_400_000), endDate: day(end) };
    const base = await sitePath();
    const query = (extra) => call(`${base}/searchAnalytics/query`, { method: 'POST', body: { ...range, type: 'web', ...extra } });
    const [totals, daily, pages, queries] = await Promise.all([
      query({}), query({ dimensions: ['date'], rowLimit: 500 }),
      query({ dimensions: ['page'], rowLimit: 10 }), query({ dimensions: ['query'], rowLimit: 10 }),
    ]);
    const row = totals.rows?.[0] || { clicks: 0, impressions: 0, ctr: 0, position: null };
    return {
      range,
      totals: { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position ?? null },
      daily: (daily.rows || []).map((item) => ({ date: item.keys[0], clicks: item.clicks, impressions: item.impressions, ctr: item.ctr, position: item.position })),
      topPages: (pages.rows || []).map((item) => ({ page: item.keys[0], clicks: item.clicks, impressions: item.impressions, position: item.position })),
      topQueries: (queries.rows || []).map((item) => ({ query: item.keys[0], clicks: item.clicks, impressions: item.impressions, position: item.position })),
    };
  }

  async function sitemaps() {
    const { sitemap = [] } = await call(`${await sitePath()}/sitemaps`);
    return sitemap.map((entry) => ({
      path: entry.path, lastSubmitted: entry.lastSubmitted || null, lastDownloaded: entry.lastDownloaded || null,
      isPending: Boolean(entry.isPending), errors: Number(entry.errors) || 0, warnings: Number(entry.warnings) || 0,
      submitted: (entry.contents || []).reduce((sum, item) => sum + (Number(item.submitted) || 0), 0),
    }));
  }

  async function inspect(url) {
    const result = await call('/v1/urlInspection/index:inspect', { method: 'POST', body: { inspectionUrl: url, siteUrl: await resolveSite() } });
    const status = result.inspectionResult?.indexStatusResult || {};
    return {
      url, verdict: status.verdict || 'VERDICT_UNSPECIFIED', coverageState: status.coverageState || '',
      lastCrawlTime: status.lastCrawlTime || null, googleCanonical: status.googleCanonical || null,
      robotsTxtState: status.robotsTxtState || '', pageFetchState: status.pageFetchState || '',
    };
  }

  return { performance, sitemaps, inspect, resolveSite, accountEmail: account?.email || null };
}

// Firestore: executiveSearchConsole/performance, executiveSearchConsole/indexing (latest), and
// executiveSearchConsoleIndexing/{YYYY-MM-DD} (daily counts, for the trend). New collections only.
function createSearchConsoleStore(db) {
  const doc = (id) => db.collection('executiveSearchConsole').doc(id);
  return {
    async latest() {
      if (!db) return {};
      const [performance, indexing, history] = await Promise.all([
        doc('performance').get(), doc('indexing').get(),
        db.collection('executiveSearchConsoleIndexing').orderBy('date', 'desc').limit(60).get(),
      ]);
      return {
        performance: performance.exists ? performance.data() : null,
        indexing: indexing.exists ? indexing.data() : null,
        indexingHistory: history.docs.map((item) => item.data()).reverse(),
      };
    },
    async savePerformance(value) { if (db) await doc('performance').set(value); },
    async saveIndexing(value) {
      if (!db) return;
      await doc('indexing').set(value);
      await db.collection('executiveSearchConsoleIndexing').doc(value.date)
        .set({ date: value.date, checkedAt: value.checkedAt, ...value.counts });
    },
  };
}

async function inBatches(items, size, worker) {
  const results = [];
  for (let start = 0; start < items.length; start += size) {
    results.push(...await Promise.all(items.slice(start, start + size).map(worker)));
  }
  return results;
}

function createSearchConsoleService({ client, store, sitemapUrls, siteHealth = null, now = () => Date.now() }) {
  const describe = (error) => ({
    status: 'unavailable', kind: error.kind || 'error', reason: error.message,
    ...(['not-configured', 'no-access', 'api-disabled', 'auth'].includes(error.kind) ? { setup: SETUP } : {}),
  });

  const service = {
    async status() {
      const [saved, health] = await Promise.all([
        store.latest().catch(() => ({})),
        siteHealth ? siteHealth.store.latest().catch(() => null) : null,
      ]);
      return { serviceAccount: client.accountEmail, setup: SETUP, ...saved, ...(health ? { health } : {}) };
    },
    async sync() {
      try {
        const [performance, sitemaps] = await Promise.all([client.performance(28), client.sitemaps()]);
        const value = { status: 'measured', source: 'Google Search Console API', syncedAt: new Date(now()).toISOString(),
          property: await client.resolveSite(), ...performance, sitemaps };
        await store.savePerformance(value);
        return value;
      } catch (error) {
        if (!(error instanceof SearchConsoleError)) throw error;
        return describe(error);
      }
    },
    // Inspects every page in PROtv's own sitemap (about 110 today; the API allows 2,000 a day).
    async inspectSitemap({ limit = 400 } = {}) {
      try {
        const urls = (await sitemapUrls()).slice(0, limit);
        const pages = await inBatches(urls, 5, (url) => client.inspect(url).catch((error) => {
          if (error instanceof SearchConsoleError && error.kind !== 'error') throw error;
          return { url, verdict: 'ERROR', coverageState: 'Inspection failed' };
        }));
        const counts = {
          inspected: pages.length,
          indexed: pages.filter((page) => page.verdict === 'PASS').length,
          notIndexed: pages.filter((page) => page.verdict !== 'PASS' && page.verdict !== 'ERROR').length,
          failed: pages.filter((page) => page.verdict === 'ERROR').length,
        };
        const reasons = {};
        for (const page of pages) if (page.verdict !== 'PASS') reasons[page.coverageState || page.verdict] = (reasons[page.coverageState || page.verdict] || 0) + 1;
        const checkedAt = new Date(now()).toISOString();
        const value = { status: 'measured', source: 'Google URL Inspection API (pages in watchprotv.com/sitemap.xml)',
          checkedAt, date: checkedAt.slice(0, 10), counts, reasons, pages };
        await store.saveIndexing(value);
        return value;
      } catch (error) {
        if (!(error instanceof SearchConsoleError)) throw error;
        // Performance can work while URL Inspection is refused: Google does not clearly document whether a
        // "Restricted" user may inspect pages. Say so plainly instead of repeating the setup steps.
        const saved = error.kind === 'no-access' ? await store.latest().catch(() => ({})) : {};
        if (saved.performance?.status === 'measured') {
          return { status: 'unavailable', kind: 'inspection-permission',
            reason: 'Google refused page inspection for this account, although search performance works. Page inspection may need "Full" permission for the service account in Search Console (Settings, Users and permissions). That is an owner decision; the performance figures are unaffected.' };
        }
        return describe(error);
      }
    },
    // The daily cron: performance and sitemaps every day; page indexing once a week (to keep API use low);
    // then the site health check and alerts. Each part is independent, so one failing never stops the others.
    async daily({ inspectEveryDays = 7 } = {}) {
      const saved = await store.latest().catch(() => ({}));
      const performance = await service.sync();
      const lastInspected = Date.parse(saved.indexing?.checkedAt || '') || 0;
      const inspectionDue = now() - lastInspected >= (inspectEveryDays * 24 - 2) * 3600000;
      const indexing = performance.status === 'measured' && inspectionDue ? await service.inspectSitemap() : null;
      let health = null;
      if (siteHealth) {
        const { healthAlerts } = require('./siteHealth');
        const previous = await siteHealth.store.latest().catch(() => null);
        let site;
        try { site = await siteHealth.check(); } catch (error) { site = { status: 'unavailable', reason: error.message, counts: {}, issues: [] }; }
        const { alerts, syncFailures, changes } = healthAlerts({ site, performance, previousSyncFailures: previous?.syncFailures || 0 });
        const checkedAt = site.checkedAt || new Date(now()).toISOString();
        health = { ...site, checkedAt, date: checkedAt.slice(0, 10), alerts, syncFailures, searchChanges: changes,
          searchConsole: performance.status === 'measured' ? 'measured' : (performance.kind || 'unavailable') };
        await siteHealth.store.save(health);
        if (alerts.length) console.warn('[search-health]', alerts.join(' | '));
      }
      return {
        performance: performance.status,
        indexing: indexing?.status || (inspectionDue ? 'skipped' : 'not-due'),
        ...(indexing?.counts ? { counts: indexing.counts } : {}),
        ...(health ? { health: { issues: health.counts?.issues ?? null, alerts: health.alerts.length } } : {}),
      };
    },
  };
  return service;
}

module.exports = {
  SETUP, SearchConsoleError, serviceAccountFrom, createSearchConsoleClient, createSearchConsoleStore, createSearchConsoleService,
};
