const assert = require('node:assert/strict');
const test = require('node:test');
const {
  pageFacts, sitemapFacts, searchChanges, healthAlerts, createSiteHealthCheck, MISSING_PROBE,
} = require('../src/executive/siteHealth');
const { createSearchConsoleService } = require('../src/executive/searchConsole');

const O = 'https://watchprotv.com';
const page = (url, { title = 'A page | PROtv', canonical = url, description = 'About it.', h1 = true, noindex = false, links = [] } = {}) => `<!DOCTYPE html><html><head>
<title>${title}</title><meta name="description" content="${description}">${canonical ? `<link rel="canonical" href="${canonical}">` : ''}
${noindex ? '<meta name="robots" content="noindex">' : ''}</head><body>${h1 ? '<h1>Heading</h1>' : ''}${links.map((href) => `<a href="${href}">x</a>`).join('')}</body></html>`;
const sitemap = (urls) => `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`;

function fakeSite(routes) {
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    const route = routes[url] ?? { status: 404, body: 'Not found' };
    const headers = new Headers(route.headers || {});
    if (route.location) headers.set('location', route.location);
    return { status: route.status ?? 200, headers, text: async () => route.body ?? '' };
  };
  return { fetchImpl, requested };
}

test('page facts read the title, description, canonical, H1, noindex and links from server HTML', () => {
  const facts = pageFacts(page(`${O}/movies`, { title: 'Movies &amp; More | PROtv', links: ['/live', 'https://other.example/'] }));
  assert.equal(facts.title, 'Movies & More | PROtv');
  assert.equal(facts.canonical, `${O}/movies`);
  assert.equal(facts.h1, true);
  assert.equal(facts.noindex, false);
  assert.deepEqual(facts.links, ['/live', 'https://other.example/']);
  assert.equal(pageFacts(page(`${O}/x`, { noindex: true })).noindex, true);
});

test('sitemap validation catches an off-host address and duplicates', () => {
  const facts = sitemapFacts(sitemap([`${O}/`, `${O}/movies`, `${O}/movies`, 'https://protv.vercel.app/x']));
  assert.equal(facts.urls.length, 3);
  assert.equal(facts.problems.length, 2);
  assert.deepEqual(sitemapFacts(sitemap([`${O}/`])).problems, []);
  assert.ok(sitemapFacts('<html></html>').problems.length >= 1);
});

test('the health check reports real problems and passes a healthy site', async () => {
  const healthyRoutes = {
    [`${O}/robots.txt`]: { body: `User-agent: *\nAllow: /\nSitemap: ${O}/sitemap.xml\n` },
    [`${O}/sitemap.xml`]: { body: sitemap([`${O}/`, `${O}/movies`]) },
    [`${O}/`]: { body: page(`${O}/`, { title: 'Home | PROtv', canonical: '', h1: false, links: ['/movies', '/search', '/api/videos'] }),
      headers: { Link: `<${O}/>; rel="canonical"` } },
    [`${O}/movies`]: { body: page(`${O}/movies`, { title: 'Movies | PROtv' }) },
    [`${O}/search`]: { body: page(`${O}/search`, { noindex: true }) },
  };
  const healthy = fakeSite(healthyRoutes);
  const ok = await createSiteHealthCheck({ fetchImpl: healthy.fetchImpl })();
  assert.equal(ok.counts.issues, 0, JSON.stringify(ok.issues));
  assert.equal(ok.counts.sitemapPages, 2);
  assert.equal(ok.counts.healthyPages, 2);
  assert.equal(ok.counts.linksChecked, 1, 'private /search is checked as a link; the API is not');
  assert.ok(healthy.requested.includes(`${O}${MISSING_PROBE}`));

  const broken = fakeSite({
    ...healthyRoutes,
    [`${O}/sitemap.xml`]: { body: sitemap([`${O}/`, `${O}/movies`, `${O}/series`, `${O}/old`, `${O}/hidden`]) },
    [`${O}/`]: { body: page(`${O}/`, { title: 'Same | PROtv', links: ['/gone'] }) },
    [`${O}/movies`]: { body: page(`${O}/movies`, { title: 'Same | PROtv', canonical: `${O}/` }) },
    [`${O}/series`]: { body: page(`${O}/series`, { description: '', h1: false, canonical: '' }) },
    [`${O}/old`]: { status: 308, location: '/new' },
    [`${O}/hidden`]: { body: page(`${O}/hidden`, { title: 'Hidden | PROtv' }), headers: { 'X-Robots-Tag': 'noindex' } },
    [`${O}${MISSING_PROBE}`]: { status: 200, body: page(`${O}/`) },
  });
  const bad = await createSiteHealthCheck({ fetchImpl: broken.fetchImpl })();
  const problems = bad.issues.map((issue) => issue.problem).join('\n');
  for (const expected of ['Canonical points elsewhere', 'Missing meta description', 'Missing canonical link', 'Missing H1',
    'redirects (HTTP 308)', 'marked noindex', 'Duplicate title', 'Internal link answers HTTP 404', 'soft 404']) {
    assert.ok(problems.includes(expected), expected);
  }
  assert.equal(bad.counts.brokenLinks, 1);
});

test('search changes need two full weeks and a meaningful base, and flag large swings only', () => {
  const days = (first, second) => Array.from({ length: 14 }, (_, index) => ({
    date: `2026-12-${String(index + 1).padStart(2, '0')}`,
    impressions: index < 7 ? first : second, clicks: index < 7 ? 2 : 2,
  }));
  assert.equal(searchChanges(days(10, 10).slice(0, 10)).status, 'not-enough-data');
  assert.deepEqual(searchChanges(days(20, 20)).alerts, []);
  assert.deepEqual(searchChanges(days(2, 20)).alerts, [], 'a tiny base is not significant');
  const drop = searchChanges(days(30, 10));
  assert.equal(drop.alerts.length, 1);
  assert.match(drop.alerts[0], /impressions fell 67%/);
  assert.equal(drop.previous.impressions, 210);
});

test('alerts count consecutive Search Console sync failures and clear when it recovers', () => {
  const failing = healthAlerts({ site: { counts: { issues: 0 } }, performance: { status: 'unavailable', kind: 'no-access' }, previousSyncFailures: 2 });
  assert.equal(failing.syncFailures, 3);
  assert.match(failing.alerts[0], /no-access.*3 day/);
  assert.equal(healthAlerts({ site: { counts: { issues: 0 } }, performance: { status: 'measured', daily: [] }, previousSyncFailures: 3 }).syncFailures, 0);
});

test('the daily run inspects page indexing once a week and always runs the health check', async () => {
  let now = Date.parse('2026-12-17T12:30:00Z');
  const saved = { indexingHistory: [] };
  const store = {
    async latest() { return saved; },
    async savePerformance(value) { saved.performance = value; },
    async saveIndexing(value) { saved.indexing = value; },
  };
  let inspections = 0;
  let healthRuns = 0;
  const healthSaved = [];
  const client = {
    accountEmail: 'reader@example.com',
    performance: async () => ({ totals: {}, daily: [], pages: [], queries: [] }),
    sitemaps: async () => [], resolveSite: async () => 'sc-domain:watchprotv.com',
    inspect: async (url) => { inspections += 1; return { url, verdict: 'PASS' }; },
  };
  const service = createSearchConsoleService({
    client, store, sitemapUrls: async () => [`${O}/`], now: () => now,
    siteHealth: {
      check: async () => { healthRuns += 1; return { status: 'measured', checkedAt: new Date(now).toISOString(), counts: { issues: 0 }, issues: [] }; },
      store: { latest: async () => healthSaved.at(-1) || null, save: async (value) => { healthSaved.push(value); } },
    },
  });
  assert.equal((await service.daily()).indexing, 'measured');
  now += 24 * 3600000;
  assert.equal((await service.daily()).indexing, 'not-due');
  now += 6 * 24 * 3600000;
  assert.equal((await service.daily()).indexing, 'measured');
  assert.equal(inspections, 2);
  assert.equal(healthRuns, 3);
  assert.deepEqual(healthSaved.at(-1).alerts, []);
  assert.equal(healthSaved.at(-1).searchConsole, 'measured');
});
