const assert = require('node:assert/strict');
const test = require('node:test');
const crypto = require('node:crypto');
const express = require('express');
const {
  serviceAccountFrom, createSearchConsoleClient, createSearchConsoleService,
} = require('../src/executive/searchConsole');
const { createExecutiveRouter, createSearchConsoleCronHandler } = require('../src/executive/router');

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = { email: 'reader@protv-test.iam.gserviceaccount.com', key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
const NOW = Date.parse('2026-12-17T12:00:00Z');

function fakeGoogle({ sites = [{ siteUrl: 'sc-domain:watchprotv.com', permissionLevel: 'siteRestrictedUser' }], failWith = null, verdicts = {}, inspectionRefused = false } = {}) {
  const calls = [];
  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url === 'https://oauth2.googleapis.com/token') {
      const assertion = new URLSearchParams(options.body).get('assertion');
      const [, claims] = assertion.split('.');
      assert.equal(JSON.parse(Buffer.from(claims, 'base64url').toString()).scope, 'https://www.googleapis.com/auth/webmasters.readonly');
      return json({ access_token: 'token', expires_in: 3600 });
    }
    if (failWith) return json({ error: { message: failWith.message } }, failWith.status);
    if (url.endsWith('/webmasters/v3/sites')) return json({ siteEntry: sites });
    if (url.endsWith('/searchAnalytics/query')) {
      const body = JSON.parse(options.body);
      if (!body.dimensions) return json({ rows: [{ clicks: 12, impressions: 1500, ctr: 0.008, position: 18.4 }] });
      if (body.dimensions[0] === 'date') return json({ rows: [{ keys: ['2026-12-11'], clicks: 3, impressions: 237, ctr: 0.0127, position: 12 }] });
      return json({ rows: [{ keys: [body.dimensions[0] === 'page' ? 'https://watchprotv.com/title/2212' : '2212 protv'], clicks: 2, impressions: 40, position: 4 }] });
    }
    if (url.endsWith('/sitemaps')) return json({ sitemap: [{ path: 'https://watchprotv.com/sitemap.xml', lastDownloaded: '2026-12-16T00:00:00Z', errors: '0', warnings: '0', contents: [{ type: 'web', submitted: '90' }] }] });
    if (url.endsWith('/v1/urlInspection/index:inspect')) {
      if (inspectionRefused) return json({ error: { message: 'User does not have sufficient permission for site' } }, 403);
      const { inspectionUrl } = JSON.parse(options.body);
      const verdict = verdicts[inspectionUrl] || 'PASS';
      return json({ inspectionResult: { indexStatusResult: { verdict, coverageState: verdict === 'PASS' ? 'Submitted and indexed' : 'Discovered - currently not indexed' } } });
    }
    return json({}, 404);
  };
  return { calls, fetchImpl };
}

function memoryStore() {
  const saved = { indexingHistory: [] };
  return {
    saved,
    async latest() { return saved; },
    async savePerformance(value) { saved.performance = value; },
    async saveIndexing(value) { saved.indexing = value; saved.indexingHistory.push({ date: value.date, ...value.counts }); },
  };
}

test('the service account comes from the environment and its key is never exposed', () => {
  const json = JSON.stringify({ client_email: account.email, private_key: account.key });
  assert.equal(serviceAccountFrom({ FIREBASE_SERVICE_ACCOUNT_JSON: json }).email, account.email);
  assert.equal(serviceAccountFrom({ SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON: json, FIREBASE_SERVICE_ACCOUNT_JSON: '{}' }).source, 'SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON');
  assert.equal(serviceAccountFrom({ FIREBASE_SERVICE_ACCOUNT_JSON: 'not json' }), null);
});

test('sync reads performance and sitemaps with a read-only token and keeps the measurement separate', async () => {
  const google = fakeGoogle();
  const store = memoryStore();
  const service = createSearchConsoleService({
    client: createSearchConsoleClient({ account, fetchImpl: google.fetchImpl, now: () => NOW }),
    store, sitemapUrls: async () => [], now: () => NOW,
  });
  const result = await service.sync();
  assert.equal(result.status, 'measured');
  assert.equal(result.property, 'sc-domain:watchprotv.com');
  assert.deepEqual(result.totals, { clicks: 12, impressions: 1500, ctr: 0.008, position: 18.4 });
  assert.equal(result.daily[0].impressions, 237);
  assert.equal(result.sitemaps[0].submitted, 90);
  assert.equal(result.range.endDate, '2026-12-16');
  assert.equal(store.saved.performance.syncedAt, '2026-12-17T12:00:00.000Z');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE KEY|token/i);
  assert.ok(google.calls.every((call) => call.url.startsWith('https://oauth2.googleapis.com/') || call.url.startsWith('https://searchconsole.googleapis.com/')));
});

test('page indexing counts come from URL Inspection of the sitemap pages', async () => {
  const google = fakeGoogle({ verdicts: { 'https://watchprotv.com/title/b': 'NEUTRAL' } });
  const store = memoryStore();
  const service = createSearchConsoleService({
    client: createSearchConsoleClient({ account, fetchImpl: google.fetchImpl, now: () => NOW }),
    store, now: () => NOW,
    sitemapUrls: async () => ['https://watchprotv.com/', 'https://watchprotv.com/title/a', 'https://watchprotv.com/title/b'],
  });
  const result = await service.inspectSitemap();
  assert.deepEqual(result.counts, { inspected: 3, indexed: 2, notIndexed: 1, failed: 0 });
  assert.deepEqual(result.reasons, { 'Discovered - currently not indexed': 1 });
  assert.equal(store.saved.indexingHistory[0].indexed, 2);
});

test('missing access, a disabled API or no credentials explain the exact setup instead of failing', async () => {
  for (const [failWith, kind] of [
    [{ status: 403, message: 'User does not have sufficient permission for site' }, 'no-access'],
    [{ status: 403, message: 'Google Search Console API has not been used in project 123 before or it is disabled.' }, 'api-disabled'],
  ]) {
    const google = fakeGoogle({ failWith });
    const service = createSearchConsoleService({
      client: createSearchConsoleClient({ account, fetchImpl: google.fetchImpl, now: () => NOW }), store: memoryStore(), sitemapUrls: async () => [],
    });
    const result = await service.sync();
    assert.equal(result.status, 'unavailable');
    assert.equal(result.kind, kind);
    assert.ok(result.setup.length >= 2);
  }
  const none = createSearchConsoleService({ client: createSearchConsoleClient({ account: null }), store: memoryStore(), sitemapUrls: async () => [] });
  assert.equal((await none.sync()).kind, 'not-configured');
  const noProperty = fakeGoogle({ sites: [{ siteUrl: 'https://example.com/', permissionLevel: 'siteOwner' }] });
  const unlisted = createSearchConsoleService({ client: createSearchConsoleClient({ account, fetchImpl: noProperty.fetchImpl }), store: memoryStore(), sitemapUrls: async () => [] });
  assert.equal((await unlisted.sync()).kind, 'no-access');
});

test('Search Console routes are Administrator-only and the daily sync needs the cron secret', async (context) => {
  const searchConsole = { status: async () => ({ ok: true }), sync: async () => ({ status: 'measured' }), inspectSitemap: async () => ({ status: 'measured', counts: { inspected: 1, indexed: 1 } }),
    daily: async () => ({ performance: 'measured', indexing: 'measured', counts: { inspected: 1, indexed: 1 } }) };
  const app = express();
  app.use(express.json());
  app.use('/exec', createExecutiveRouter({
    service: {}, store: {}, searchConsole,
    verifyAdmin: (req, res, next) => (req.get('X-Admin') === 'yes' ? next() : res.status(403).json({ error: 'Admin required.' })),
  }));
  app.get('/cron', createSearchConsoleCronHandler({ searchConsole, secret: () => 'secret' }));
  const server = app.listen(0, '127.0.0.1');
  context.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/exec/search-console`)).status, 403);
  assert.equal((await fetch(`${base}/exec/search-console`, { headers: { 'X-Admin': 'yes' } })).status, 200);
  assert.equal((await fetch(`${base}/cron`)).status, 401);
  const cron = await fetch(`${base}/cron`, { headers: { Authorization: 'Bearer secret' } });
  assert.deepEqual(await cron.json(), { performance: 'measured', indexing: 'measured', counts: { inspected: 1, indexed: 1 } });
});

test('when Google refuses page inspection but performance works, the panel says so instead of repeating setup', async () => {
  const google = fakeGoogle({ inspectionRefused: true });
  const store = memoryStore();
  const service = createSearchConsoleService({
    client: createSearchConsoleClient({ account, fetchImpl: google.fetchImpl, now: () => NOW }),
    store, now: () => NOW, sitemapUrls: async () => ['https://watchprotv.com/'],
  });
  assert.equal((await service.sync()).status, 'measured');
  const result = await service.inspectSitemap();
  assert.equal(result.kind, 'inspection-permission');
  assert.match(result.reason, /Full/);
  assert.equal(result.setup, undefined);
  assert.equal(store.saved.indexing, undefined, 'no invented indexing figures are stored');
});
