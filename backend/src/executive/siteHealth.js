// Daily search health check for watchprotv.com, run by the existing Search Console cron (no extra service or cost).
// It reads the public site exactly as a search engine does and records problems; it never changes anything.
//   - sitemap.xml: valid, on the canonical host, no duplicates; robots.txt names it
//   - every sitemap page: HTTP 200, no noindex, a title, a description, a self canonical and an H1
//   - internal links found on those pages: no 404s or server errors
//   - an address that does not exist answers 404 (no soft 404s)
//   - Search Console sync failures and large week-over-week changes in Google Search clicks or impressions
// Results: Firestore executiveSearchConsole/health (latest) and executiveSiteHealth/{YYYY-MM-DD} (counts, for the trend).

const ORIGIN = 'https://watchprotv.com';
const MISSING_PROBE = '/protv-health-check-missing-page';
const USER_AGENT = 'PROtv-SiteHealth/1.0 (+https://watchprotv.com)';

const decode = (value) => value.replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i'))?.[1] ?? null;

function tagsNamed(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((match) => match[0]);
}

// What a search engine reads from a page's server HTML.
function pageFacts(html) {
  const metas = tagsNamed(html, 'meta');
  const meta = (key) => metas.find((tag) => (attr(tag, 'name') || '').toLowerCase() === key);
  const canonical = tagsNamed(html, 'link').find((tag) => (attr(tag, 'rel') || '').toLowerCase() === 'canonical');
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || '';
  const robots = (attr(meta('robots') || '', 'content') || '').toLowerCase();
  return {
    title: decode(title),
    description: decode((attr(meta('description') || '', 'content') || '').trim()),
    canonical: canonical ? decode(attr(canonical, 'href') || '') : '',
    h1: /<h1\b/i.test(html),
    noindex: robots.includes('noindex'),
    links: [...new Set(tagsNamed(html, 'a').map((tag) => attr(tag, 'href')).filter(Boolean).map(decode))],
  };
}

function linkCanonical(header) {
  return (header || '').split(',').map((part) => part.match(/<([^>]+)>\s*;\s*rel="?canonical"?/i)?.[1]).find(Boolean) || '';
}

function sitemapFacts(xml) {
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => decode(match[1].trim()));
  const problems = [];
  if (!/<urlset\b[^>]*xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/.test(xml)) problems.push('Sitemap is not a valid <urlset>.');
  if (urls.length === 0) problems.push('Sitemap lists no pages.');
  if (urls.length > 50000) problems.push('Sitemap lists more than 50,000 pages.');
  const offHost = urls.filter((url) => !url.startsWith(`${ORIGIN}/`) && url !== ORIGIN);
  if (offHost.length) problems.push(`${offHost.length} sitemap address(es) are not on ${ORIGIN}.`);
  const duplicates = urls.length - new Set(urls).size;
  if (duplicates) problems.push(`${duplicates} duplicate sitemap address(es).`);
  return { urls: [...new Set(urls)], problems };
}

// Internal page links only (same host, not the API, not files), normalized the way the site serves them.
function internalPage(href, base) {
  let url;
  try { url = new URL(href, base); } catch { return null; }
  if (url.origin !== ORIGIN) return null;
  if (url.pathname.startsWith('/api/') || /\.[a-z0-9]{2,5}$/i.test(url.pathname)) return null;
  url.hash = '';
  return url.toString();
}

async function inBatches(items, size, worker) {
  const results = [];
  for (let start = 0; start < items.length; start += size) {
    results.push(...await Promise.all(items.slice(start, start + size).map(worker)));
  }
  return results;
}

// Week over week, using full days Search Console has reported. A change is "significant" only when it is large
// (at least 50% by default) and the earlier week had enough impressions to mean something.
function searchChanges(daily = [], { threshold = 0.5, minimumImpressions = 50 } = {}) {
  const days = [...daily].sort((a, b) => a.date.localeCompare(b.date));
  if (days.length < 14) return { status: 'not-enough-data', days: days.length };
  const sum = (rows, key) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);
  const recent = days.slice(-7);
  const previous = days.slice(-14, -7);
  const week = (rows) => ({ from: rows[0].date, to: rows[rows.length - 1].date, clicks: sum(rows, 'clicks'), impressions: sum(rows, 'impressions') });
  const current = week(recent);
  const before = week(previous);
  const change = (key) => (before[key] ? (current[key] - before[key]) / before[key] : null);
  const alerts = [];
  if (before.impressions >= minimumImpressions) {
    for (const key of ['impressions', 'clicks']) {
      const value = change(key);
      if (value !== null && Math.abs(value) >= threshold && (key === 'impressions' || before.clicks >= 10)) {
        alerts.push(`Google Search ${key} ${value > 0 ? 'rose' : 'fell'} ${Math.round(Math.abs(value) * 100)}% week over week (${before[key]} → ${current[key]}).`);
      }
    }
  }
  return { status: 'measured', current, previous: before, impressionsChange: change('impressions'), clicksChange: change('clicks'), alerts };
}

function createSiteHealthCheck({ fetchImpl = fetch, now = () => Date.now(), origin = ORIGIN, concurrency = 6, linkLimit = 150 } = {}) {
  const get = async (url, { redirect = 'manual' } = {}) => {
    try {
      const response = await fetchImpl(url, { redirect, headers: { 'User-Agent': USER_AGENT } });
      return { status: response.status, headers: response.headers, text: await response.text(), location: response.headers.get('location') };
    } catch (error) {
      return { status: 0, error: error.message, text: '', headers: new Headers() };
    }
  };

  return async function check() {
    const startedAt = now();
    const issues = [];
    const add = (url, problem) => issues.push({ url, problem });

    const robots = await get(`${origin}/robots.txt`);
    if (robots.status !== 200) add(`${origin}/robots.txt`, `robots.txt answered HTTP ${robots.status}.`);
    else if (!/^sitemap:\s*https:\/\/watchprotv\.com\/sitemap\.xml\s*$/im.test(robots.text)) add(`${origin}/robots.txt`, 'robots.txt does not name the sitemap.');

    const sitemap = await get(`${origin}/sitemap.xml`);
    let urls = [];
    if (sitemap.status !== 200) add(`${origin}/sitemap.xml`, `Sitemap answered HTTP ${sitemap.status}.`);
    else {
      const facts = sitemapFacts(sitemap.text);
      urls = facts.urls;
      for (const problem of facts.problems) add(`${origin}/sitemap.xml`, problem);
    }

    const titles = new Map();
    const linked = new Set();
    const pages = await inBatches(urls, concurrency, async (url) => {
      const page = await get(url);
      if (page.status !== 200) {
        add(url, page.status >= 300 && page.status < 400 ? `Sitemap page redirects (HTTP ${page.status}) to ${page.location || 'another address'}.` : `Sitemap page answered HTTP ${page.status || 'no response'}.`);
        return { url, status: page.status };
      }
      const robotsHeader = (page.headers.get('x-robots-tag') || '').toLowerCase();
      const facts = pageFacts(page.text);
      // The homepage names its canonical in an HTTP Link header, and its H1 is drawn by the app (Google renders it).
      const canonical = facts.canonical || linkCanonical(page.headers.get('link'));
      const home = new URL(url).pathname === '/';
      if (facts.noindex || robotsHeader.includes('noindex')) add(url, 'Sitemap page is marked noindex.');
      if (!facts.title) add(url, 'Missing <title>.');
      if (!facts.description) add(url, 'Missing meta description.');
      if (!canonical) add(url, 'Missing canonical link.');
      else if (canonical !== url) add(url, `Canonical points elsewhere (${canonical}).`);
      if (!facts.h1 && !home) add(url, 'Missing H1 heading.');
      if (facts.title) titles.set(facts.title, [...(titles.get(facts.title) || []), url]);
      for (const href of facts.links) {
        const target = internalPage(href, url);
        if (target && !urls.includes(target)) linked.add(target);
      }
      return { url, status: page.status };
    });
    for (const [title, same] of titles) if (same.length > 1) add(same.join(' , '), `Duplicate title "${title}".`);

    // Internal links that are not themselves sitemap pages (for example a private page linked from navigation).
    const extraLinks = [...linked].slice(0, linkLimit);
    let brokenLinks = 0;
    await inBatches(extraLinks, concurrency, async (url) => {
      const page = await get(url, { redirect: 'follow' });
      if (page.status === 404 || page.status === 410 || page.status >= 500 || page.status === 0) {
        brokenLinks += 1;
        add(url, `Internal link answers HTTP ${page.status || 'no response'}.`);
      }
    });

    const missing = await get(`${origin}${MISSING_PROBE}`);
    if (missing.status !== 404) add(`${origin}${MISSING_PROBE}`, `A page that does not exist answered HTTP ${missing.status} instead of 404 (soft 404).`);

    const checkedAt = new Date(now()).toISOString();
    return {
      status: 'measured', checkedAt, date: checkedAt.slice(0, 10), durationMs: now() - startedAt,
      counts: {
        sitemapPages: urls.length,
        healthyPages: pages.filter((page) => page.status === 200 && !issues.some((issue) => issue.url === page.url)).length,
        linksChecked: extraLinks.length, brokenLinks, issues: issues.length,
      },
      issues: issues.slice(0, 200),
    };
  };
}

function createSiteHealthStore(db) {
  return {
    async latest() {
      if (!db) return null;
      const [health, history] = await Promise.all([
        db.collection('executiveSearchConsole').doc('health').get(),
        db.collection('executiveSiteHealth').orderBy('date', 'desc').limit(60).get(),
      ]);
      return { ...(health.exists ? health.data() : {}), history: history.docs.map((item) => item.data()).reverse() };
    },
    async save(value) {
      if (!db) return;
      await db.collection('executiveSearchConsole').doc('health').set(value);
      await db.collection('executiveSiteHealth').doc(value.date).set({ date: value.date, checkedAt: value.checkedAt, ...value.counts,
        alerts: value.alerts.length });
    },
  };
}

// The daily alert list: site problems, Search Console sync problems, and significant search changes.
function healthAlerts({ site, performance, previousSyncFailures = 0 }) {
  const alerts = [];
  if (site?.counts?.issues) alerts.push(`${site.counts.issues} site search problem(s) found; see the list below.`);
  const syncFailures = performance?.status === 'measured' ? 0 : previousSyncFailures + 1;
  if (syncFailures) alerts.push(`Search Console sync did not complete (${performance?.reason || performance?.kind || 'unknown reason'}); ${syncFailures} day(s) in a row.`);
  const changes = performance?.status === 'measured' ? searchChanges(performance.daily) : { status: 'unavailable', alerts: [] };
  alerts.push(...(changes.alerts || []));
  return { alerts, syncFailures, changes };
}

module.exports = {
  ORIGIN, MISSING_PROBE, pageFacts, linkCanonical, sitemapFacts, internalPage, searchChanges, healthAlerts,
  createSiteHealthCheck, createSiteHealthStore,
};
