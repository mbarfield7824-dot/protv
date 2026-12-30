// Display order for every viewer catalog (website and apps): the PROtv Originals the owner put in front, then titles from creators with a signed PROtv agreement
// first, newest release first; then PROtv's own and other modern titles; older public-domain films last, oldest at
// the very end. Order only: this never adds, removes or changes eligibility of a title.

// The Creator Portal publishes only signed titles, always under these IDs (creator_<project>, creator_episode_<id>).
const isCreatorTitle = (video) => String(video?.id || '').startsWith('creator_');

// PROtv Originals that lead every list, ahead of creator titles, by series title (owner decision 2026-12-30: GREENSBORO).
const LEAD_SERIES = new Set(['greensboro']);
const isLeadTitle = (video) => LEAD_SERIES.has(String(video?.seriesTitle || '').trim().toLowerCase());

function millis(value) {
  if (!value) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') return Date.parse(value) || 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  const seconds = value._seconds ?? value.seconds;
  return Number.isFinite(seconds) ? seconds * 1000 : 0;
}

// When viewers could first watch it: the premiere, otherwise when it was approved or added.
const releasedAt = (video) => millis(video?.releaseAt) || millis(video?.approvedAt) || millis(video?.createdAt);

const OLDER_BEFORE_YEAR = 1980;
function isOlderTitle(video) {
  if (isCreatorTitle(video)) return false;
  return video?.copyrightStatus === 'public-domain'
    || (Number(video?.year) > 0 && Number(video.year) < OLDER_BEFORE_YEAR);
}

const tier = (video) => (isLeadTitle(video) ? -1 : isCreatorTitle(video) ? 0 : isOlderTitle(video) ? 2 : 1);

function byProminence(left, right) {
  const group = tier(left);
  return group - tier(right)
    || (group <= 0 ? releasedAt(right) - releasedAt(left) : 0)
    // An older title without a recorded year goes last; a modern one is ranked by the year it was added.
    || (group === 1 ? yearOf(right) - yearOf(left) : 0)
    || (group === 2 ? (Number(right.year) || 0) - (Number(left.year) || 0) : 0)
    || String(left.id).localeCompare(String(right.id));
}

function yearOf(video) {
  return Number(video.year) || (releasedAt(video) ? new Date(releasedAt(video)).getUTCFullYear() : 0);
}

const inProminenceOrder = (videos) => [...videos].sort(byProminence);

// The release date of a leading or creator title, for apps that build "New Releases" and their banner from it (Fire TV, Android,
// iPhone). Older films carry none, so a film added recently is never presented as new.
function withReleaseDate(item, video) {
  const time = isLeadTitle(video) || isCreatorTitle(video) ? releasedAt(video) : 0;
  return time ? { ...item, publishedAt: new Date(time).toISOString() } : item;
}

module.exports = { byProminence, inProminenceOrder, isCreatorTitle, isLeadTitle, isOlderTitle, releasedAt, withReleaseDate };
