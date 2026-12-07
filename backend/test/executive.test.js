const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyPageUrl, classifyAccount } = require('../src/executive/classify');
const { periodRange, clampToSource, windows } = require('../src/executive/periods');
const { createExecutiveService, summaryCsv, proofCsv, sumSection, toCsv } = require('../src/executive/service');
const { registrationsFor, createMuxSource, onDemandFor } = require('../src/executive/sources');
const { createExecutiveRouter, createExecutiveCronHandler, muxDataCredentials } = require('../src/executive/router');

test('page addresses: only public watchprotv.com pages are audience', () => {
  assert.equal(classifyPageUrl('https://watchprotv.com/player/x'), 'production');
  assert.equal(classifyPageUrl('https://www.watchprotv.com/live'), 'production');
  assert.equal(classifyPageUrl('https://watchprotv.com/live?preview=1'), 'internal');
  assert.equal(classifyPageUrl('https://watchprotv.com/player/x?test=1'), 'internal');
  assert.equal(classifyPageUrl('https://watchprotv.com/admin'), 'internal');
  assert.equal(classifyPageUrl('http://127.0.0.1:5179/live'), 'non-production');
  assert.equal(classifyPageUrl('https://player.mux.com/abc'), 'non-production');
  assert.equal(classifyPageUrl(null), 'unknown');
});

test('accounts: owner aliases, staff domain, admin claim and the staff list are excluded', () => {
  const opts = { ownerEmail: 'Owner@Example.com', staff: { emails: ['helper@gmail.com'], uids: ['u9'] } };
  assert.equal(classifyAccount({ uid: 'a', email: 'owner+test@example.com' }, opts), 'owner');
  assert.equal(classifyAccount({ uid: 'b', email: 'regtest1@watchprotv.com' }, opts), 'staff');
  assert.equal(classifyAccount({ uid: 'c', email: 'x@y.com', customClaims: { admin: true } }, opts), 'staff');
  assert.equal(classifyAccount({ uid: 'd', email: 'Helper@gmail.com' }, opts), 'staff');
  assert.equal(classifyAccount({ uid: 'u9', email: 'z@z.com' }, opts), 'staff');
  assert.equal(classifyAccount({ uid: 'e', email: 'viewer@gmail.com' }, opts), 'viewer');
});

test('periods end on complete days and clamp to a source\'s own start', () => {
  const now = Date.parse('2026-12-07T15:00:00Z');
  assert.deepEqual(periodRange('7d', now), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepEqual(periodRange('ytd', now), { from: '2026-01-01', to: '2026-12-07' });
  assert.deepEqual(clampToSource({ from: '2026-11-01', to: '2026-12-06' }, 'liveAnalytics'), { from: '2026-11-23', to: '2026-12-06', clamped: true });
  assert.equal(clampToSource({ from: '2026-10-01', to: '2026-10-30' }, 'liveAnalytics'), null);
  assert.equal(windows({ from: '2026-01-01', to: '2026-12-31' }, 90).length, 5);
});

test('an unmeasured period is "unavailable", never zero', () => {
  assert.equal(sumSection([], 'mux').status, 'unavailable');
  assert.equal(sumSection([{ date: '2026-12-01', mux: { status: 'unavailable' } }], 'mux').status, 'unavailable');
  const zero = sumSection([{ date: '2026-12-01', mux: { status: 'measured', productionViews: 0, productionHours: 0 } }], 'mux');
  assert.equal(zero.status, 'measured');
  assert.equal(zero.productionViews, 0);
});

test('registrations count viewer accounts only', () => {
  const facts = [{ kind: 'viewer', created: '2026-12-01', lastSignIn: '2026-12-05' }, { kind: 'viewer', created: '2026-11-01', lastSignIn: '2026-11-02' }, { kind: 'staff', created: '2026-12-01' }];
  const r = registrationsFor(facts, '2026-12-01', '2026-12-06');
  assert.deepEqual([r.viewerAccountsTotal, r.newViewerAccounts, r.viewerAccountsSignedIn, r.excludedStaffAccounts], [2, 1, 1, 1]);
});

test('Mux audience: development, Admin and internal sessions are removed; spots are counted apart from content', async () => {
  const pages = [
    { field: 'https://watchprotv.com/player/a', views: 10, total_playing_time: 3_600_000 },
    { field: 'https://watchprotv.com/live', views: 5, total_playing_time: 600_000 },
    { field: 'http://127.0.0.1:5179/live', views: 7, total_playing_time: 1000 },
    { field: 'https://watchprotv.com/admin', views: 2, total_playing_time: 1000 },
  ];
  const spotPages = [{ field: 'https://watchprotv.com/live', views: 2, total_playing_time: 60_000 }];
  const calls = [];
  const client = { data: { metrics: {
    listBreakdownValues(metric, params) { calls.push(params.filters); return (async function* gen() { yield* (params.filters.includes('custom_3:spot') ? spotPages : pages); })(); },
    async getOverallValues() { return { data: { value: 9 } }; },
  } } };
  const a = await createMuxSource(client).audience('2026-12-01', '2026-12-01');
  assert.equal(a.status, 'measured');
  assert.equal(a.productionViews, 13); // 15 production views minus 2 spot views
  assert.equal(a.liveViews, 3);
  assert.equal(a.onDemandViews, 10);
  assert.equal(a.spotViews, 2);
  assert.equal(a.excludedViews, 9);
  assert.equal(a.uniqueViewersUpperBound, 9);
  assert.ok(calls.every((filters) => filters.includes('!custom_4:internal')));
});

test('Mux permission errors are reported as unavailable', async () => {
  const client = { data: { metrics: { listBreakdownValues() { return (async function* gen() { throw Object.assign(new Error('no'), { status: 403 }); })(); }, async getOverallValues() { throw Object.assign(new Error('no'), { status: 403 }); } } } };
  const a = await createMuxSource(client).audience('2026-12-01', '2026-12-01');
  assert.equal(a.status, 'unavailable');
  assert.match(a.reason, /permission/);
});

function memoryStore() {
  const days = new Map();
  return {
    days,
    async getDaily(from, to) { return [...days.values()].filter((d) => d.date >= from && d.date <= to).sort((a, b) => a.date.localeCompare(b.date)); },
    async getDay(date) { return days.get(date) || null; },
    async saveDay(date, sections) {
      const current = days.get(date) || { date };
      const next = { ...current, date };
      for (const [k, v] of Object.entries(sections)) { if (!v) continue; if (v.status === 'unavailable' && current[k]?.status === 'measured') continue; next[k] = v; }
      days.set(date, next); return next;
    },
    async listExternal() { return [{ platform: 'roku', metric: 'installs', value: 45, periodStart: '2026-10-08', periodEnd: '2026-12-05', source: 'Roku', enteredBy: 'x' }]; },
    async listSponsorships() { return [{ advertiser: 'Acme', amountCents: 50000, status: 'paid', bookedOn: '2026-12-03' }]; },
    async getStaff() { return { emails: [], uids: [] }; },
  };
}

function fakes(overrides = {}) {
  const creatives = [{ id: 'sp1', type: 'sponsor', advertiser: 'Acme', title: 'Acme 30', durationSeconds: 30 }, { id: 'pr1', type: 'promo', title: 'Promo', durationSeconds: 15 }];
  return {
    store: memoryStore(),
    mux: {
      async audience() { return { status: 'measured', productionViews: 4, productionHours: 1.5, liveViews: 1, liveHours: 0.1, onDemandViews: 3, onDemandHours: 1.4, spotViews: 1, excludedViews: 2, source: 'Mux Data' }; },
      async uniqueViewers() { return { status: 'measured', value: 3 }; },
      async dimension() { return { status: 'measured', rows: [] }; },
      async spotViewsByCreative() { return { status: 'measured', byCreative: { sp1: 2 } }; },
    },
    listUsers: async () => [{ uid: 'v', email: 'v@gmail.com', metadata: { creationTime: '2026-12-02T12:00:00Z', lastSignInTime: '2026-12-02T12:00:00Z' } }],
    linearAnalytics: {
      async report() { return { totals: { tuneIns: 2, videoStarts: 1, watchSeconds: 120, spotStarts: 1, spotCompletes: 0, uniqueViewers: 1 } }; },
      async creativeReport() { return { creatives: [{ creativeId: 'sp1', starts: 3, completes: 2, days: {} }] }; },
    },
    adMeasurement: { async report() { return { measuredFrom: '2026-11-08', placements: [{ channel: 'display', valid: { requests: 5, served: 2, viewable: 1, clicks: 0 } }] }; } },
    linearStore: {
      async listEntries(fromIso, toIso) { return [
        { id: 'b1', kind: 'break', status: 'approved', startAt: '2026-12-02T01:52:00.000Z', pod: [{ creativeId: 'pr1', durationSeconds: 15 }, { creativeId: 'sp1', durationSeconds: 30 }] },
        { id: 'b2', kind: 'break', status: 'approved', startAt: '2026-12-30T00:00:00.000Z', pod: [{ creativeId: 'sp1', durationSeconds: 30 }] },
        { id: 'b3', kind: 'break', status: 'draft', startAt: '2026-12-03T00:00:00.000Z', pod: [{ creativeId: 'sp1', durationSeconds: 30 }] },
      ].filter((e) => e.startAt >= fromIso && e.startAt < toIso); },
      async listCreatives() { return new Map(creatives.map((c) => [c.id, c])); }, // the real store returns a Map
    },
    getCatalogViewMetrics: async () => [{ title: 'A', websiteViews: 5, websitePlayStarts: 9 }],
    adRevenueTotals: async () => ({ grossRevenueCents: 0, providerImpressions: 0 }),
    now: () => Date.parse('2026-12-07T15:00:00Z'),
    ...overrides,
  };
}

test('snapshots store each source per day and never replace a measured section with an unavailable one', async () => {
  const deps = fakes();
  const service = createExecutiveService(deps);
  await service.snapshotDay('2026-12-02');
  assert.equal(deps.store.days.get('2026-12-02').mux.productionViews, 4);
  deps.mux.audience = async () => ({ status: 'unavailable', reason: 'down' });
  await service.snapshotDay('2026-12-02');
  assert.equal(deps.store.days.get('2026-12-02').mux.status, 'measured');
  const day = await service.snapshotDay('2026-11-01');
  assert.equal(day.live.status, 'unavailable'); // before LIVE measurement began
});

test('summary keeps scheduled placements apart from verified playback and never sums unique viewers', async () => {
  const deps = fakes();
  const service = createExecutiveService(deps);
  await service.snapshotDay('2026-12-02');
  await service.snapshotDay('2026-12-03');
  const s = await service.summary('7d');
  assert.equal(s.audience.website.productionViews, 8);
  assert.equal(s.audience.websiteUniqueViewers.value, 3);
  assert.equal(s.commercials.scheduled.note, 'Scheduled placements, not verified playback.');
  assert.equal(s.commercials.verifiedWeb.starts, 3);
  assert.equal(s.commercials.appsReporting.status, 'unavailable');
  assert.equal(s.platforms.external[0].enteredBy, undefined);
  assert.equal(s.advertising.sponsorshipRevenue.paidCents, 50000);
  const csv = summaryCsv(s);
  assert.match(csv, /appPlayback,not available/);
  assert.match(csv, /Platform: roku,installs,45/);
});

test('proof of play lists scheduled placements with exact times and reports verified starts separately', async () => {
  const service = createExecutiveService(fakes());
  const proof = await service.proofOfPlay({ advertiser: 'acme', from: '2026-12-01', to: '2026-12-31' });
  const times = proof.scheduled.placements.map((p) => [p.scheduledAt, p.status]);
  assert.deepEqual(times[0], ['2026-12-02T01:52:15.000Z', 'aired as scheduled']); // after the 15 s promo
  assert.equal(proof.scheduled.aired, 1);
  assert.equal(proof.scheduled.upcoming, 1);
  assert.equal(times.find((t) => t[1].startsWith('not approved')).length, 2);
  assert.deepEqual([proof.verified[0].starts, proof.verified[0].completes, proof.verified[0].muxWebViews], [3, 2, 2]);
  assert.match(proofCsv(proof), /VERIFIED \(website players\)/);
  await assert.rejects(service.proofOfPlay({ advertiser: 'Nobody', from: '2026-12-01', to: '2026-12-02' }), /No spot matches/);
});

test('CSV cells are quoted and guarded against spreadsheet formulas', () => {
  assert.equal(toCsv(['a'], [['=SUM(A1)'], ['x,y']]), "a\r\n'=SUM(A1)\r\n\"x,y\"");
});

async function call(router, method, url, { body, headers = {} } = {}) {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, text: await res.text(), type: res.headers.get('content-type') };
  } finally { server.close(); }
}

test('the API is Administrator-only and validates platform figures', async () => {
  const deps = fakes();
  const service = createExecutiveService(deps);
  const added = [];
  const store = { ...deps.store, async addExternal(r) { added.push(r); return { id: 'e1', ...r }; } };
  const denied = createExecutiveRouter({ service, store, verifyAdmin: (req, res) => res.status(403).json({ error: 'no' }) });
  assert.equal((await call(denied, 'GET', '/summary')).status, 403);
  const admin = createExecutiveRouter({ service, store, verifyAdmin: (req, res, next) => { req.user = { uid: 'admin' }; next(); } });
  const csv = await call(admin, 'GET', '/summary?period=7d&format=csv');
  assert.equal(csv.status, 200);
  assert.match(csv.type, /text\/csv/);
  assert.equal((await call(admin, 'POST', '/external', { body: { platform: 'roku', metric: 'installs', value: -1, periodStart: '2026-10-08', periodEnd: '2026-12-05', source: 'Roku' } })).status, 400);
  assert.equal((await call(admin, 'POST', '/external', { body: { platform: 'roku', metric: 'installs', value: 45, periodStart: '2026-10-08', periodEnd: '2026-12-05', source: 'Roku App Engagement' } })).status, 201);
  assert.equal(added[0].value, 45);
});

test('the snapshot cron requires the cron secret', async () => {
  const handler = createExecutiveCronHandler({ service: { runSnapshots: async () => ({ ok: true }) }, secret: () => 's3cret', now: () => Date.parse('2026-12-07T11:00:00Z') });
  const res = (statusRef) => ({ set() {}, status(code) { statusRef.code = code; return this; }, json(body) { statusRef.body = body; return this; } });
  const a = {}; await handler({ get: () => 'Bearer wrong' }, res(a)); assert.equal(a.code, 401);
  const b = {}; await handler({ get: () => 'Bearer s3cret' }, res(b)); assert.deepEqual(b.body, { ok: true });
});

test('the snapshot runs at 6 AM Eastern in both standard and daylight time, and skips the other UTC run', async () => {
  const runs = [];
  const handlerAt = (iso) => createExecutiveCronHandler({ service: { runSnapshots: async () => { runs.push(iso); return { ok: true }; } }, secret: () => 's', now: () => Date.parse(iso) });
  const res = (ref) => ({ set() {}, status(c) { ref.code = c; return this; }, json(b) { ref.body = b; return this; } });
  for (const iso of ['2026-12-07T10:00:00Z', '2026-12-07T11:00:00Z', '2026-07-07T10:00:00Z', '2026-07-07T11:00:00Z']) {
    const ref = {}; await handlerAt(iso)({ get: () => 'Bearer s' }, res(ref));
  }
  assert.deepEqual(runs, ['2026-12-07T11:00:00Z', '2026-07-07T10:00:00Z']);
});

test('first-party on-demand totals and per-platform figures are read from daily counters', async () => {
  const r = await onDemandFor(async () => [
    { date: '2026-12-07', playStarts: 3, playStarts__roku: 2, playStarts__web: 1, watchSeconds: 7200, watchSeconds__roku: 7200, completes: 1, completes__roku: 1 },
  ], '2026-12-07', '2026-12-07');
  assert.equal(r.status, 'measured');
  assert.equal(r.playStarts, 3);
  assert.equal(r.watchHours, 2);
  assert.equal(r.byPlatform.roku.playStarts, 2);
  assert.equal((await onDemandFor(async () => { throw new Error('x'); }, 'a', 'b')).status, 'unavailable');
});

test('on-demand daily figures before the counters began are unavailable, not zero', async () => {
  const deps = fakes({ getPlaybackDaily: async () => [] });
  const service = createExecutiveService(deps);
  const s = await service.summary('7d'); // Nov 30 - Dec 6, before 2026-12-07
  assert.equal(s.audience.onDemand.status, 'unavailable');
  const day = await service.snapshotDay('2026-12-07');
  assert.equal(day.onDemand.status, 'measured');
  assert.equal(day.onDemand.playStarts, 0); // a measured day with no plays is a real zero
  assert.doesNotMatch(summaryCsv(s), /measuredDays/);
});

test('Mux Data credentials are trimmed and never swapped', () => {
  const id = '0123abcd-0000-4000-8000-00000000abcd';
  assert.deepEqual(muxDataCredentials({ MUX_DATA_TOKEN_ID: ` ${id}\n`, MUX_DATA_TOKEN_SECRET: 'abcDEF+/=\r\n' }), { tokenId: id, tokenSecret: 'abcDEF+/=' });
  assert.deepEqual(muxDataCredentials({ MUX_DATA_TOKEN_ID: 'secretValue', MUX_DATA_TOKEN_SECRET: id }), { tokenId: 'secretValue', tokenSecret: id });
  assert.equal(muxDataCredentials({ MUX_DATA_TOKEN_ID: '', MUX_DATA_TOKEN_SECRET: 'x' }), null);
});

test('Mux credential check: Data read succeeds and Video is refused for a read-only Data token', async () => {
  const { createMuxSource } = require('../src/executive/sources');
  const refused = Object.assign(new Error('forbidden'), { status: 403 });
  const client = {
    data: { metrics: { getOverallValues: async () => ({ data: { total_views: 42 } }) } },
    video: { assets: { list: async () => { throw refused; } } },
  };
  const ok = await createMuxSource(client, { dedicatedToken: true }).credentialCheck();
  assert.equal(ok.dataRead, 'ok'); assert.equal(ok.videoAccess, 'refused'); assert.equal(ok.views30Days, 42); assert.equal(ok.readOnlyDataToken, true);
  const broad = await createMuxSource({ ...client, video: { assets: { list: async () => ({ data: [] }) } } }, { dedicatedToken: true }).credentialCheck();
  assert.equal(broad.videoAccess, 'allowed'); assert.equal(broad.readOnlyDataToken, false);
  const bad = await createMuxSource({ ...client, data: { metrics: { getOverallValues: async () => { throw Object.assign(new Error('x'), { status: 401 }); } } } }, { dedicatedToken: true }).credentialCheck();
  assert.equal(bad.dataRead, 'failed'); assert.match(bad.dataError, /401/);
});
