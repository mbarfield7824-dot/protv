// Executive Analytics service: daily snapshots, period summaries, sponsor proof of play and report exports.
//
// Counting rules (see the approved plan, document 11 B3):
// - Additive figures (views, hours, tune-ins, starts, impressions, new accounts) are summed from daily snapshots.
// - Unique viewers are never summed across days or platforms; they come straight from Mux for the exact period, and
//   only for website browsers. Store figures (Roku, Google Play, Apple, Amazon, Samsung) are shown per platform.
// - A commercial is "scheduled" when it is in an approved break; it is "verified" only when a player reported it.
const { PERIODS, SOURCE_STARTS, periodRange, clampToSource, addDays, today } = require('./periods');
const { measured, unavailable, accountFacts, registrationsFor, liveFor, adsFor, placementsFor, onDemandFor } = require('./sources');

// The PROtv LIVE store returns spots as a Map keyed by id.
const creativeList = (value) => (value instanceof Map ? [...value.values()] : Array.isArray(value) ? value : []);

const ADDITIVE = {
  mux: ['productionViews', 'productionHours', 'liveViews', 'liveHours', 'onDemandViews', 'onDemandHours', 'spotViews', 'excludedViews'],
  live: ['tuneIns', 'videoStarts', 'watchMinutes', 'spotStarts', 'spotCompletes'],
  registrations: ['newViewerAccounts'],
  onDemand: ['playStarts', 'qualifiedViews', 'watchSeconds', 'completes'],
};

// What each platform can report today. Update when an app release adds measurement.
const PLATFORM_COVERAGE = [
  { platform: 'web', label: 'Website', mux: true, onDemand: 'play starts and qualified views (watch time from Mux)', live: true, spots: true },
  { platform: 'roku', label: 'Roku', mux: false, onDemand: 'not yet (release pending)', live: false, spots: false },
  { platform: 'ios', label: 'iPhone/iPad', mux: false, onDemand: 'not yet (release pending)', live: false, spots: false },
  { platform: 'android', label: 'Android', mux: false, onDemand: 'not yet (release pending)', live: false, spots: false },
  { platform: 'firetv', label: 'Fire TV', mux: false, onDemand: 'not yet (release pending)', live: false, spots: false },
  { platform: 'samsung', label: 'Samsung TV', mux: false, onDemand: 'not yet (app not published)', live: false, spots: false },
  { platform: 'appletv', label: 'Apple TV', mux: false, onDemand: 'not yet (release pending)', live: false, spots: false },
];

function sumSection(days, key) {
  const fields = ADDITIVE[key];
  const measuredDays = days.filter((day) => day[key]?.status === 'measured');
  if (!measuredDays.length) return unavailable('No measured days in this period.', { measuredDays: 0 });
  const totals = Object.fromEntries(fields.map((field) => [field, Math.round(measuredDays.reduce((sum, day) => sum + (Number(day[key][field]) || 0), 0) * 100) / 100]));
  return measured(totals, { measuredDays: measuredDays.length, firstDay: measuredDays[0].date, lastDay: measuredDays[measuredDays.length - 1].date, source: measuredDays[0][key].source, coverage: measuredDays[0][key].coverage });
}

function createExecutiveService({ store, mux, listUsers, getPlaybackDaily = async () => [], linearAnalytics, adMeasurement, linearStore, getCatalogViewMetrics, adRevenueTotals, ownerEmail = '', now = () => Date.now() }) {
  async function facts() { return accountFacts(listUsers, { ownerEmail, staff: await store.getStaff() }); }

  // One day's aggregate snapshot. Sections a source cannot reach are stored as unavailable, never as zero.
  async function snapshotDay(date, cachedFacts = null) {
    const muxSection = date >= SOURCE_STARTS.muxData ? await mux.audience(date, date) : unavailable('Before Mux Data history.');
    const live = date >= SOURCE_STARTS.liveAnalytics ? await liveFor(linearAnalytics, date, date) : unavailable('Before PROtv LIVE measurement began (2026-11-23).');
    const ads = date >= SOURCE_STARTS.adMeasurement ? await adsFor(adMeasurement, date, date) : unavailable('Before ad measurement began (2026-11-08).');
    let registrations;
    try { registrations = registrationsFor(cachedFacts || await facts(), date, date); } catch { registrations = unavailable('Firebase Authentication could not be read.'); }
    const onDemand = date >= SOURCE_STARTS.onDemandDaily ? await onDemandFor(getPlaybackDaily, date, date) : unavailable('Before daily on-demand counters began (2026-12-07).');
    return store.saveDay(date, { mux: muxSection, live, ads, registrations, onDemand, capturedAt: { status: 'measured', at: new Date(now()).toISOString() } });
  }

  // Daily cron: yesterday plus any of the previous `days` that are missing or incomplete (Mux keeps a limited history).
  async function runSnapshots({ days = 7, force = false } = {}) {
    const end = addDays(today(now()), -1);
    const accountList = await facts().catch(() => null);
    const results = [];
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const date = addDays(end, -offset);
      const existing = await store.getDay(date);
      const complete = existing && ['mux', 'live', 'registrations'].every((key) => existing[key]?.status === 'measured' || (key === 'live' && date < SOURCE_STARTS.liveAnalytics));
      if (complete && !force && date !== end) { results.push({ date, skipped: true }); continue; }
      const saved = await snapshotDay(date, accountList);
      results.push({ date, mux: saved.mux?.status, live: saved.live?.status, registrations: saved.registrations?.status });
    }
    return { end, results };
  }

  async function summary(period) {
    if (!PERIODS.includes(period)) throw Object.assign(new Error('Unknown period.'), { status: 400 });
    const range = periodRange(period, now());
    const days = await store.getDaily(range.from, range.to);
    const muxRange = clampToSource(range, 'muxData');
    const within90 = muxRange && Date.parse(range.to) - Date.parse(muxRange.from) <= 95 * 86_400_000;
    const [uniqueViewers, titles, devices, countries, regions] = within90
      ? await Promise.all([
        mux.uniqueViewers(muxRange.from, range.to), mux.dimension('video_title', muxRange.from, range.to, 10),
        mux.dimension('viewer_device_category', muxRange.from, range.to, 6), mux.dimension('country', muxRange.from, range.to, 10),
        mux.dimension('region', muxRange.from, range.to, 10),
      ])
      : Array(5).fill(unavailable('Longer than Mux Data history; unique viewers cannot be added across days.'));

    let accounts;
    try { accounts = registrationsFor(await facts(), range.from, range.to); } catch { accounts = unavailable('Firebase Authentication could not be read.'); }

    const liveRange = clampToSource(range, 'liveAnalytics');
    const adsRange = clampToSource(range, 'adMeasurement');
    const [ads, creatives, placements, catalogViews, external, sponsorships, providerRevenue, liveReport] = await Promise.all([
      adsRange ? adsFor(adMeasurement, adsRange.from, adsRange.to) : unavailable('Before ad measurement began.'),
      liveRange ? linearAnalytics.creativeReport({ from: liveRange.from, to: liveRange.to }).catch(() => null) : null,
      placementsFor(linearStore, range.from < '2026-11-01' ? '2026-11-01' : range.from, range.to).catch(() => null),
      getCatalogViewMetrics().catch(() => null),
      store.listExternal().catch(() => []),
      store.listSponsorships().catch(() => []),
      adRevenueTotals().catch(() => null),
      liveRange ? linearAnalytics.report({ from: liveRange.from, to: liveRange.to }).catch(() => null) : null,
    ]);
    const allCreatives = creativeList(await linearStore.listCreatives().catch(() => []));
    const creativeType = new Map(allCreatives.map((creative) => [creative.id, creative]));
    const past = (placements || []).filter((p) => p.entryStatus === 'approved' && Date.parse(p.scheduledAt) <= now());
    const byType = (list) => list.reduce((acc, p) => { const type = creativeType.get(p.creativeId)?.type || 'unknown'; acc[type] = (acc[type] || 0) + 1; return acc; }, {});
    const inPeriod = (date) => date && date >= range.from && date <= range.to;
    const booked = sponsorships.filter((s) => inPeriod(s.bookedOn));

    return {
      period, range, generatedAt: new Date(now()).toISOString(),
      audience: {
        website: sumSection(days, 'mux'),
        websiteUniqueViewers: uniqueViewers,
        live: sumSection(days, 'live'),
        liveByPlatform: liveReport ? measured({ rows: Object.entries(liveReport.byPlatform || {}).map(([platform, c]) => ({ platform, tuneIns: c.tuneIns || 0, videoStarts: c.videoStarts || 0, watchMinutes: Math.round((c.watchSeconds || 0) / 6) / 10, spotStarts: c.spotStarts || 0, spotCompletes: c.spotCompletes || 0 })) }, { source: 'PROtv LIVE analytics', note: 'Events from before platform reporting (Dec 7, 2026) are in the totals only.' }) : unavailable('Before PROtv LIVE measurement began.'),
        accounts,
        onDemand: clampToSource(range, 'onDemandDaily')
          ? await onDemandFor(getPlaybackDaily, clampToSource(range, 'onDemandDaily').from, range.to)
          : unavailable('Before daily on-demand counters began (2026-12-07).'),
      },
      coverage: PLATFORM_COVERAGE.map((row) => ({
        ...row,
        liveEventsInPeriod: liveReport?.byPlatform?.[row.platform]?.tuneIns || 0,
      })),
      content: {
        topTitlesWebsite: titles,
        websiteQualifiedViewsLifetime: catalogViews ? measured({ rows: catalogViews.slice().sort((a, b) => b.websiteViews - a.websiteViews).slice(0, 10).map((row) => ({ title: row.seriesTitle ? `${row.seriesTitle}: ${row.title}` : row.title, qualifiedViews: row.websiteViews, playStarts: row.websitePlayStarts })) }, { source: 'PROtv website first-party', note: 'Signed-in website viewers, lifetime since 2026-11-02.' }) : unavailable('Website view counters could not be read.'),
      },
      platforms: {
        devices, countries, regions,
        external: external.map(({ enteredBy, ...rest }) => rest),
      },
      commercials: {
        scheduled: placements ? measured({ placementsAired: past.length, placementsUpcoming: (placements.length - past.length), airedByType: byType(past) }, { source: 'PROtv LIVE approved schedule', note: 'Scheduled placements, not verified playback.' }) : unavailable('The schedule could not be read.'),
        verifiedWeb: creatives ? measured({ starts: creatives.creatives.reduce((s, c) => s + c.starts, 0), completes: creatives.creatives.reduce((s, c) => s + c.completes, 0) }, { source: 'PROtv LIVE spot measurement', coverage: 'website players only' }) : unavailable('Before PROtv LIVE measurement began, or unreadable.'),
        muxSpotViews: sumSection(days, 'mux').status === 'measured' ? measured({ views: sumSection(days, 'mux').spotViews }, { source: 'Mux Data', coverage: 'website players' }) : unavailable('No Mux snapshots in this period.'),
        appsReporting: unavailable('Roku, Android, iPhone/iPad and Fire TV apps do not report commercial playback yet (Phase 2).'),
      },
      advertising: {
        thirdParty: ads,
        sponsorshipRevenue: measured({ bookings: booked.length, bookedCents: booked.reduce((s, b) => s + (Number(b.amountCents) || 0), 0), paidCents: booked.filter((b) => b.status === 'paid').reduce((s, b) => s + (Number(b.amountCents) || 0), 0) }, { source: 'Executive sponsorship records', note: booked.length ? '' : 'No sponsorship bookings recorded in this period.' }),
        providerRevenueLifetime: providerRevenue ? measured(providerRevenue, { source: 'Ad provider revenue webhook' }) : unavailable('Provider revenue could not be read.'),
      },
      daily: days.map((day) => ({
        date: day.date,
        websiteViews: day.mux?.status === 'measured' ? day.mux.productionViews : null,
        websiteHours: day.mux?.status === 'measured' ? day.mux.productionHours : null,
        liveTuneIns: day.live?.status === 'measured' ? day.live.tuneIns : null,
        newViewerAccounts: day.registrations?.status === 'measured' ? day.registrations.newViewerAccounts : null,
        capturedAt: day.capturedAt?.at || null,
      })),
    };
  }

  // Sponsor proof of play: every scheduled placement of the sponsor's spots, and what players actually reported.
  async function proofOfPlay({ advertiser, creativeId, from, to }) {
    const creatives = creativeList(await linearStore.listCreatives()).filter((c) => (creativeId ? c.id === creativeId : (advertiser && String(c.advertiser || '').toLowerCase() === String(advertiser).toLowerCase())));
    if (!creatives.length) throw Object.assign(new Error('No spot matches this advertiser or spot.'), { status: 404 });
    const ids = creatives.map((c) => c.id);
    const placements = await placementsFor(linearStore, from, to, { creativeIds: ids });
    const liveRange = clampToSource({ from, to }, 'liveAnalytics');
    const report = liveRange ? await linearAnalytics.creativeReport({ from: liveRange.from, to: liveRange.to }) : { creatives: [] };
    const muxSpots = await mux.spotViewsByCreative(ids, from, to);
    const at = now();
    const rows = placements.map((p) => {
      const creative = creatives.find((c) => c.id === p.creativeId);
      return {
        scheduledAt: p.scheduledAt, creativeId: p.creativeId, spot: creative?.title || '', advertiser: creative?.advertiser || '',
        durationSeconds: p.durationSeconds, breakKind: p.entryKind,
        status: p.entryStatus !== 'approved' ? 'not approved (will not air)' : Date.parse(p.scheduledAt) > at ? 'scheduled' : 'aired as scheduled',
      };
    });
    const verified = ids.map((id) => {
      const row = (report.creatives || []).find((c) => c.creativeId === id);
      return { creativeId: id, spot: creatives.find((c) => c.id === id)?.title || '', starts: row?.starts || 0, completes: row?.completes || 0, days: row?.days || {}, muxWebViews: muxSpots.status === 'measured' ? (muxSpots.byCreative[id] || 0) : null };
    });
    return {
      advertiser: advertiser || creatives[0].advertiser || '', from, to, generatedAt: new Date(at).toISOString(),
      creatives: creatives.map((c) => ({ id: c.id, title: c.title, type: c.type, advertiser: c.advertiser, durationSeconds: c.durationSeconds, flightStart: c.flightStart, flightEnd: c.flightEnd })),
      scheduled: { placements: rows, aired: rows.filter((r) => r.status === 'aired as scheduled').length, upcoming: rows.filter((r) => r.status === 'scheduled').length },
      verified, muxStatus: muxSpots.status,
      definitions: {
        scheduled: 'A placement in an approved PROtv LIVE break at the time shown. "Aired as scheduled" means the time has passed; PROtv LIVE is server-timed, so every viewer tuned in at that moment received the spot.',
        verified: 'Spot starts and completions reported by players. Website players only until the TV and mobile apps are updated; this is a floor, not total delivery.',
      },
    };
  }

  async function muxStatus() {
    if (!mux?.credentialCheck) return { dataRead: 'not configured' };
    return mux.credentialCheck();
  }

  return { snapshotDay, runSnapshots, summary, proofOfPlay, muxStatus };
}

// ---- CSV ---------------------------------------------------------------------------------------------------------
const cell = (value) => {
  if (value === null || value === undefined) return '';
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; // spreadsheet formula injection guard
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const toCsv = (header, rows) => [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');

function summaryCsv(summary) {
  const rows = [];
  const add = (section, metric, value, data) => rows.push([summary.period, summary.range.from, summary.range.to, section, metric,
    data?.status === 'measured' ? value : 'not available', data?.source || '', data?.coverage || '', data?.status === 'measured' ? (data.note || '') : (data?.reason || '')]);
  const sections = [['Website (Mux)', summary.audience.website], ['PROtv LIVE (first-party)', summary.audience.live], ['Accounts', summary.audience.accounts]];
  for (const [label, data] of sections) {
    if (data?.status !== 'measured') { add(label, 'all', '', data); continue; }
    for (const [key, value] of Object.entries(data)) if (typeof value === 'number' && key !== 'measuredDays') add(label, key, value, data);
  }
  add('Website (Mux)', 'uniqueBrowsers', summary.audience.websiteUniqueViewers?.value, summary.audience.websiteUniqueViewers);
  add('Commercials', 'scheduledPlacementsAired', summary.commercials.scheduled?.placementsAired, summary.commercials.scheduled);
  add('Commercials', 'verifiedStartsWeb', summary.commercials.verifiedWeb?.starts, summary.commercials.verifiedWeb);
  add('Commercials', 'verifiedCompletesWeb', summary.commercials.verifiedWeb?.completes, summary.commercials.verifiedWeb);
  add('Commercials', 'appPlayback', '', summary.commercials.appsReporting);
  const ads = summary.advertising.thirdParty;
  if (ads?.status === 'measured') for (const ch of ['display', 'video']) for (const [k, v] of Object.entries(ads[ch])) add('Third-party ads', `${ch}.${k}`, v, ads);
  else add('Third-party ads', 'all', '', ads);
  add('Revenue', 'sponsorshipBookedUSD', (summary.advertising.sponsorshipRevenue.bookedCents / 100).toFixed(2), summary.advertising.sponsorshipRevenue);
  add('Revenue', 'sponsorshipPaidUSD', (summary.advertising.sponsorshipRevenue.paidCents / 100).toFixed(2), summary.advertising.sponsorshipRevenue);
  for (const ext of summary.platforms.external || []) rows.push([summary.period, ext.periodStart, ext.periodEnd, `Platform: ${ext.platform}`, ext.metric, ext.value, ext.source, '', ext.note || '']);
  return toCsv(['period', 'from', 'to', 'section', 'metric', 'value', 'source', 'coverage', 'note'], rows);
}

function dailyCsv(summary) {
  return toCsv(['date', 'website_views', 'website_hours', 'live_tune_ins', 'new_viewer_accounts'],
    summary.daily.map((d) => [d.date, d.websiteViews ?? 'not available', d.websiteHours ?? 'not available', d.liveTuneIns ?? 'not available', d.newViewerAccounts ?? 'not available']));
}

function proofCsv(proof) {
  const rows = proof.scheduled.placements.map((p) => [p.scheduledAt, p.advertiser, p.spot, p.creativeId, p.durationSeconds, p.breakKind, p.status]);
  const verified = proof.verified.map((v) => ['VERIFIED (website players)', proof.advertiser, v.spot, v.creativeId, '', `starts=${v.starts}`, `completes=${v.completes}; muxWebViews=${v.muxWebViews ?? 'not available'}`]);
  return toCsv(['scheduled_at_utc', 'advertiser', 'spot', 'creative_id', 'seconds', 'break', 'status'], [...rows, ...verified]);
}

module.exports = { PLATFORM_COVERAGE, createExecutiveService, summaryCsv, dailyCsv, proofCsv, sumSection, toCsv };
