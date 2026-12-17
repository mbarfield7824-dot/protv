// Search metadata and a small server-rendered summary for the website's own public pages (Movies, Series, PROtv LIVE,
// Creators, About...). These pages are React routes; before this, every one of them was served the homepage's title
// with no canonical address and no heading, so search engines saw dozens of copies of the homepage.
//
// The text here describes PROtv itself. Collection lists come from the same public catalog the pages show; nothing
// about a title is invented. React replaces the summary when it mounts, exactly as it does on title pages.
const { playableCatalog, podcastCatalog, seriesCatalog } = require('./readModel');
const { previewEligible, socialMetadata, escapeHtml, ORIGIN } = require('./socialMetadata');
const { podcastPath } = require('./seoBody');
const { modifiedMs, latest } = require('./seoDates');

// One place to adjust the wording used across public pages.
const FREE_TAGLINE = 'Watch free on PROtv';
const BRAND_IMAGE = `${ORIGIN}/api/social/artwork/brand`;

const PAGES = {
  movies: {
    name: 'Movies', title: 'Movies | Watch Free on PROtv',
    description: 'Stream movies free on PROtv: independent films from new filmmakers alongside classic feature films.',
    collection: 'movies', listHeading: 'Movies on PROtv',
  },
  documentaries: {
    name: 'Documentaries', title: 'Documentaries | Watch Free on PROtv',
    description: 'Watch documentaries free on PROtv, the home of independent entertainment.',
    collection: 'documentaries', listHeading: 'Documentaries on PROtv',
  },
  series: {
    name: 'Series', title: 'TV Series | Watch Free on PROtv',
    description: 'Watch independent TV series free on PROtv, with new episodes from independent creators.',
    collection: 'series', listHeading: 'Series on PROtv',
  },
  podcasts: {
    name: 'Podcasts', title: 'Video Podcasts | Watch Free on PROtv',
    description: 'Watch video podcasts free on PROtv.',
    collection: 'podcasts', listHeading: 'Podcasts on PROtv',
  },
  music: {
    name: 'Music', title: 'Music Videos | Watch Free on PROtv',
    description: 'Watch music videos and performances free on PROtv.',
    collection: 'music', listHeading: 'Music on PROtv',
  },
  cartoons: {
    name: 'Cartoons', title: 'Cartoons | Watch Free on PROtv',
    description: 'Watch classic cartoons free on PROtv.',
    collection: 'cartoons', listHeading: 'Cartoons on PROtv',
  },
  live: {
    name: 'PROtv LIVE', title: 'PROtv LIVE | Free Streaming Channel',
    description: 'PROtv LIVE is PROtv\'s free streaming channel, with scheduled premieres and a continuous lineup of independent films and series.',
    intro: 'Tune in to PROtv LIVE for scheduled premieres and a continuous lineup of independent films and series.',
  },
  creators: {
    name: 'For Creators', title: 'Submit Your Film or Series | PROtv for Creators',
    description: 'Independent filmmakers and creators: bring your films and series to PROtv and reach viewers on the web and PROtv\'s TV and mobile apps.',
    intro: 'PROtv is built for independent filmmakers and creators. Bring your films and series to PROtv and reach viewers on the web and PROtv\'s TV and mobile apps.',
  },
  about: {
    name: 'About PROtv', title: 'About PROtv | Independent Streaming',
    description: 'About PROtv, the streaming home of independent films, series, podcasts, documentaries and music.',
  },
  contact: { name: 'Contact PROtv', title: 'Contact | PROtv', description: 'How to contact PROtv.' },
  faq: { name: 'Frequently Asked Questions', title: 'FAQ | PROtv', description: 'Answers to common questions about watching on PROtv.' },
  terms: { name: 'Terms of Service', title: 'Terms of Service | PROtv', description: 'PROtv Terms of Service.' },
  privacy: { name: 'Privacy Policy', title: 'Privacy Policy | PROtv', description: 'PROtv Privacy Policy.' },
  'acceptable-use-policy': {
    name: 'Acceptable Use Policy', title: 'Acceptable Use Policy | PROtv', description: 'PROtv Acceptable Use Policy.',
  },
  'dmca-policy': { name: 'DMCA Policy', title: 'DMCA Policy | PROtv', description: 'PROtv DMCA and copyright policy.' },
};

// React routes that are personal, administrative or transient: served normally, never indexed.
const PRIVATE_ROUTES = new Set(['search', 'my-list', 'history', 'profile', 'admin', 'report', 'activate', 'delete-account']);
// Older addresses with a current home.
const MOVED_ROUTES = { shows: '/series' };
// Static public pages outside the React app that belong in the sitemap.
const STATIC_PUBLIC_PATHS = ['/sponsors'];

const lower = (value) => (typeof value === 'string' ? value.toLowerCase() : '');
const titleUrl = (title) => `${ORIGIN}/title/${encodeURIComponent(title.slug || title.id)}`;
const isDocumentary = (title) => [title.category, title.subgenre, ...(title.genres || [])]
  .some((value) => lower(value) === 'documentary');

// [{ name, url, ids }] for a collection page, from the public catalog. ids: the records behind each entry.
function collectionItems(collection, videos, paths = null) {
  const publicVideos = videos.filter(previewEligible);
  const playable = () => playableCatalog(publicVideos);
  const entry = (title) => ({ name: title.title, url: titleUrl(title), ids: [title.id] });
  switch (collection) {
    case 'movies': return playable().filter((title) => title.contentType === 'MOVIE').map(entry);
    case 'documentaries': return playable().filter(isDocumentary).map(entry);
    case 'music': return playable().filter((title) => title.contentType === 'MUSIC').map(entry);
    case 'cartoons': return playable().filter((title) => title.category === 'Cartoons').map(entry);
    case 'series': return seriesCatalog(publicVideos).map((series) => ({
      name: series.title,
      url: `${ORIGIN}/series/${encodeURIComponent(paths ? paths.segment('series', series.key) : series.key)}`,
      ids: (series.seasons || []).flatMap((season) => (season.episodes || []).map((episode) => episode.id)),
    }));
    case 'podcasts': return podcastCatalog(publicVideos).map((show) => ({
      name: show.title, url: `${ORIGIN}${podcastPath(show)}`,
      ids: [show.id, ...(show.episodes || []).map((episode) => episode.id)],
    }));
    default: return [];
  }
}

function lastModified(items, videos, now = Date.now()) {
  const byId = new Map(videos.map((video) => [video.id, video]));
  return latest(items.flatMap((item) => item.ids).map((id) => modifiedMs(byId.get(id), now)));
}

function breadcrumbData(trail) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((crumb, index) => ({
      '@type': 'ListItem', position: index + 1, name: crumb.name, ...(crumb.url ? { item: crumb.url } : {}),
    })),
  };
}

function breadcrumbNav(trail) {
  return '<nav class="seo-summary__breadcrumb" aria-label="Breadcrumb"><ol>'
    + trail.map((crumb, index) => (index < trail.length - 1 && crumb.url
      ? `<li><a href="${escapeHtml(crumb.url)}">${escapeHtml(crumb.name)}</a></li>`
      : `<li aria-current="page">${escapeHtml(crumb.name)}</li>`)).join('')
    + '</ol></nav>';
}

const LIST_LIMIT = 200;

function sitePageHtml(template, route, { videos = [], paths = null } = {}) {
  const page = PAGES[route];
  const canonical = `${ORIGIN}/${route}`;
  const items = page.collection ? collectionItems(page.collection, videos, paths).slice(0, LIST_LIMIT) : [];
  const trail = [{ name: 'PROtv', url: `${ORIGIN}/` }, { name: page.name, url: canonical }];
  const graph = [breadcrumbData(trail)];
  if (page.collection) {
    graph.push({
      '@type': 'CollectionPage', name: page.name, url: canonical, description: page.description,
      ...(items.length ? { mainEntity: {
        '@type': 'ItemList', numberOfItems: items.length,
        itemListElement: items.map((item, index) => ({ '@type': 'ListItem', position: index + 1, url: item.url, name: item.name })),
      } } : {}),
    });
  }
  const html = socialMetadata(template, {
    title: page.name, pageTitle: page.title, description: page.description, type: 'website', image: BRAND_IMAGE,
  }, canonical, { '@context': 'https://schema.org', '@graph': graph });
  const body = '<div id="root"><main class="seo-summary">'
    + breadcrumbNav(trail)
    + `<h1>${escapeHtml(page.name)}</h1>`
    + `<p>${escapeHtml(page.intro || page.description)}</p>`
    + (items.length ? `<section aria-labelledby="seo-list"><h2 id="seo-list">${escapeHtml(page.listHeading)}</h2><ul>`
      + items.map((item) => `<li><a href="${escapeHtml(item.url)}">${escapeHtml(item.name)}</a></li>`).join('')
      + '</ul></section>' : '')
    + '</main></div>';
  return html.includes('<div id="root"></div>') ? html.replace('<div id="root"></div>', () => body) : html;
}

// The plain React shell for a page that must stay out of search results.
function noindexHtml(template, title = null) {
  let html = template.replace(/<meta\s+name="robots"[^>]*>\s*/g, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/g, '')
    .replace(/<script type="application\/ld\+json" id="protv-site-data">[^]*?<\/script>\s*/g, '')
    .replace('</head>', '<meta name="robots" content="noindex">\n</head>');
  if (title) html = html.replace(/<title>[^]*?<\/title>/, () => `<title>${escapeHtml(title)}</title>`);
  return html;
}

// Public pages for the sitemap: { loc, lastmod } with lastmod only where the page's content has a real date.
function sitePageEntries(videos, paths = null, now = Date.now()) {
  const entries = [];
  for (const [route, page] of Object.entries(PAGES)) {
    if (page.collection) {
      const items = collectionItems(page.collection, videos, paths);
      // A collection with nothing to watch is not worth indexing until it has content.
      if (!items.length) continue;
      entries.push({ loc: `${ORIGIN}/${route}`, lastmodMs: lastModified(items, videos, now) });
    } else {
      entries.push({ loc: `${ORIGIN}/${route}`, lastmodMs: null });
    }
  }
  for (const pathname of STATIC_PUBLIC_PATHS) entries.push({ loc: `${ORIGIN}${pathname}`, lastmodMs: null });
  return entries;
}

module.exports = {
  PAGES, PRIVATE_ROUTES, MOVED_ROUTES, STATIC_PUBLIC_PATHS, FREE_TAGLINE, BRAND_IMAGE,
  collectionItems, sitePageHtml, noindexHtml, sitePageEntries, breadcrumbData, breadcrumbNav,
};
