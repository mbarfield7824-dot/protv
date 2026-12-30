import { seriesKeyFor, isEligibleSeriesEpisode, normalizeSeriesTitle } from './seriesCatalog.js';
import { seriesPath } from './publicPaths.js';

// The Creator Portal publishes only titles under a signed agreement, always with creator_ IDs (as in the apps).
export function isCreatorTitle(video) {
  return String(video?.id || '').startsWith('creator_');
}

// PROtv Originals the owner put ahead of creator shows; the server lists them first (backend catalog/prominence.js).
const LEAD_SERIES = new Set(['greensboro']);
const isLeadTitle = (video) => LEAD_SERIES.has(normalizeSeriesTitle(video.seriesTitle));

// One card per creator or leading show, in catalog order (the show with the newest episode first). The card is the show's first
// episode under the show's name, so Play starts at the beginning; the card opens the show page.
export function creatorShowCards(videos) {
  const shows = new Map();
  for (const video of videos) {
    if (!(isCreatorTitle(video) || isLeadTitle(video)) || !isEligibleSeriesEpisode(video)) continue;
    const key = normalizeSeriesTitle(video.seriesTitle);
    shows.set(key, [...(shows.get(key) || []), video]);
  }
  return [...shows.values()].map((episodes) => {
    const first = [...episodes].sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber)[0];
    return { ...first, title: first.seriesTitle.trim(), detailsPath: seriesPath({ key: seriesKeyFor(first.seriesTitle) }) };
  });
}
