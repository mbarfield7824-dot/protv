const { playableCatalog, podcastCatalog, seriesCatalog } = require('./readModel');
const { previewEligible } = require('./socialMetadata');
const { podcastPath } = require('./seoBody');
const { modifiedMs, isoDate, latest } = require('./seoDates');
const { sitePageEntries } = require('./sitePages');

const ORIGIN = 'https://watchprotv.com';

function escapeXml(value) {
  return value.replace(/[<>&"']/g, (character) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
  })[character]);
}

// Built on every request from the live public catalog, so a title is listed the moment it is public (approved,
// released, not held) and leaves the moment it is not; nobody edits the sitemap by hand.
// paths: the readable addresses (catalog/slugs.js); without one a page is listed at its internal-ID address.
// lastmod comes only from dates PROtv recorded (catalog/seoDates.js); pages without one carry none.
function catalogSitemap(videos, paths = null, { now = Date.now() } = {}) {
  const segment = (kind, target) => (paths ? paths.segment(kind, target) : target);
  const publicVideos = videos.filter(previewEligible);
  const byId = new Map(videos.map((video) => [video.id, video]));
  const changed = (ids) => latest(ids.map((id) => modifiedMs(byId.get(id), now)));
  const titles = playableCatalog(publicVideos);
  const urls = [
    { loc: `${ORIGIN}/`, lastmodMs: changed(titles.map((title) => title.id)) },
    ...sitePageEntries(videos, paths, now),
    ...titles.map((title) => ({
      loc: `${ORIGIN}/title/${encodeURIComponent(segment('title', title.id))}`, lastmodMs: changed([title.id]),
    })),
    ...seriesCatalog(publicVideos).map((series) => ({
      loc: `${ORIGIN}/series/${encodeURIComponent(segment('series', series.key))}`,
      lastmodMs: changed(series.seasons.flatMap((season) => season.episodes.map((episode) => episode.id))),
    })),
    // Each Podcast Show's one canonical page (the featured show has its own address).
    ...podcastCatalog(publicVideos).map((show) => ({
      loc: `${ORIGIN}${podcastPath(show)}`,
      lastmodMs: changed([show.id, ...(show.episodes || []).map((episode) => episode.id)]),
    })),
  ];
  const seen = new Set();
  const entries = urls.filter((entry) => !seen.has(entry.loc) && seen.add(entry.loc)).map((entry) => {
    const lastmod = isoDate(entry.lastmodMs);
    return `  <url><loc>${escapeXml(entry.loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}

module.exports = { catalogSitemap };
