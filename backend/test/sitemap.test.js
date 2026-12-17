const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { catalogSitemap } = require('../src/catalog/sitemap');
const { createCatalogRouter } = require('../src/catalog/router');

function title(id, overrides = {}) {
  return {
    id, title: `Title ${id}`, contentType: 'MOVIE',
    approvalStatus: 'approved', status: 'ready', muxPlaybackId: `playback-${id}`,
    ...overrides,
  };
}

test('sitemap includes eligible titles and published podcast detail URLs', () => {
  const show = title('show', { contentType: 'PODCAST_SHOW' });
  const xml = catalogSitemap([
    title('movie'), title('movie'), title('a&<"\'/ space'),
    title('music', { contentType: 'MUSIC', musicFormat: 'music_video' }),
    show,
    title('episode', { contentType: 'PODCAST_EPISODE', podcastShowId: 'show', episodeNumber: 1 }),
    title('orphan', { contentType: 'PODCAST_EPISODE', podcastShowId: 'missing', episodeNumber: 1 }),
    title('draft', { approvalStatus: 'draft' }),
    title('pending', { approvalStatus: 'pending' }),
    title('rejected', { approvalStatus: 'rejected' }),
    title('processing', { status: 'processing' }),
    title('failed', { status: 'errored' }),
    title('unplayable', { muxPlaybackId: '' }),
    title('invalid-music', { contentType: 'MUSIC', musicFormat: 'invalid' }),
  ]);
  const all = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
  // The website's own public pages come first; collections are listed only when they have something to watch.
  assert.deepEqual(all.filter((url) => !/\/(title|series|podcasts)\//.test(url)), [
    'https://watchprotv.com/', ...['movies', 'podcasts', 'music', 'live', 'creators', 'about', 'contact', 'faq', 'terms',
      'privacy', 'acceptable-use-policy', 'dmca-policy', 'sponsors'].map((route) => `https://watchprotv.com/${route}`),
  ]);
  const locations = all.filter((url) => url === 'https://watchprotv.com/' || /\/(title|series|podcasts)\//.test(url));
  assert.deepEqual(locations, [
    'https://watchprotv.com/',
    'https://watchprotv.com/title/a%26%3C%22&apos;%2F%20space',
    'https://watchprotv.com/title/episode',
    'https://watchprotv.com/title/movie',
    'https://watchprotv.com/title/music',
    'https://watchprotv.com/podcasts/show',
  ]);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'));
  // These records carry no dates, so no lastmod is claimed; priority and changefreq are never used.
  assert.equal(/<lastmod>|<priority>|<changefreq>/.test(xml), false);
  assert.equal(/watchprotv\.com\/(admin|profile|player|search|report|my-list|history|activate|api)\b/.test(xml), false);
  // An empty catalog lists the homepage and the informational pages, never empty collections.
  const empty = [...catalogSitemap([]).matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
  assert.equal(empty.some((url) => /\/(movies|series|podcasts|music|cartoons|documentaries)$/.test(url)), false);
  assert.ok(empty.includes('https://watchprotv.com/live'));
});

test('sitemap adds only public series and podcast details and excludes private or held content', () => {
  const seriesEpisode = title('tv-episode', {
    contentType: 'EPISODE', seriesTitle: 'Public Series', seasonNumber: 1, episodeNumber: 1,
  });
  const privateMovie = title('private', { visibility: 'private' });
  const signedMovie = title('signed', { muxPlaybackPolicy: 'signed' });
  const heldMovie = title('held', { rightsHold: true });
  const futureMovie = title('future', { releaseStatus: 'scheduled', releaseAt: '2099-01-01T00:00:00Z' });
  const hiddenShow = title('hidden-show', { contentType: 'PODCAST_SHOW', visibility: 'private' });
  const hiddenPodcastEpisode = title('hidden-episode', {
    contentType: 'PODCAST_EPISODE', podcastShowId: 'hidden-show', episodeNumber: 1,
  });
  const xml = catalogSitemap([
    seriesEpisode, privateMovie, signedMovie, heldMovie, futureMovie, hiddenShow, hiddenPodcastEpisode,
  ]);
  const locations = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1])
    .filter((url) => url === 'https://watchprotv.com/' || /\/(title|series|podcasts)\//.test(url));
  assert.ok(xml.includes('<loc>https://watchprotv.com/series</loc>'));
  assert.deepEqual(locations, [
    'https://watchprotv.com/',
    'https://watchprotv.com/title/tv-episode',
    `https://watchprotv.com/series/${Buffer.from('public series').toString('base64url')}`,
  ]);
  assert.doesNotMatch(xml, /\/player\/|\/podcast\/|\/podcasts|private|signed|held|hidden/);
});

async function serve(context, loadApproved) {
  const app = express();
  app.use('/v1/catalog', createCatalogRouter({ loadApproved }));
  const server = app.listen(0, '127.0.0.1');
  context.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${server.address().port}/v1/catalog`;
}

test('sitemap endpoint returns XML and leaves catalog navigation endpoints intact', async (context) => {
  const base = await serve(context, async () => [title('public'), title('hidden', { status: 'processing' })]);
  const response = await fetch(`${base}/sitemap.xml`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/xml/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.ok((await response.text()).includes('https://watchprotv.com/title/public'));
  assert.deepEqual((await (await fetch(base)).json()).items.map((item) => item.id), ['public']);
  assert.equal((await fetch(`${base}/titles/public`)).status, 200);
  assert.equal((await fetch(`${base}/titles/hidden`)).status, 404);
});

test('catalog failure produces an explicit 503 rather than an incomplete sitemap', async (context) => {
  const logged = [];
  context.mock.method(console, 'error', (...args) => logged.push(args));
  const base = await serve(context, async () => { throw new Error('Catalog unavailable'); });
  const response = await fetch(`${base}/sitemap.xml`);
  assert.equal(response.status, 503);
  assert.match(response.headers.get('content-type'), /^text\/plain/);
  assert.equal(await response.text(), 'The sitemap is temporarily unavailable.');
  assert.equal(logged.length, 1);
});

test('production robots and rewrites preserve public navigation and exclude internal paths', () => {
  const root = path.resolve(__dirname, '..', '..');
  const robots = fs.readFileSync(path.join(root, 'frontend', 'public', 'robots.txt'), 'utf8')
    .replace(/\r\n/g, '\n');
  assert.match(robots, /^User-agent: \*\nAllow: \//);
  for (const route of ['admin', 'profile', 'my-list', 'history', 'report', 'activate', 'search', 'player', 'api/']) {
    assert.ok(robots.includes(`Disallow: /${route}\n`));
  }
  assert.ok(robots.includes('Sitemap: https://watchprotv.com/sitemap.xml'));
  assert.equal(/<html/i.test(robots), false);
  const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  assert.deepEqual(config.rewrites.find((rewrite) => rewrite.source === '/sitemap.xml'), {
    source: '/sitemap.xml', destination: '/api/index?path=v1/catalog/sitemap.xml',
  });
  // No generic SPA fallback: an unknown address gets dist/404.html with HTTP 404 instead of the homepage shell.
  assert.equal(config.rewrites.some((rewrite) => rewrite.destination === '/index.html' && rewrite.source !== '/creators/portal'), false);
  // Public artwork and the catalog reads pages render from are open to crawlers; playback stays closed.
  for (const rule of ['Allow: /api/posters/', 'Allow: /api/social/artwork/', 'Allow: /api/v1/catalog\n',
    'Disallow: /api/v1/catalog/titles/*/playback', 'Allow: /api/videos$']) assert.ok(robots.includes(rule), rule);
  assert.equal(config.headers[0].headers[0].value, 'text/plain; charset=utf-8');
});
