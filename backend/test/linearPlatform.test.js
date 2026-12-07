const test = require('node:test');
const assert = require('node:assert/strict');
const { account, summarize, summarizeCreatives, validateLinearEvent } = require('../src/linear/analytics');

const SESSION = '0b6b1c2e-1f2a-4c3d-8e4f-5a6b7c8d9e0f';
const GUEST = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

test('the optional platform is validated and kept', () => {
  assert.equal(validateLinearEvent({ eventType: 'tune_in', sessionId: SESSION, guestId: GUEST, platform: 'roku' }).platform, 'roku');
  assert.equal(validateLinearEvent({ eventType: 'tune_in', sessionId: SESSION }).platform, undefined);
  assert.throws(() => validateLinearEvent({ eventType: 'tune_in', sessionId: SESSION, platform: 'xbox' }), /Unsupported platform/);
});

test('platform events add per-platform counters alongside the unchanged totals', () => {
  const tune = account({ eventType: 'tune_in', sessionId: SESSION, guestId: GUEST, platform: 'roku' }, { session: null, eventKeyExists: false, viewerKeyExists: false, entry: { id: 'e1' }, now: 1 });
  assert.deepEqual(tune.daily, { tuneIns: 1, uniqueViewers: 1, tuneIns__roku: 1, uniqueViewers__roku: 1 });
  const spot = account({ eventType: 'spot_start', sessionId: SESSION, entryId: 'b1', creativeId: 'c1', platform: 'roku' }, { session: { startedAt: 0 }, eventKeyExists: false, entry: { id: 'b1', pod: [{ creativeId: 'c1' }] }, now: 2 });
  assert.deepEqual(spot.creative, { starts: 1, starts__roku: 1 });
  const legacy = account({ eventType: 'tune_in', sessionId: SESSION }, { session: null, eventKeyExists: false, viewerKeyExists: false, entry: null, now: 1 });
  assert.deepEqual(legacy.daily, { tuneIns: 1 });
});

test('reports break totals down by platform without changing the totals', () => {
  const report = summarize([
    { date: '2026-12-07', tuneIns: 3, tuneIns__roku: 2, tuneIns__web: 1, watchSeconds: 120, watchSeconds__roku: 120 },
    { date: '2026-12-07', tuneIns: 1 },
  ], [], { from: '2026-12-07', to: '2026-12-07' });
  assert.equal(report.totals.tuneIns, 4);
  assert.deepEqual(report.byPlatform, { roku: { tuneIns: 2, watchSeconds: 120 }, web: { tuneIns: 1 } });
  const spots = summarizeCreatives([{ creativeId: 'c1', date: '2026-12-07', starts: 2, starts__roku: 1, completes: 1, completes__roku: 1 }], { from: '2026-12-07', to: '2026-12-07' });
  assert.deepEqual(spots.creatives[0].byPlatform, { roku: { starts: 1, completes: 1 } });
});
