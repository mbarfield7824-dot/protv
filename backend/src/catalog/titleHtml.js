const fs = require('node:fs/promises');
const path = require('node:path');
const { escapeHtml, contentMetadata, socialMetadata, displayName } = require('./socialMetadata');
const { titleStructuredData } = require('./structuredData');
const { partOfLink } = require('./seoBody');
const { breadcrumbData, breadcrumbNav } = require('./sitePages');

const ORIGIN = 'https://watchprotv.com';

function loadTitleTemplate() {
  return fs.readFile(path.resolve(__dirname, '../../../frontend/dist/index.html'), 'utf8');
}

// Where a title sits on the site, for the breadcrumb: its show when it has one, otherwise its kind's page.
function trailFor(title, parent, canonical, name) {
  const trail = [{ name: 'PROtv', url: `${ORIGIN}/` }];
  if (parent?.name && parent?.url) trail.push({ name: parent.name, url: parent.url });
  else if (title.contentType === 'MOVIE') trail.push({ name: 'Movies', url: `${ORIGIN}/movies` });
  else if (title.contentType === 'MUSIC') trail.push({ name: 'Music', url: `${ORIGIN}/music` });
  trail.push({ name, url: canonical });
  return trail;
}

function episodeLinks(neighbours) {
  if (!neighbours) return '';
  const link = (episode, label, rel) => (episode?.url && episode?.name
    ? `<li><a href="${escapeHtml(episode.url)}" rel="${rel}">${escapeHtml(label)}: ${escapeHtml(episode.name)}</a></li>` : '');
  const items = link(neighbours.previous, 'Previous episode', 'prev') + link(neighbours.next, 'Next episode', 'next');
  return items ? `<nav class="seo-summary__episodes" aria-label="Episodes"><ul>${items}</ul></nav>` : '';
}

// parent: { name, url } of the public series or Podcast page the episode belongs to (optional).
// options.uploadDate: PROtv publication date (ISO) for VideoObject; options.neighbours: { previous, next } episodes.
function titleHtml(template, title, parent = null, { uploadDate = null, neighbours = null } = {}) {
  const canonical = `${ORIGIN}/title/${encodeURIComponent(title.slug || title.id)}`;
  if (!/<title>[^]*?<\/title>/.test(template) || !template.includes('<div id="root"></div>')) {
    throw new Error('The built React HTML template is invalid.');
  }
  const initialData = JSON.stringify(title).replace(/[<>&\u2028\u2029]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const metadata = contentMetadata(title);
  const name = displayName(title) || (typeof title.title === 'string' ? title.title.trim() : '');
  const trail = trailFor(title, parent, canonical, name);
  const body = `<div id="root"><main class="title-page">${breadcrumbNav(trail)}<section class="title-hero"><div class="title-hero__content"><h1>${escapeHtml(name)}</h1>`
    + `<p class="title-description">${escapeHtml(typeof title.description === 'string' ? title.description : '')}</p>${partOfLink(parent)}${episodeLinks(neighbours)}</div></section></main></div>`
    + `<script id="protv-initial-title" type="application/json">${initialData}</script>`;
  const data = titleStructuredData(title, canonical, metadata.image, parent, { uploadDate });
  const breadcrumb = { '@context': 'https://schema.org', ...breadcrumbData(trail) };
  return socialMetadata(template, metadata, canonical, data ? [data, breadcrumb] : [breadcrumb])
    .replace('<div id="root"></div>', () => body);
}

module.exports = { loadTitleTemplate, titleHtml, escapeHtml };
