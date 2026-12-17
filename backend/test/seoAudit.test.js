// SEO audit 2026-12: real dates, public page metadata, real 404s, breadcrumbs and episode links.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { publishedMs, modifiedMs } = require('../src/catalog/seoDates');
const { catalogSitemap } = require('../src/catalog/sitemap');
const { createCatalogRouter } = require('../src/catalog/router');
const { createShortLinkRouters } = require('../src/shortLinks/router');
const { seriesKey } = require('../src/catalog/readModel');

const NOW = Date.parse('2026-12-17T12:00:00Z');
const template = '<!doctype html><html><head><title>PROtv</title><meta name="description" content="Home">'
  + '<script type="application/ld+json" id="protv-site-data">{"@type":"Organization"}</script>'
  + '<script src="/assets/app.js"></script></head><body><div id="root"></div></body></html>';

const ready = { approvalStatus: 'approved', status: 'ready' };
const movie = {
  ...ready, id: 'movie', title: 'Public Movie', description: 'A complete synopsis of the public movie that is long enough to stand alone in a result.',
  contentType: 'MOVIE', muxPlaybackId: 'movie-playback', category: 'Drama',
  createdAt: { _seconds: Date.parse('2026-10-01T00:00:00Z') / 1000 },
  creatorMasterReplacedAt: '2026-11-20T10:00:00Z',
};
const episode = (number, extra = {}) => ({
  ...ready, id: `ep${number}`, title: `Episode ${number}`, episodeTitle: `Episode ${number}`, contentType: 'EPISODE',
  seriesTitle: 'Public Series', seasonNumber: 1, episodeNumber: number, muxPlaybackId: `ep${number}-playback`,
  createdAt: '2026-11-01T00:00:00Z', ...extra,
});
const ep1 = episode(1, { firstReleasedAt: '2026-12-01T01:00:00Z' });
const ep2 = episode(2, { firstReleasedAt: '2026-12-08T01:00:00Z' });
const ep3 = episode(3, { releaseStatus: 'scheduled', releaseAt: '2099-01-01T01:00:00Z' });
const records = [movie, ep1, ep2, ep3];

test('publication dates come only from timestamps PROtv recorded, never from the future', () => {
  assert.equal(publishedMs(ep1, NOW), Date.parse('2026-12-01T01:00:00Z'));
  assert.equal(publishedMs(movie, NOW), Date.parse('2026-10-01T00:00:00Z'));
  assert.equal(publishedMs(ep3, NOW), Date.parse('2026-11-01T00:00:00Z'), 'a future premiere is not a publication date');
  assert.equal(publishedMs({ year: 1942 }, NOW), null, 'a film year is not a PROtv date');
  assert.equal(publishedMs({ createdAt: { toDate: () => new Date('2026-09-01T00:00:00Z') } }, NOW), Date.parse('2026-09-01T00:00:00Z'));
  assert.equal(modifiedMs(movie, NOW), Date.parse('2026-11-20T10:00:00Z'), 'a replaced master is a visible change');
  assert.equal(modifiedMs({ createdAt: '2099-01-01T00:00:00Z' }, NOW), null);
});

test('sitemap lastmod reflects real changes; series take their latest released episode', () => {
  const xml = catalogSitemap(records, null, { now: NOW });
  const lastmod = (loc) => xml.match(new RegExp(`<loc>${loc.replace(/[/.]/g, '\\$&')}</loc><lastmod>([^<]+)</lastmod>`))?.[1];
  assert.equal(lastmod('https://watchprotv.com/title/movie'), '2026-11-20T10:00:00.000Z');
  assert.equal(lastmod(`https://watchprotv.com/series/${seriesKey('Public Series')}`), '2026-12-08T01:00:00.000Z');
  assert.equal(lastmod('https://watchprotv.com/movies'), '2026-11-20T10:00:00.000Z');
  assert.equal(lastmod('https://watchprotv.com/'), '2026-12-08T01:00:00.000Z');
  assert.doesNotMatch(xml, /title\/ep3/, 'unreleased episodes are listed when they premiere, not before');
  assert.match(xml, /<loc>https:\/\/watchprotv.com\/live<\/loc>/);
  assert.match(xml, /<loc>https:\/\/watchprotv.com\/sponsors<\/loc>/);
  for (const url of xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) assert.ok(Date.parse(url[1]) <= NOW);
});

async function serveCatalog(context, loadApproved = async () => records) {
  const app = express();
  app.use('/v1/catalog', createCatalogRouter({ loadApproved, loadHtmlTemplate: async () => template }));
  const server = app.listen(0, '127.0.0.1');
  context.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${server.address().port}/v1/catalog`;
}
const jsonLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">([^]*?)<\/script>/g)].map((match) => JSON.parse(match[1]));

test('episode pages name their series, link neighbouring episodes and carry a real upload date', async (context) => {
  const base = await serveCatalog(context);
  const html = await (await fetch(`${base}/titles/ep2/html`)).text();
  assert.match(html, /<title>Public Series Season 1 Episode 2 \| Watch Free on PROtv<\/title>/);
  assert.match(html, /<h1>Public Series Season 1 Episode 2<\/h1>/);
  assert.match(html, /href="https:\/\/watchprotv.com\/title\/ep1" rel="prev"/);
  assert.match(html, /href="https:\/\/watchprotv.com\/title\/ep3" rel="next"/);
  assert.doesNotMatch(html, /protv-site-data/, 'Organization data belongs to the homepage only');
  const [entity, breadcrumb] = jsonLd(html);
  const video = entity['@graph'].find((item) => item['@type'] === 'VideoObject');
  assert.equal(video.uploadDate, '2026-12-08T01:00:00.000Z');
  assert.equal(entity['@graph'][0].url, 'https://watchprotv.com/title/ep2');
  assert.equal(breadcrumb['@type'], 'BreadcrumbList');
  assert.deepEqual(breadcrumb.itemListElement.map((item) => item.name), ['PROtv', 'Public Series', 'Public Series Season 1 Episode 2']);
});

test('upcoming titles say so and never claim an upload date', async (context) => {
  const base = await serveCatalog(context);
  const response = await fetch(`${base}/titles/ep3/html`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Coming Soon to PROtv/);
  assert.doesNotMatch(html, /uploadDate/);
});

test('movie pages sit under Movies; series pages list their seasons', async (context) => {
  const base = await serveCatalog(context);
  const html = await (await fetch(`${base}/titles/movie/html`)).text();
  const [entity, breadcrumb] = jsonLd(html);
  assert.equal(entity['@graph'][0]['@type'], 'Movie');
  assert.ok(entity['@graph'][0].image);
  assert.equal(entity['@graph'][1].uploadDate, '2026-10-01T00:00:00.000Z');
  assert.deepEqual(breadcrumb.itemListElement.map((item) => item.item), ['https://watchprotv.com/', 'https://watchprotv.com/movies', 'https://watchprotv.com/title/movie']);
  assert.match(html, /A complete synopsis[^"]*\.">/, 'a full synopsis is left as written');

  const series = await (await fetch(`${base}/series/${seriesKey('Public Series')}/html`)).text();
  assert.match(series, /<title>Public Series \| Watch the Series Free on PROtv<\/title>/, 'distinct from a film of the same name');
  const [data, crumbs] = jsonLd(series);
  assert.equal(data['@type'], 'TVSeries');
  assert.deepEqual(data.containsSeason.map((season) => season.seasonNumber), [1]);
  assert.equal(crumbs.itemListElement[1].item, 'https://watchprotv.com/series');
  assert.match(series, /class="seo-summary__breadcrumb"/);
});

async function serveLinks(context, { loadTemplate = async () => template, loadApproved = async () => records } = {}) {
  const { publicRouter } = createShortLinkRouters({
    store: { async get() { return null; } }, loadApproved, loadTemplate,
  });
  const app = express(); app.use('/links', publicRouter);
  const server = app.listen(0, '127.0.0.1');
  context.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${server.address().port}/links/resolve`;
}

test('website pages get their own title, canonical, heading and list; private pages stay out of search', async (context) => {
  const base = await serveLinks(context);
  const movies = await fetch(`${base}/movies`, { redirect: 'manual' });
  assert.equal(movies.status, 200);
  const html = await movies.text();
  assert.match(html, /<title>Movies \| Watch Free on PROtv<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/watchprotv.com\/movies">/);
  assert.match(html, /<h1>Movies<\/h1>/);
  assert.match(html, /<a href="https:\/\/watchprotv.com\/title\/movie">Public Movie<\/a>/);
  assert.doesNotMatch(html, /title\/ep/, 'episodes are not movies');
  const list = jsonLd(html)[0]['@graph'].find((item) => item['@type'] === 'CollectionPage').mainEntity;
  assert.equal(list['@type'], 'ItemList');
  assert.equal(list.itemListElement[0].url, 'https://watchprotv.com/title/movie');

  const live = await (await fetch(`${base}/live`)).text();
  assert.match(live, /<title>PROtv LIVE \| Free Streaming Channel<\/title>/);

  const admin = await fetch(`${base}/admin`);
  assert.equal(admin.status, 200);
  assert.equal(admin.headers.get('x-robots-tag'), 'noindex');
  assert.match(await admin.text(), /<meta name="robots" content="noindex">/);
});

test('reserved names with no page are real 404s; moved and differently cased addresses redirect', async (context) => {
  const base = await serveLinks(context);
  for (const name of ['login', 'signup', 'settings', 'account', 'register', 'title', 'player', 'brand', 'coming-soon']) {
    const response = await fetch(`${base}/${name}`, { redirect: 'manual' });
    assert.equal(response.status, 404, name);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex', name);
    assert.match(await response.text(), /<title>Page not found \| PROtv<\/title>/);
  }
  const shows = await fetch(`${base}/shows`, { redirect: 'manual' });
  assert.equal(shows.status, 301);
  assert.equal(shows.headers.get('location'), '/series');
  const cased = await fetch(`${base}/Movies`, { redirect: 'manual' });
  assert.equal(cased.status, 301);
  assert.equal(cased.headers.get('location'), '/movies');
  assert.equal((await fetch(`${base}/movies?format=json`)).status, 404, 'the short-link JSON lookup is unchanged');
});

test('page metadata can never take a page down', async (context) => {
  const broken = await serveLinks(context, {
    loadTemplate: async () => '<title>Shell</title><div id="root"></div>',
    loadApproved: async () => { throw new Error('catalog outage'); },
  });
  const response = await fetch(`${broken}/movies`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Shell/);
});

test('Vercel routing: real 404s for unknown addresses, one address per page, closed API indexing', () => {
  const config = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../vercel.json'), 'utf8'));
  assert.ok(config.redirects.some((rule) => rule.source === '/index.html' && rule.destination === '/' && rule.permanent));
  const slash = config.redirects.find((rule) => rule.destination === '/:path');
  const pattern = new RegExp(`^/${slash.source.match(/^\/:path\((.*)\)\/$/)[1]}/$`);
  for (const url of ['/movies/', '/title/the-lost-camp/', '/sponsors/']) assert.ok(pattern.test(url), url);
  for (const url of ['/', '/api/videos/', '/api/v1/catalog/']) assert.equal(pattern.test(url), false, url);
  const noindex = config.headers.filter((rule) => rule.headers.some((header) => header.key === 'X-Robots-Tag'))
    .map((rule) => rule.source);
  assert.deepEqual(noindex.sort(), ['/api/v1/:path*', '/api/videos', '/api/videos/:path*', '/creators/portal']);
  assert.equal(config.rewrites.at(-1).source, '/creators/portal');
});
