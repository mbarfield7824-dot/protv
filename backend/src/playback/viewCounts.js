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

module.exports = { APP_PLATFORMS, appCounts, appReportingSince };
