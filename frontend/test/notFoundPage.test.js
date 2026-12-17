import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { notFoundPage } from '../src/utils/notFoundPage.js';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('the 404 page is the React shell, kept out of search, without homepage identity', () => {
  const html = notFoundPage(index);
  assert.match(html, /<title>Page not found \| PROtv<\/title>/);
  assert.match(html, /<meta name="robots" content="noindex" \/>/);
  assert.match(html, /<div id="root"><\/div>/);
  assert.match(html, /<script type="module"/);
  assert.doesNotMatch(html, /protv-site-data|og:title|twitter:title|rel="canonical"/);
});

test('the homepage carries Organization and WebSite data that is valid JSON', () => {
  const data = JSON.parse(index.match(/<script type="application\/ld\+json" id="protv-site-data">([^]*?)<\/script>/)[1]);
  assert.deepEqual(data['@graph'].map((item) => item['@type']), ['Organization', 'WebSite']);
  assert.equal(data['@graph'][0].url, 'https://watchprotv.com/');
});
