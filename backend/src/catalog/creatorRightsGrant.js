// Connected-TV and marketing rights recorded automatically from a fully executed PROtv Creator License v2 film
// agreement (PCL2-F), so a newly signed film or Music Video reaches every PROtv app at its release without a code change.
//
// The Creator Portal sends the grant with publishing only when the agreement is fully executed (both signatures),
// worldwide with no excluded territory, and for a stated term (Creator Agent server/distributionRights.ts). The
// website stores it on the catalog title as `ctvRights` and re-checks it here every time it is read. The hand-kept
// registry (ctvRightsRegistry.json) always takes precedence, and every hold still wins in the policy.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REFERENCE = /^[A-Za-z0-9._:-]{6,120}$/;

// PCL2-F s.7.1 marketing clause, as recorded for every PCL2-F film in marketing/rights.js.
const PCL2F_MARKETING = 's.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not '
  + 'reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising';

// The grant as received from the Creator Portal, or null when anything is missing or outside what is automated.
function sanitizeGrant(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { templateCode, territory, signed, ends, reference } = input;
  if (templateCode !== 'PCL2-F' || territory !== 'WORLDWIDE') return null;
  if (!DATE.test(String(signed || '')) || !DATE.test(String(ends || '')) || ends <= signed) return null;
  if (!REFERENCE.test(String(reference || ''))) return null;
  return { templateCode, territory, signed, ends, reference };
}

// A Music Video always states its rating at publishing, so an app published under a store rating (Samsung, 16+) applies
// it. Fire TV and Android have no store rating on record and take signed creator titles at any rating, as they do films.
const RATINGS = new Set(['G', 'TV-Y', 'TV-Y7', 'TV-G', 'PG', 'TV-PG', 'PG-13', 'TV-14', 'R', 'TV-MA', 'NC-17']);
function musicRating(video) {
  const rating = String(video.maturityRating || '').trim().toUpperCase();
  return RATINGS.has(rating) ? { rating, ratingClearedFor: ['firetv', 'android'] } : { rating: null };
}

// The rights entry for a Creator Portal film or Music Video carrying a valid grant, in the registry's shape.
function grantEntry(video) {
  if (!video || !['MOVIE', 'MUSIC'].includes(video.contentType) || !video.creatorProjectId || video.createdBy !== 'creator-agent') return null;
  const grant = sanitizeGrant(video.ctvRights);
  if (!grant) return null;
  return {
    kind: 'agreement',
    source: 'creator-portal',
    title: video.title || '',
    agreement: `${grant.templateCode} ${String(video.creatorProjectId).slice(0, 8)} (SignWell ${grant.reference.slice(0, 8)}, fully executed ${grant.signed})`,
    signed: grant.signed,
    ends: grant.ends,
    territory: grant.territory,
    services: 'all-protv-apps',
    signer: 'confirmed',
    ...(video.contentType === 'MUSIC' ? musicRating(video) : { rating: null }),
    // The catalog title plays the exact media the Creator Portal verified and the agreement covers.
    master: 'verified',
  };
}

// The registry entry when one exists, otherwise the automatic grant.
function rightsEntryFor(video, rights) {
  if (!video || !video.id) return null;
  return (rights && rights[video.id]) || grantEntry(video);
}

// The marketing grant for a title with an automatic rights entry (registry titles keep their own recorded clause).
// A Music Video's footage in PROtv commercials stays a separate, manual rights decision.
function marketingGrantFor(video) {
  if (video?.contentType === 'MUSIC') return null;
  const entry = grantEntry(video);
  if (!entry) return null;
  return { scope: 'title-and-protv', clause: `${video.title || video.id} PCL2-F ${String(video.creatorProjectId).slice(0, 8)} ${PCL2F_MARKETING}` };
}

module.exports = { sanitizeGrant, grantEntry, rightsEntryFor, marketingGrantFor };
