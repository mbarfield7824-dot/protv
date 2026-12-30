const assert = require('node:assert/strict');
const test = require('node:test');
const { inProminenceOrder } = require('../src/catalog/prominence');
const { browse } = require('../src/catalog/readModel');

const base = { contentType: 'MOVIE', approvalStatus: 'approved', status: 'ready', muxPlaybackId: 'p', category: 'Drama' };
const records = [
  { ...base, id: '1old', title: 'Classic 1938', year: 1938, copyrightStatus: 'public-domain', approvedAt: '2026-12-28T00:00:00Z' },
  { ...base, id: '2old', title: 'Classic, no year', copyrightStatus: 'public-domain' },
  { ...base, id: '3old', title: 'Classic 1962', year: 1962, copyrightStatus: 'unknown' },
  { ...base, id: '4own', title: 'PROtv title', year: 2025, copyrightStatus: 'owned' },
  { ...base, id: 'creator_a', title: 'Creator, premiered earlier', approvedAt: '2026-12-20T00:00:00Z', releaseAt: '2026-12-21T00:00:00Z' },
  { ...base, id: 'creator_b', title: 'Creator, newest premiere', approvedAt: { _seconds: 1765000000 }, releaseAt: '2026-12-27T01:00:00.000Z' },
];
const expected = ['creator_b', 'creator_a', '4own', '3old', '1old', '2old'];

test('creators under agreement lead, newest first; older films close the list, oldest last', () => {
  assert.deepEqual(inProminenceOrder(records).map((item) => item.id), expected);
  assert.deepEqual(inProminenceOrder([...records].reverse()).map((item) => item.id), expected);
});

test('GREENSBORO, a PROtv Original, leads even newer creator titles and is dated, newest episode first', () => {
  const gso = (id, releaseAt) => ({ ...base, id, contentType: 'EPISODE', seriesTitle: 'GREENSBORO', seasonNumber: 1, episodeNumber: 1, releaseAt });
  const items = browse([...records, gso('g1', '2026-12-01T01:00:00Z'), gso('g2', '2026-12-08T01:00:00Z')], { view: 'all' });
  assert.deepEqual(items.map((item) => item.id), ['g2', 'g1', ...expected]);
  assert.equal(items[0].publishedAt, '2026-12-08T01:00:00.000Z');
});

test('the shared app feed uses that order, loses no title and dates only creator titles', () => {
  const items = browse(records, { view: 'all' });
  assert.deepEqual(items.map((item) => item.id), expected);
  assert.equal(items[0].publishedAt, '2026-12-27T01:00:00.000Z');
  assert.ok(items.slice(2).every((item) => !('publishedAt' in item)));
});
