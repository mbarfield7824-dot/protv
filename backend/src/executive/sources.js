// Executive Analytics source collectors. Every metric says whether it was measured, so an unmeasured value is never
// shown as zero, and every figure names its source. Dependencies are injected so each collector is testable.
const { classifyPageUrl, classifyAccount, isLivePage, INTERNAL_TAG } = require('./classify');
const { channelLocalToUtc, zonedParts } = require('../linear/time');
const { addDays } = require('./periods');

const measured = (value, extra = {}) => ({ status: 'measured', ...value, ...extra });
const unavailable = (reason, extra = {}) => ({ status: 'unavailable', reason, ...extra });

// Epoch seconds for the start of an Eastern date and the start of the day after `to`.
function easternEpochRange(from, to) {
  return [Math.floor(Date.parse(channelLocalToUtc(`${from}T00:00`)) / 1000), Math.floor(Date.parse(channelLocalToUtc(`${addDays(to, 1)}T00:00`)) / 1000)];
}

const hours = (ms) => Math.round((Number(ms) || 0) / 36e3) / 100;
// Mux's own error text is safe to show Administrators (it never contains credentials) and makes failures diagnosable.
const muxDetail = (error) => {
  const messages = error?.error?.error?.messages || error?.error?.messages;
  return String(Array.isArray(messages) ? messages.join(' ') : (error?.message || '')).replace(/\s+/g, ' ').slice(0, 200);
};
const muxError = (error) => {
  const status = error?.status || error?.statusCode;
  const detail = muxDetail(error);
  if (status === 401 || status === 403) return `The server Mux access token does not have Mux Data read permission (${status}).`;
  if (status === 400) return `Mux Data refused the request (400): ${detail}`;
  console.error('[executive] Mux Data request failed', { status, detail });
  return `Mux Data could not be reached${status ? ` (${status})` : ''}.`;
};

// ---- Mux Data (website players only until the apps include the Mux Data SDK) ----------------------------------
function createMuxSource(client, { dedicatedToken = false } = {}) {
  async function breakdown(metric, params) {
    const rows = [];
    for await (const row of client.data.metrics.listBreakdownValues(metric, { limit: 1000, ...params })) rows.push(row);
    return rows;
  }
  async function overall(metric, params) {
    return (await client.data.metrics.getOverallValues(metric, params)).data;
  }
  // Views and playing time by audience class for an Eastern date range. Internal-tagged sessions are removed by the
  // custom_4 filter; development, preview and Admin pages are removed by page address.
  async function audience(from, to) {
    const timeframe = easternEpochRange(from, to);
    try {
      const pages = await breakdown('views', { group_by: 'page_url', timeframe, filters: [`!custom_4:${INTERNAL_TAG}`] });
      const spotPages = await breakdown('views', { group_by: 'page_url', timeframe, filters: ['custom_3:spot', `!custom_4:${INTERNAL_TAG}`] });
      const sum = (rows, test) => rows.filter(test).reduce((acc, row) => ({ views: acc.views + (row.views || 0), ms: acc.ms + (row.total_playing_time || 0) }), { views: 0, ms: 0 });
      const prod = (row) => classifyPageUrl(row.field) === 'production';
      const all = sum(pages, () => true);
      const production = sum(pages, prod);
      const live = sum(pages, (row) => prod(row) && isLivePage(row.field));
      const spots = sum(spotPages, prod);
      let uniqueViewers = null;
      try { uniqueViewers = (await overall('unique_viewers', { timeframe, filters: [`!custom_4:${INTERNAL_TAG}`] })).value; } catch { uniqueViewers = null; }
      return measured({
        productionViews: production.views - spots.views, productionHours: hours(production.ms - spots.ms),
        liveViews: live.views - spots.views, liveHours: hours(live.ms - spots.ms),
        onDemandViews: production.views - live.views, onDemandHours: hours(production.ms - live.ms),
        spotViews: spots.views, excludedViews: all.views - production.views,
        uniqueViewersUpperBound: uniqueViewers,
      }, { source: 'Mux Data', coverage: 'website players' });
    } catch (error) {
      return unavailable(muxError(error), { source: 'Mux Data' });
    }
  }
  async function dimension(groupBy, from, to, limit = 15) {
    try {
      const rows = await breakdown('views', {
        group_by: groupBy, timeframe: easternEpochRange(from, to),
        filters: ['!custom_3:spot', `!custom_4:${INTERNAL_TAG}`], order_by: 'views', order_direction: 'desc',
      });
      return measured({ rows: rows.slice(0, limit).map((row) => ({ value: row.field, views: row.views || 0, hours: hours(row.total_playing_time) })) }, { source: 'Mux Data', coverage: 'website players' });
    } catch (error) { return unavailable(muxError(error), { source: 'Mux Data' }); }
  }
  async function spotViewsByCreative(creativeIds, from, to) {
    try {
      const rows = await breakdown('views', { group_by: 'video_id', timeframe: easternEpochRange(from, to), filters: ['custom_3:spot', `!custom_4:${INTERNAL_TAG}`] });
      const wanted = new Set(creativeIds.map((id) => `spot:${id}`));
      return measured({ byCreative: Object.fromEntries(rows.filter((row) => wanted.has(row.field)).map((row) => [row.field.slice(5), row.views || 0])) }, { source: 'Mux Data', coverage: 'website players' });
    } catch (error) { return unavailable(muxError(error), { source: 'Mux Data' }); }
  }
  async function uniqueViewers(from, to) {
    try { return measured({ value: (await overall('unique_viewers', { timeframe: easternEpochRange(from, to), filters: [`!custom_4:${INTERNAL_TAG}`] })).value }, { source: 'Mux Data', coverage: 'website browsers (anonymous; not people)' }); }
    catch (error) { return unavailable(muxError(error), { source: 'Mux Data' }); }
  }
  // Authentication and permission check (no writes): a Mux Data read must succeed; a Mux Video read must be refused,
  // which shows the token is limited to Mux Data. The 30-day view count confirms which environment it belongs to.
  async function credentialCheck() {
    const result = { checkedAt: new Date().toISOString(), dedicatedToken };
    try {
      const data = await overall('views', { timeframe: ['30:days'] });
      result.dataRead = 'ok';
      result.views30Days = data?.total_views ?? data?.value ?? null;
    } catch (error) {
      result.dataRead = 'failed';
      result.dataError = muxError(error);
    }
    try {
      await client.video.assets.list({ limit: 1 });
      result.videoAccess = 'allowed';
    } catch (error) {
      const status = error?.status || error?.statusCode;
      result.videoAccess = status === 401 || status === 403 ? 'refused' : `unknown${status ? ` (${status})` : ''}`;
    }
    result.readOnlyDataToken = dedicatedToken && result.dataRead === 'ok' && result.videoAccess === 'refused';
    return result;
  }
  return { audience, dimension, spotViewsByCreative, uniqueViewers, credentialCheck };
}

// ---- Firebase Authentication (counts only) ------------------------------------------------------------------------
async function accountFacts(listUsers, { ownerEmail, staff }) {
  const users = await listUsers();
  return users.map((user) => ({
    kind: classifyAccount(user, { ownerEmail, staff }),
    created: user.metadata?.creationTime ? zonedParts(Date.parse(user.metadata.creationTime)).date : null,
    lastSignIn: user.metadata?.lastSignInTime ? zonedParts(Date.parse(user.metadata.lastSignInTime)).date : null,
  }));
}

function registrationsFor(facts, from, to) {
  const viewers = facts.filter((fact) => fact.kind === 'viewer');
  const inRange = (date) => date && date >= from && date <= to;
  return measured({
    viewerAccountsTotal: viewers.filter((fact) => fact.created && fact.created <= to).length,
    newViewerAccounts: viewers.filter((fact) => inRange(fact.created)).length,
    viewerAccountsSignedIn: viewers.filter((fact) => inRange(fact.lastSignIn)).length,
    excludedStaffAccounts: facts.filter((fact) => fact.kind !== 'viewer').length,
  }, { source: 'Firebase Authentication', note: 'Staff domain, owner addresses, admin accounts and the staff list are excluded. Sign-in date is a weak activity signal.' });
}

// ---- First-party PROtv LIVE, spots and ad measurement ------------------------------------------------------------
async function liveFor(linearAnalytics, from, to) {
  try {
    const report = await linearAnalytics.report({ from, to });
    const t = report.totals || {};
    return measured({ tuneIns: t.tuneIns || 0, videoStarts: t.videoStarts || 0, watchMinutes: Math.round((t.watchSeconds || 0) / 6) / 10, spotStarts: t.spotStarts || 0, spotCompletes: t.spotCompletes || 0, dailyUniqueViewersSummed: t.uniqueViewers || 0 },
      { source: 'PROtv LIVE analytics', coverage: 'website players (apps do not report yet)' });
  } catch { return unavailable('PROtv LIVE analytics could not be read.', { source: 'PROtv LIVE analytics' }); }
}

async function adsFor(adMeasurement, from, to) {
  try {
    const report = await adMeasurement.report({ from, to });
    const sum = (channel) => report.placements.filter((p) => p.channel === channel).reduce((acc, p) => {
      for (const key of ['requests', 'served', 'viewable', 'clicks', 'starts', 'completes']) acc[key] += p.valid[key] || 0;
      return acc;
    }, { requests: 0, served: 0, viewable: 0, clicks: 0, starts: 0, completes: 0 });
    return measured({ display: sum('display'), video: sum('video'), measuredFrom: report.measuredFrom }, { source: 'PROtv ad measurement', note: 'Valid traffic only; test and invalid traffic excluded.' });
  } catch { return unavailable('Ad measurement could not be read.', { source: 'PROtv ad measurement' }); }
}

// Scheduled spot placements in breaks and countdowns, with the second each spot is scheduled to start.
async function placementsFor(linearStore, from, to, { creativeIds = null } = {}) {
  const placements = [];
  const seen = new Set();
  let start = from;
  while (start <= to) {
    const end = addDays(start, 29) < to ? addDays(start, 29) : to;
    const entries = await linearStore.listEntries(channelLocalToUtc(`${start}T00:00`), channelLocalToUtc(`${addDays(end, 1)}T00:00`));
    for (const entry of entries) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      let offset = 0;
      for (const spot of entry.pod || []) {
        if (!creativeIds || creativeIds.includes(spot.creativeId)) {
          placements.push({ entryId: entry.id, entryKind: entry.kind, entryStatus: entry.status, creativeId: spot.creativeId, durationSeconds: spot.durationSeconds, scheduledAt: new Date(Date.parse(entry.startAt) + offset * 1000).toISOString() });
        }
        offset += spot.durationSeconds;
      }
    }
    start = addDays(end, 1);
  }
  return placements;
}

// First-party on-demand counters (playbackDailyMetrics), totals and per platform. Watch time and completions are
// reported only by players that send heartbeats and completions (the apps); the website relies on Mux for those.
const ON_DEMAND_FIELDS = ['playStarts', 'qualifiedViews', 'watchSeconds', 'completes', 'uniqueViewers'];
async function onDemandFor(getPlaybackDaily, from, to) {
  try {
    const rows = await getPlaybackDaily(from, to);
    const totals = Object.fromEntries(ON_DEMAND_FIELDS.map((f) => [f, 0]));
    const byPlatform = {};
    for (const row of rows) {
      for (const [key, value] of Object.entries(row)) {
        const split = key.match(/^([A-Za-z]+)__([a-z]+)$/);
        if (split && ON_DEMAND_FIELDS.includes(split[1])) {
          const p = byPlatform[split[2]] || (byPlatform[split[2]] = Object.fromEntries(ON_DEMAND_FIELDS.map((f) => [f, 0])));
          p[split[1]] += Number(value) || 0;
        } else if (ON_DEMAND_FIELDS.includes(key)) totals[key] += Number(value) || 0;
      }
    }
    return measured({ ...totals, watchHours: Math.round(totals.watchSeconds / 36) / 100, byPlatform }, { source: 'PROtv first-party playback', coverage: 'players that report (see platform coverage)', note: 'Daily unique viewers are per day and platform; they are not added across days.' });
  } catch { return unavailable('First-party on-demand counters could not be read.', { source: 'PROtv first-party playback' }); }
}

module.exports = { onDemandFor, ON_DEMAND_FIELDS, measured, unavailable, easternEpochRange, createMuxSource, accountFacts, registrationsFor, liveFor, adsFor, placementsFor, hours };
