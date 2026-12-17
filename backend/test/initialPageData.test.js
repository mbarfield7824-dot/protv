// Soft 404 fix (2026-12-17): series and Music pages carry their own first-screen data, so they never depend on a
// second request (which a crawler's renderer may not make) and never fall back to a "not found" or "unavailable" state.
const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const { createCatalogRouter } = require('../src/catalog/router');
const { createShortLinkRouters } = require('../src/shortLinks/router');
const { seriesKey } = require('../src/catalog/readModel');
const { initialDataScript } = require('../src/catalog/initialData');

const template = '<!doctype html><html><head><title>PROtv</title><meta name="description" content="Home">'
  + '<script src="/assets/app.js"></script></head><body><div id="root"></div></body></html>';
const ready = { approvalStatus: 'approved', status: 'ready' };
const episode = (number, extra = {}) => ({
  ...ready, id: `ep${number}`, title: `Episode ${number}`, episodeTitle: `Episode ${number}`, contentType: 'EPISODE',
  seriesTitle: 'Public Series', seasonNumber: 1, episodeNumber: number, muxPlaybackId: `ep${number}-playback`,
  description: 'Danger </script><script>alert(1)</script> in Chicago.', createdAt: '2026-11-01T00:00:00Z', ...extra,
});
const records = [
  episode(1), episode(2), episode(3, { releaseStatus: 'scheduled', releaseAt: '2099-01-01T01:00:00Z' }),
  { ...ready, id: 'song', title: 'Alaska to New York', contentType: 'MUSIC', musicFormat: 'music_video', muxPlaybackId: 'song-playback', description: 'A music video.' },
  { ...ready, id: 'draft-song', title: 'Unreleased Song', contentType: 'MUSIC', approvalStatus: 'pending', muxPlaybackId: 'draft-playback' },
];

async function serve(context) {
  const app = express();
  app.use('/v1/catalog', createCatalogRouter({ loadApproved: async () => records, loadHtmlTemplate: async () => template }));
  const { publicRouter } = createShortLinkRouters({
    store: { async get() { return null; } }, loadApproved: async () => records, loadTemplate: async () => template,
  });
  app.use('/links', publicRouter);
  const server = app.listen(0, '127.0.0.1');
  context.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

const embedded = (html) => {
  const match = html.match(/<script type="application\/json" id="protv-initial-data">([^<]*)<\/script>/);
  return match ? JSON.parse(match[1]) : null;
};

test('a series page carries exactly what the series-details request returns for that series', async (context) => {
  const base = await serve(context);
  const key = seriesKey('Public Series');
  const html = await (await fetch(`${base}/v1/catalog/series/${key}/html`)).text();
  const data = embedded(html);
  assert.ok(data, 'the page embeds its first-screen data');
  assert.equal(data.path, `/series/${key}`);
  const api = await (await fetch(`${base}/v1/catalog/series-details`)).json();
  assert.deepEqual(data.seriesDetails.items, api.items.filter((item) => item.key === key));
  assert.ok(data.seriesDetails.items[0].episodes.length >= 2);
  assert.doesNotMatch(html, /<\/script><script>alert/, 'catalog text can never close the script element');
  assert.match(html, /<h1>Public Series<\/h1>/, 'the server summary is still there');
});

test('a series that is not public gets a real 404 and embeds nothing', async (context) => {
  const base = await serve(context);
  const response = await fetch(`${base}/v1/catalog/series/no-such-series/html`);
  assert.equal(response.status, 404);
  assert.equal(embedded(await response.text()), null);
});

test('the Music page carries the same list as the Music catalog request, and nothing unapproved', async (context) => {
  const base = await serve(context);
  const html = await (await fetch(`${base}/links/resolve/music`)).text();
  const data = embedded(html);
  assert.equal(data.path, '/music');
  const api = await (await fetch(`${base}/v1/catalog?view=music`)).json();
  assert.deepEqual(data.music.items, api.items);
  assert.deepEqual(data.music.items.map((item) => item.title), ['Alaska to New York']);
  assert.doesNotMatch(html, /Unreleased Song/);
  assert.match(html, /<h1>Music<\/h1>/);
  const movies = await (await fetch(`${base}/links/resolve/movies`)).text();
  assert.equal(embedded(movies), null, 'other pages are unchanged');
});

test('embedded data is escaped for HTML', () => {
  const script = initialDataScript('/x', { text: '</script><!-- &  ' });
  assert.doesNotMatch(script.slice(0, -'</script>'.length), /<\/script>|<!--|&/);
  assert.deepEqual(JSON.parse(script.match(/>(.*)<\/script>$/)[1]).text, '</script><!-- &  ');
});
