const { PLATFORM_COUNTERS } = require('./trackingService');

const APP_PLATFORMS = Object.keys(PLATFORM_COUNTERS).filter((platform) => platform !== 'web');
const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : 0);

// Lifetime app counters of one playbackTitleMetrics document, per platform. Website counters are separate fields.
function appCounts(metrics = {}) {
  return Object.fromEntries(APP_PLATFORMS.map((platform) => {
    const { views, playStarts } = PLATFORM_COUNTERS[platform];
    return [platform, { views: count(metrics[views]), playStarts: count(metrics[playStarts]) }];
  }));
}

// The first Eastern date each app reported a play (playbackDailyMetrics); null means it has not reported yet.
function appReportingSince(days) {
  return Object.fromEntries(APP_PLATFORMS.map((platform) => {
    const dates = days.filter((day) => typeof day.date === 'string' && count(day[`playStarts__${platform}`])).map((day) => day.date);
    return [platform, dates.sort()[0] || null];
  }));
}

// PROtv LIVE plays and watched seconds per title, from the sharded linearProgramMetrics documents. A LIVE play is the
// program starting on someone's screen, however briefly, so it is never added to on-demand views.
function liveCounts(titleIds, shards) {
  const totals = Object.fromEntries(titleIds.map((id) => [id, { plays: 0, watchSeconds: 0 }]));
  for (const shard of shards) {
    const total = Object.hasOwn(totals, shard.videoId) ? totals[shard.videoId] : null;
    if (!total || (shard.kind || 'program') !== 'program') continue;
    total.plays += count(shard.videoStarts);
    total.watchSeconds += count(shard.watchSeconds);
  }
  return totals;
}

module.exports = { liveCounts, APP_PLATFORMS, appCounts, appReportingSince };
