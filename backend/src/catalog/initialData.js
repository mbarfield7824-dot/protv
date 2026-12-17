// The data a page needs for its first screen, embedded in the page itself.
// Without it the website replaced the server-rendered summary with "Loading…" and then waited for a second request;
// when a crawler's renderer could not make that request (robots.txt blocked /api/ until Dec 17, 2026), the page
// showed "Series not found / may no longer be available" or "Music is unavailable", which Google reports as a soft
// 404. The website uses this data only when the address matches, and still refreshes it in the background.
const { eligibleForPlatform, platformFromRequest } = require('./platformEligibility');
const { requestTerritory } = require('./territory');
const { androidAppRequest, deviceAppHeld } = require('./rightsHolds');

const ELEMENT_ID = 'protv-initial-data';

// Exactly the catalog the website's own API requests would return to this visitor (platform, territory and holds).
function viewerCatalog(videos, req, now = new Date()) {
  const eligible = eligibleForPlatform(videos, platformFromRequest(req), now, requestTerritory(req));
  return androidAppRequest(req) ? eligible.filter((video) => !deviceAppHeld(video)) : eligible;
}

function initialDataScript(path, data) {
  const json = JSON.stringify({ path, ...data })
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<script type="application/json" id="${ELEMENT_ID}">${json}</script>`;
}

function withInitialData(html, path, data) {
  if (!html.includes('</head>')) return html;
  return html.replace('</head>', () => `${initialDataScript(path, data)}\n</head>`);
}

module.exports = { ELEMENT_ID, viewerCatalog, initialDataScript, withInitialData };
