// Reporting periods for Executive Analytics, in Eastern dates (PROtv's channel time zone).
// Each source declares where its history starts; a period that begins before a source existed is reported from the
// source's own start, and labelled so, never as zero for the missing days.
const { zonedParts } = require('../linear/time');

const PERIODS = ['7d', '30d', '90d', 'ytd', 'lifetime'];

// Earliest date each source holds data for (verified in the Dec 6, 2026 audit).
const SOURCE_STARTS = Object.freeze({
  muxData: '2026-09-08', // Mux Data history visible in the production environment
  liveAnalytics: '2026-11-23', // PROtv LIVE first-party measurement began
  adMeasurement: '2026-11-08', // automatic ad measurement went live (19:47 UTC)
  websiteViews: '2026-11-02', // first-party on-demand view counters (lifetime only)
  registrations: '2026-09-01',
  onDemandDaily: '2026-12-07', // daily first-party on-demand counters (playbackDailyMetrics) began
});

function addDays(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function today(now = Date.now()) { return zonedParts(now).date; }

// Last N days ends yesterday (complete days only); YTD and lifetime run to today.
function periodRange(period, now = Date.now()) {
  const end = today(now);
  if (period === '7d') return { from: addDays(end, -7), to: addDays(end, -1) };
  if (period === '30d') return { from: addDays(end, -30), to: addDays(end, -1) };
  if (period === '90d') return { from: addDays(end, -90), to: addDays(end, -1) };
  if (period === 'ytd') return { from: `${end.slice(0, 4)}-01-01`, to: end };
  if (period === 'lifetime') return { from: '2026-01-01', to: end };
  throw new Error(`Unknown period: ${period}`);
}

// The part of a period a source can answer for, or null when the source has no data in it.
function clampToSource(range, source) {
  const start = SOURCE_STARTS[source];
  if (!start) return { ...range, clamped: false };
  if (range.to < start) return null;
  return range.from < start ? { from: start, to: range.to, clamped: true } : { ...range, clamped: false };
}

// Splits an inclusive date range into windows of at most `days` days (for APIs with a range limit).
function windows(range, days = 90) {
  const out = [];
  let from = range.from;
  while (from <= range.to) {
    const to = addDays(from, days - 1) < range.to ? addDays(from, days - 1) : range.to;
    out.push({ from, to });
    from = addDays(to, 1);
  }
  return out;
}

module.exports = { PERIODS, SOURCE_STARTS, addDays, today, periodRange, clampToSource, windows };
