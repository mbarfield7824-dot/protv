import test from 'node:test';
import assert from 'node:assert/strict';
import { browserOptedOut, isInternalSession, setInternalViewer } from '../src/data/internalTraffic.js';
import { audienceReportPdf, proofOfPlayPdf, pdfText, fmt, usd } from '../src/admin/executiveReports.js';
import { adminDestination } from '../src/admin/commandCenterNavigation.js';

const loc = (href) => { const u = new URL(href); return { hostname: u.hostname, search: u.search, pathname: u.pathname }; };

test('internal sessions: administrators, previews, tests, Admin pages and non-production hosts', () => {
  setInternalViewer(false);
  assert.equal(isInternalSession(loc('https://watchprotv.com/player/x')), false);
  assert.equal(isInternalSession(loc('https://watchprotv.com/live?preview=1')), true);
  assert.equal(isInternalSession(loc('https://watchprotv.com/player/x?test=1')), true);
  assert.equal(isInternalSession(loc('https://watchprotv.com/admin')), true);
  assert.equal(isInternalSession(loc('http://localhost:5173/live')), true);
  assert.equal(isInternalSession(loc('https://protv-abc-pro-tv1.vercel.app/live')), true);
  setInternalViewer(true);
  assert.equal(isInternalSession(loc('https://watchprotv.com/player/x')), true);
  setInternalViewer(false);
});

test('report formatting never turns a missing value into zero', () => {
  assert.equal(fmt(undefined), 'Not available');
  assert.equal(fmt(0), '0');
  assert.equal(usd(undefined), 'Not available');
  assert.equal(usd(12345), '$123.45');
  assert.equal(pdfText('ARÍỌRÍ — “x”'), 'ARIORI — “x”');
});

const summary = {
  period: '30d', range: { from: '2026-11-07', to: '2026-12-06' },
  audience: {
    website: { status: 'measured', productionViews: 424, productionHours: 49, liveViews: 71, liveHours: 1.2, onDemandViews: 353, onDemandHours: 47.8, source: 'Mux Data', coverage: 'website players' },
    live: { status: 'measured', tuneIns: 48, source: 'PROtv LIVE analytics' },
    accounts: { status: 'unavailable', reason: 'Firebase Authentication could not be read.' },
    websiteUniqueViewers: { status: 'measured', value: 292 },
  },
  platforms: { external: [{ platform: 'roku', metric: 'installs', value: 45, periodStart: '2026-10-08', periodEnd: '2026-12-05', source: 'Roku App Engagement' }] },
  commercials: { scheduled: { status: 'measured', placementsAired: 12 }, verifiedWeb: { status: 'measured', starts: 6, completes: 1 } },
  advertising: { thirdParty: { status: 'measured', display: { served: 54 }, video: { served: 0 } } },
};

test('the advertiser PDF builds, and leaves out the internal unique-browser figure', async () => {
  const bytes = await audienceReportPdf(summary);
  assert.ok(bytes.length > 1500);
  const text = Buffer.from(bytes).toString('latin1');
  assert.match(text, /^%PDF-/);
  assert.doesNotMatch(text, /292/);
});

test('the proof-of-play PDF builds', async () => {
  const bytes = await proofOfPlayPdf({
    advertiser: 'Acme', from: '2026-12-01', to: '2026-12-31',
    creatives: [{ title: 'Acme 30', durationSeconds: 30, flightStart: '2026-12-01', flightEnd: '2026-12-31' }],
    scheduled: { aired: 1, upcoming: 0, placements: [{ scheduledAt: '2026-12-02T01:52:15.000Z', spot: 'Acme 30', status: 'aired as scheduled' }] },
    verified: [{ spot: 'Acme 30', starts: 3, completes: 2, muxWebViews: null }],
    definitions: { scheduled: 'Scheduled.', verified: 'Verified.' },
  });
  assert.match(Buffer.from(bytes).toString('latin1'), /^%PDF-/);
});

test('Executive Analytics is in the admin navigation', () => {
  assert.equal(adminDestination('executive-analytics')?.label, 'Executive Analytics');
});

test('Do Not Track and Global Privacy Control switch measurement off; nothing else does', () => {
  assert.equal(browserOptedOut({ navigator: { doNotTrack: '1' } }), true);
  assert.equal(browserOptedOut({ navigator: { doNotTrack: 'yes' } }), true);
  assert.equal(browserOptedOut({ navigator: {}, doNotTrack: '1' }), true);
  assert.equal(browserOptedOut({ navigator: { msDoNotTrack: '1' } }), true);
  assert.equal(browserOptedOut({ navigator: { globalPrivacyControl: true } }), true);
  assert.equal(browserOptedOut({ navigator: { doNotTrack: '0', globalPrivacyControl: false } }), false);
  assert.equal(browserOptedOut({ navigator: { doNotTrack: 'unspecified' } }), false);
  assert.equal(browserOptedOut(null), false);
});
