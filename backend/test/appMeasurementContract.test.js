// Contract test: the exact event shapes the Roku, mobile and Fire TV apps send (see each app's measurement module)
// are accepted by the server, counted once, attributed to the right platform and never double-counted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PlaybackTrackingService, validatePlaybackEvent } = require('../src/playback/trackingService');
const { account, validateLinearEvent, summarize } = require('../src/linear/analytics');

const SECRET = 'contract-test-secret-'.padEnd(40, 'x');
const VIDEO = 'creator_contract-title';
const SESSION = '3f1d2c4b-5a6e-4f70-8a9b-0c1d2e3f4a5b';
const GUEST = '7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d';

class MemoryFirestore {
  constructor() { this.docs = new Map([[`videos/${VIDEO}`, { id: VIDEO, title: 'T', approvalStatus: 'approved', status: 'ready', muxPlaybackId: 'mux-id' }]]); this.queue = Promise.resolve(); }
  collection(name) { return { doc: (id) => ({ path: `${name}/${id}`, id }) }; }
  async runTransaction(op) {
    const run = this.queue.then(() => op({
      get: async (ref) => { const v = this.docs.get(ref.path); return { id: ref.id, exists: v !== undefined, data: () => (v === undefined ? undefined : structuredClone(v)) }; },
      create: (ref, v) => { if (this.docs.has(ref.path)) throw new Error('exists'); this.docs.set(ref.path, structuredClone(v)); },
      set: (ref, v, o = {}) => { this.docs.set(ref.path, { ...(o.merge ? this.docs.get(ref.path) || {} : {}), ...structuredClone(v) }); },
      update: (ref, v) => { this.docs.set(ref.path, { ...this.docs.get(ref.path), ...structuredClone(v) }); },
    }));
    this.queue = run.catch(() => {});
    return run;
  }
  dailyRow() { return [...this.docs.entries()].find(([k]) => k.startsWith('playbackDailyMetrics/'))[1]; }
}

// What each app sends for one on-demand view (100 s watched, then the title finishes).
const APP_SEQUENCES = {
  roku: (base) => [{ ...base, eventType: 'play_start' }, { ...base, eventType: 'qualified_view', playedSeconds: 30 }, { ...base, eventType: 'heartbeat', seconds: 60 }, { ...base, eventType: 'heartbeat', seconds: 40 }, { ...base, eventType: 'complete' }],
  android: (base) => [{ ...base, eventType: 'play_start' }, { ...base, eventType: 'qualified_view', playedSeconds: 30 }, { ...base, eventType: 'heartbeat', seconds: 60 }, { ...base, eventType: 'heartbeat', seconds: 40 }, { ...base, eventType: 'complete' }],
  ios: (base) => [{ ...base, eventType: 'play_start' }, { ...base, eventType: 'qualified_view', playedSeconds: 30 }, { ...base, eventType: 'heartbeat', seconds: 60 }, { ...base, eventType: 'heartbeat', seconds: 40 }, { ...base, eventType: 'complete' }],
  firetv: (base) => [{ ...base, eventType: 'play_start' }, { ...base, eventType: 'qualified_view', playedSeconds: 30 }, { ...base, eventType: 'heartbeat', seconds: 60 }, { ...base, eventType: 'heartbeat', seconds: 40 }, { ...base, eventType: 'complete' }],
};

for (const [platform, sequence] of Object.entries(APP_SEQUENCES)) {
  test(`${platform}: an on-demand view is counted once, with watch time and completion, under its platform`, async () => {
    let now = 1_800_000_000_000;
    const db = new MemoryFirestore();
    const service = new PlaybackTrackingService({ db, secret: SECRET, now: () => now });
    const base = { videoId: VIDEO, sessionId: SESSION, guestId: GUEST, platform };
    const steps = sequence(base);
    const gaps = [0, 31_000, 60_000, 40_000, 1_000];
    for (const [i, raw] of steps.entries()) {
      now += gaps[i];
      await service.recordEvent({ event: validatePlaybackEvent(raw), clientAddress: '192.0.2.1' });
    }
    // A retried completion and a repeated start from the same session add nothing.
    await service.recordEvent({ event: validatePlaybackEvent({ ...base, eventType: 'complete' }), clientAddress: '192.0.2.1' });
    await service.recordEvent({ event: validatePlaybackEvent({ ...base, eventType: 'play_start' }), clientAddress: '192.0.2.1' });
    const d = db.dailyRow();
    assert.deepEqual(
      [d[`playStarts__${platform}`], d[`qualifiedViews__${platform}`], d[`watchSeconds__${platform}`], d[`completes__${platform}`], d[`uniqueViewers__${platform}`]],
      [1, 1, 100, 1, 1],
    );
  });
}

test('PROtv LIVE: app tune-ins, program starts, watch time and spot plays are attributed per platform beside the totals', () => {
  const daily = [];
  const program = { id: 'e1', pod: [] };
  const brk = { id: 'b1', pod: [{ creativeId: 'c1' }] };
  for (const platform of ['roku', 'android', 'ios', 'firetv', 'web']) {
    const tune = account(validateLinearEvent({ eventType: 'tune_in', sessionId: SESSION, guestId: GUEST, platform }), { session: null, eventKeyExists: false, viewerKeyExists: false, entry: program, now: 0 });
    const start = account(validateLinearEvent({ eventType: 'video_start', sessionId: SESSION, guestId: GUEST, entryId: 'e1', platform }), { session: { startedAt: 0 }, eventKeyExists: false, entry: program, now: 1000 });
    const beat = account(validateLinearEvent({ eventType: 'heartbeat', sessionId: SESSION, guestId: GUEST, entryId: 'e1', seconds: 60, platform }), { session: { startedAt: 0, lastCreditAt: 1000 }, entry: program, now: 61_000 });
    const spot = account(validateLinearEvent({ eventType: 'spot_start', sessionId: SESSION, guestId: GUEST, entryId: 'b1', creativeId: 'c1', platform }), { session: { startedAt: 0 }, eventKeyExists: false, entry: brk, now: 62_000 });
    const done = account(validateLinearEvent({ eventType: 'spot_complete', sessionId: SESSION, guestId: GUEST, entryId: 'b1', creativeId: 'c1', platform }), { session: { startedAt: 0 }, eventKeyExists: false, entry: brk, now: 92_000 });
    for (const outcome of [tune, start, beat, spot, done]) daily.push({ date: '2026-12-07', ...outcome.daily });
    assert.deepEqual(spot.creative, { starts: 1, [`starts__${platform}`]: 1 });
    assert.deepEqual(done.creative, { completes: 1, [`completes__${platform}`]: 1 });
  }
  const report = summarize(daily, [], { from: '2026-12-07', to: '2026-12-07' });
  assert.equal(report.totals.tuneIns, 5);
  assert.equal(report.totals.watchSeconds, 300);
  for (const platform of ['roku', 'android', 'ios', 'firetv', 'web']) {
    assert.deepEqual(report.byPlatform[platform], { tuneIns: 1, uniqueViewers: 1, videoStarts: 1, watchSeconds: 60, spotStarts: 1, spotCompletes: 1 });
  }
});
