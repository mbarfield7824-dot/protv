const assert = require('node:assert/strict');
const test = require('node:test');
const { APP_PLATFORMS, appCounts, appReportingSince, liveCounts } = require('../src/playback/viewCounts');

test('app counts cover every app, never the website, and ignore invalid values', () => {
  const counts = appCounts({ websiteViews: 9, websitePlayStarts: 12, firetvViews: 2, firetvPlayStarts: 5, androidViews: 'x', rokuPlayStarts: -1 });
  assert.deepEqual(APP_PLATFORMS, ['roku', 'android', 'ios', 'firetv', 'samsung', 'appletv']);
  assert.deepEqual(counts.firetv, { views: 2, playStarts: 5 });
  assert.deepEqual(counts.android, { views: 0, playStarts: 0 });
  assert.deepEqual(counts.roku, { views: 0, playStarts: 0 });
  assert.equal(counts.web, undefined);
});

test('an app counts from the first day it reported a play, and is null until then', () => {
  const since = appReportingSince([
    { date: '2026-12-23', playStarts__firetv: 3, playStarts__web: 4 },
    { date: '2026-12-22', playStarts__firetv: 1, playStarts__android: 0 },
    { playStarts__ios: 2 },
  ]);
  assert.equal(since.firetv, '2026-12-22');
  assert.equal(since.android, null);
  assert.equal(since.ios, null);
});

test('LIVE plays add up the shards of each requested title, programs only', () => {
  assert.deepEqual(liveCounts(['a', 'b'], [
    { videoId: 'a', kind: 'program', videoStarts: 2, watchSeconds: 60 },
    { videoId: 'a', kind: 'program', videoStarts: 1 },
    { videoId: 'a', kind: 'promo', videoStarts: 9 },
    { videoId: 'other', kind: 'program', videoStarts: 9 },
    { videoId: null, kind: 'program', videoStarts: 9 },
  ]), { a: { plays: 3, watchSeconds: 60 }, b: { plays: 0, watchSeconds: 0 } });
});
