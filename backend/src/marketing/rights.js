// Marketing Studio: which catalog footage may appear in PROtv marketing, and on what conditions.
//
// Promotional permission comes from each executed agreement's marketing clause (read 2026-11-25; quoted in
// docs/marketing-studio.md), public-domain status (the 2026-11-25 element review) or an open licence. The same
// rights registry that governs distribution (catalog/ctvRightsRegistry.json) supplies terms, territory and holds, so
// marketing can never use a title the apps may not carry. Every decision explains itself.
//
// Conditions applied to every creator excerpt (the strictest common clause): it promotes that title and its
// availability on PROtv, so the title is shown on screen while the excerpt plays; excerpts come from the first 60% of
// the running time (agreements forbid revealing the ending); one piece uses at most 90 seconds of a title.
const { registry } = require('../catalog/ctvPolicy');
const { rightsHeld, deviceAppHeld } = require('../catalog/rightsHolds');
const { rightsEntryFor, marketingGrantFor } = require('../catalog/creatorRightsGrant');

// scope: 'title' = may only promote that title (it must be identified on screen); 'title-and-protv' = the agreement also
// allows marketing PROtv itself with approved excerpts.
const PROMOTION_GRANTS = Object.freeze({
  'creator_693966b2-abd3-4aa4-94a9-e3f5081a0d47': { scope: 'title', clause: 'Three Thirty STD6040-v1 e1f7a31c s.11.1-11.3: excerpts, promotional clips and social-media advertisements, on PROtv social, email, press and paid advertising' },
  'creator_5a913abe-bbb5-44a5-9c8f-cc12b7496ba9': { scope: 'title', clause: 'A Long Time Coming STD6040-v1 3e9c05e3 s.11 (same text as Three Thirty)' },
  'creator_ffb0df98-37f2-4ced-ba92-f03df9a65790': { scope: 'title', clause: 'Aunt Tut STD6040-v1 a20f8f4b s.11' },
  'creator_08283e5a-f35c-402e-9639-50e1711a5d67': { scope: 'title', clause: 'You Did Me Dirty CUSTOM-v1 ab9730ab s.11' },
  'creator_dd7efaaf-d87b-44df-93ab-5561936b6a52': { scope: 'title', clause: '2212 CUSTOM-v1 fa57d968 s.11' },
  'creator_episode_ac1c153a-2cd4-4c1e-a1ba-813fcbdacd90': { scope: 'title', clause: '2212 Season Agreement f936d40d s.13.1-13.4: excerpts, trailers, promotional clips and social-media advertisements' },
  'creator_episode_dfad5c66-a17d-41d3-9ebf-6da60fada4fa': { scope: 'title', clause: '2212 Season Agreement f936d40d s.13.1-13.4' },
  'creator_78bcb14d-1a7b-4a3c-85e7-77b1fe95593f': { scope: 'title-and-protv', clause: 'CAESAR III 59a9f315 Schedule B: approved artwork, trailers, titles and limited excerpts to market the Licensed Content and PROtv' },
  'creator_fddcf883-d5bb-4ea7-8a5d-fa30b96b5f4d': { scope: 'title-and-protv', clause: 'Curtain Call d2bf0097 Schedule B: approved artwork, trailers, titles and limited excerpts to market the Licensed Content and PROtv' },
  'creator_20752565-9909-4c2b-9f53-c9719ca26769': { scope: 'title', clause: 'The Lost Camp ee474291: approved titles, descriptions, stills, trailers, excerpts to promote The Lost Camp across PROtv, its social media accounts and marketing channels' },
  'creator_827b9533-9a57-41cf-8e75-b7c531aa2299': { scope: 'title-and-protv', clause: 'REFUSE 2 LOSE PCL2-F 827b9533 s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_388cb134-45c2-4ad7-bfb5-afb450f702f0': { scope: 'title-and-protv', clause: 'YOU GOT 24hrs 2 LIVE PCL2-F 388cb134 s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_e3c77cb5-bf97-4c41-a866-970a81aef145': { scope: 'title-and-protv', clause: "Killer's Touch PCL2-F e3c77cb5 s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising" },
  'creator_0a343c40-a0fc-4aac-8b9e-c27d2d98cc06': { scope: 'title-and-protv', clause: 'REAL TRUST ISSUES PCL2-F 0a343c40 s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_aca00fa7-2ddf-4b9b-b32a-fc9b8568b171': { scope: 'title-and-protv', clause: 'LAST RESULT PCL2-F aca00fa7 s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_2202e935-934f-429a-a868-cde7b49474a1': { scope: 'title-and-protv', clause: 'In Search of Hawaiian Bigfoot PCL2-F 2202e935 s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_episode_cd699a0a-48ee-4f04-8bce-365f490ef2b8': { scope: 'title-and-protv', clause: 'Dread Head PCL2-S fbe83ec7 s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_episode_510b0629-7f09-4f7d-b12b-d78689899f9b': { scope: 'title-and-protv', clause: 'Dread Head PCL2-S fbe83ec7 s.7.1 (as Episode 1)' },
  'creator_episode_71aefcb8-bc26-442a-b62d-762a47aaac16': { scope: 'title-and-protv', clause: 'Dread Head PCL2-S fbe83ec7 s.7.1 (as Episode 1)' },
  'creator_episode_bb27d79d-b541-4c38-97f1-6514f016de31': { scope: 'title', clause: 'IRONBORN SERIES 05f6015e s.11.1-11.3: titles, supplied artwork and trailers, short excerpts, and promotional clips and social-media advertisements of up to 90 s that do not reveal an ending, solely to promote the Series and its availability on PROtv, on PROtv social media, email, press and paid advertising' },
  'creator_episode_cc9f282d-a36b-4242-8545-5a8f601ce806': { scope: 'title', clause: 'IRONBORN SERIES 05f6015e s.11.1-11.3 (as Episode 1)' },
  'creator_episode_ae5d7f76-3bad-4c1a-8e94-aec0a59c99d0': { scope: 'title-and-protv', clause: 'Side Peace PCL2-S 070a550e s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_episode_7626fe6a-b113-4d75-9dcc-52bf44c52d42': { scope: 'title-and-protv', clause: 'Side Peace PCL2-S 070a550e s.7.1 (Season 1 episodes 1-8, as Episode 1)' },
  'creator_episode_46132706-7aaf-41a5-9b4c-44e03d3b806e': { scope: 'title-and-protv', clause: 'Side Peace PCL2-S 070a550e s.7.1 (Season 1 episodes 1-8, as Episode 1)' },
  'creator_episode_91db639d-d900-4764-86e2-a4710a91da06': { scope: 'title-and-protv', clause: 'Side Peace PCL2-S 070a550e s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_ff07e381-327a-48d0-a7df-49306738d66b': { scope: 'title-and-protv', clause: 'Life Experience of Shaun Power Players, custom no-compensation licence e21e18d0 (fully executed 2026-12-22) s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_episode_3667ffb2-a979-4a49-b241-1eaace016e15': { scope: 'title-and-protv', clause: 'Hawaiian Bigfoot P.I. PCL2-S 71855fc6 (SignWell 07b18323, fully executed 2026-12-03) s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_episode_284149c1-3ae3-446e-8941-4074f4070253': { scope: 'title-and-protv', clause: 'Hawaiian Bigfoot P.I. PCL2-S 71855fc6 s.7.1 (as Episode 1)' },
  'creator_episode_827fd41f-6580-4543-8d81-8bb029d61603': { scope: 'title-and-protv', clause: 'Trudy PCL2-S 2b1fa3ee (SignWell 192ca330, fully executed 2026-12-25) s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_episode_2c92a4a7-b48e-4d9f-ba4f-e4a69529f847': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 (SignWell 26843d43, fully executed 2026-12-30) s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_episode_13cb71a8-5a5a-4f59-bcb7-47bb2309af31': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_14823c52-307b-49e0-901a-0bd2e9a07609': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_fc953323-b18e-4a1b-b8e2-4f366683e27c': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_a0df06f5-3271-4949-9366-c3e97fcb6c92': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_8239b607-1710-4593-9836-c1573e8eda27': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_8888ae27-0cb0-4a25-b6be-f75a8e737442': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_e813465a-082c-4b8c-bf32-a1953061416c': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_dca20068-aab8-4971-8af7-7fcc08c2a86f': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_e82646c8-0290-4235-ac05-1af657872484': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_ef1ea491-431c-4b8a-878c-a430b4769d59': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_55255d07-04f7-4740-9ce1-e8eff779cd42': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_609a7235-593a-4a0c-b1ac-21195c0a98d7': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_e68f7cb8-88c4-49bf-8e8e-439c5b8c66da': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_78563573-6fd3-4171-9826-743e48d78d3e': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_d1342923-53e7-4e82-91e8-c6de147ba4ed': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_9d5cccd1-5ebc-432e-8b89-908784bfa417': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_3019b113-067a-4c70-b189-f022dad6a3c7': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_dfab8b1a-0f6e-43a9-90b1-4e5531377f56': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_ed12dec1-6dfe-4174-b031-cf77c0a0e110': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_694a3632-37fc-4ccb-998b-6c3361a27074': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_6f645828-dcef-4189-aaaa-42665b12351d': { scope: 'title-and-protv', clause: 'Inside The Den PCL2-S 2c3c4642 s.7.1 (as Episode 1)' },
  'creator_episode_89aa9615-c722-46d8-b549-a15b84c60f30': { scope: 'title-and-protv', clause: 'Tremaine and Los PCL2-S 8973ab4a (SignWell f1103478, fully executed 2026-12-28) s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_episode_e2f18161-f6d0-4704-a390-bf662692a148': { scope: 'title-and-protv', clause: 'Truth or Dare PCL2-S b13ebff1 s.7.1: titles, artwork, stills, trailers, teasers and social cut-downs, and excerpts of up to 90 s that do not reveal an ending, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
  'creator_613e215e-709f-48ee-91bb-b225d8da4a33': { scope: 'title', clause: 'The Thirst f2068214: approved titles, descriptions, stills, trailers, excerpts to promote The Thirst through PROtv and its marketing channels (territory widened by Addendum F)' },
  'creator_7451a32b-716f-4f5e-8797-ed84d2bdf1d6': { scope: 'title', clause: 'UNITED NATIONS f587ce8e: approved titles, artwork, trailers, stills, excerpts to promote the Content (U.S. only)' },
  'creator_2bf9e385-b47a-4fa4-8643-cda6c8fe05f8': { scope: 'title', clause: "It's a Double Date a Classic 1a959a6f: customary trailers and short promotional excerpts solely to market the Titles on PROtv" },
});

const MAX_EXCERPT_FRACTION = 0.6;
const MAX_SECONDS_PER_TITLE = 90;
const DESTINATIONS = ['live', 'website', 'social', 'paid'];

// Trailers and teasers a Licensor supplied, keyed by the catalog record that carries the trailer (trailerPlaybackId).
// A trailer may be used before the title is released: it is promotional material made for that purpose, so the
// "no ending" window does not apply to it, but the 90-second limit does and the title is always on screen.
const TRAILER_GRANTS = Object.freeze({
  'coming_soon_90c763ef-9d09-4f3d-ae38-48977a839f40': { title: 'Mr. Ceasefire', scope: 'title', signed: '2026-11-26', ends: '2028-11-25', territory: 'WORLDWIDE', clause: 'Mr. Ceasefire PCL2-S 697928bc s.7.1 (fully executed 2026-11-26): trailers and teasers, including vertical and captioned social cut-downs, to promote the licensed material, PROtv Channels and the PROtv Properties, including social media and paid advertising' },
});
const TRAILER_PREFIX = 'trailer:';
const isTrailer = (video) => String(video?.id || '').startsWith(TRAILER_PREFIX);

// Pseudo-titles for the Marketing Studio: one per catalog record whose ready trailer is covered by a grant above.
function trailerFootage(records = []) {
  return records.filter((record) => TRAILER_GRANTS[record.id] && record.trailerStatus === 'ready' && record.trailerPlaybackId)
    .map((record) => ({
      ...record, id: `${TRAILER_PREFIX}${record.id}`, trailerOf: record.id, title: TRAILER_GRANTS[record.id].title, contentType: 'TRAILER',
      duration: Number(record.trailerDuration) || 0, muxPlaybackId: record.trailerPlaybackId, signedPlayback: true, approvalStatus: 'approved',
    }));
}

function trailerClearance(video, { destination, now }) {
  const deny = [];
  const grant = TRAILER_GRANTS[video.trailerOf || String(video.id).slice(TRAILER_PREFIX.length)];
  if (!DESTINATIONS.includes(destination)) deny.push('unknown-destination');
  if (!grant) { deny.push('no-trailer-grant-on-record'); return { allowed: false, deny, conditions: [], basis: '', territory: 'WORLDWIDE', scope: 'title' }; }
  if (rightsHeld(video)) deny.push('rights-hold');
  if (day(now) < grant.signed) deny.push('before-term');
  if (grant.ends && day(now) > grant.ends) deny.push('term-expired');
  const conditions = [`max-${MAX_SECONDS_PER_TITLE}s`, 'title-on-screen', 'trailer'];
  if (grant.territory === 'US' && destination !== 'live') conditions.push('target-us-only');
  return { allowed: deny.length === 0, deny, conditions, basis: grant.clause, territory: grant.territory, scope: grant.scope };
}

const day = (date) => date.toISOString().slice(0, 10);

// One decision for one title, use and destination. `video` is the catalog record (for runtime and holds).
function footageClearance(video, { destination = 'social', network = false, now = new Date() } = {}) {
  const deny = [];
  const conditions = [];
  const id = video?.id;
  const entry = id ? rightsEntryFor(video, registry) : null;
  const result = () => ({ allowed: deny.length === 0, deny, conditions, basis, territory, scope });
  let basis = '';
  let territory = 'WORLDWIDE';
  let scope = 'title';
  if (!video || !id) { deny.push('no-title'); return result(); }
  if (isTrailer(video)) return trailerClearance(video, { destination, now });
  if (!DESTINATIONS.includes(destination)) deny.push('unknown-destination');
  if (rightsHeld(video)) deny.push('rights-hold');
  if (deviceAppHeld(video) && destination !== 'website') deny.push('device-app-hold');
  if (video.approvalStatus && video.approvalStatus !== 'approved') deny.push('not-published');
  if (!entry) { deny.push('no-rights-record'); return result(); }
  territory = entry.territory;
  if (entry.kind === 'agreement') {
    const grant = PROMOTION_GRANTS[id] || marketingGrantFor(video);
    if (!grant) { deny.push('no-promotion-clause-on-record'); return result(); }
    basis = grant.clause;
    scope = grant.scope;
    if (entry.signer === 'unconfirmed') deny.push('signer-authority-unconfirmed');
    if (!entry.signed || day(now) < entry.signed) deny.push('before-term');
    if (entry.ends && day(now) > entry.ends) deny.push('term-expired');
    conditions.push('no-ending', `max-${MAX_SECONDS_PER_TITLE}s`);
    // A title-only grant promotes that title's availability, so the title is shown while its excerpt plays. A grant
    // that also covers marketing PROtv itself (CAESAR III, Curtain Call) may appear in network spots unlabelled.
    if (scope === 'title') conditions.push('title-on-screen');
    if (network && scope === 'title') conditions.push('promotes-title-availability');
  } else if (entry.kind === 'public-domain') {
    basis = `U.S. public domain (${entry.evidence?.film || 'film status recorded'})`;
    if (entry.film !== 'public-domain-us') deny.push('copyright-unresolved');
    if (entry.music !== 'reviewed') deny.push('soundtrack-not-cleared');
    if (entry.sourceCopy !== 'confirmed') deny.push('source-copy-unconfirmed');
    // A U.S. public-domain finding does not cover viewers abroad; social and paid posts reach other countries.
    if (destination === 'social' || destination === 'paid') conditions.push('target-us-only');
  } else if (entry.kind === 'open-licence') {
    basis = `${entry.licence} (attribution required)`;
    if (entry.version !== 'verified') deny.push('licence-unverified');
    conditions.push('attribution');
  } else deny.push('unknown-rights-kind');
  if (territory === 'US' && destination !== 'live') conditions.push('target-us-only');
  return result();
}

// The latest second an excerpt may come from (no endings), given the title's running time.
function excerptWindow(video) {
  const duration = Number(video?.duration) || 0;
  if (isTrailer(video)) return { from: 0, to: Math.max(0, Math.floor(duration)) };
  return { from: 0, to: Math.max(0, Math.floor(duration * MAX_EXCERPT_FRACTION)) };
}

// Checks a planned set of shots against the rules above; returns problems (empty = clear).
function checkShots(shots, videos, { destination, network = false, now = new Date() } = {}) {
  const problems = [];
  const perTitle = new Map();
  for (const [index, shot] of shots.entries()) {
    if (shot.kind !== 'footage') continue;
    const video = videos.get(shot.videoId);
    const decision = footageClearance(video, { destination, network, now });
    const label = video?.title || shot.videoId;
    if (!decision.allowed) { problems.push(`Shot ${index + 1} (${label}): ${decision.deny.join(', ')}.`); continue; }
    const window = excerptWindow(video);
    if (shot.startSeconds + shot.durationSeconds > window.to) problems.push(`Shot ${index + 1} (${label}) is past ${Math.round(MAX_EXCERPT_FRACTION * 100)}% of the running time (could reveal the ending).`);
    if (decision.conditions.includes('title-on-screen') && !shot.titleOnScreen) problems.push(`Shot ${index + 1} (${label}) must show the title on screen.`);
    perTitle.set(shot.videoId, (perTitle.get(shot.videoId) || 0) + shot.durationSeconds);
  }
  for (const [videoId, seconds] of perTitle) if (seconds > MAX_SECONDS_PER_TITLE) problems.push(`${videos.get(videoId)?.title || videoId} uses ${seconds} s (limit ${MAX_SECONDS_PER_TITLE} s).`);
  return problems;
}

module.exports = { PROMOTION_GRANTS, TRAILER_GRANTS, TRAILER_PREFIX, isTrailer, trailerFootage, MAX_EXCERPT_FRACTION, MAX_SECONDS_PER_TITLE, footageClearance, excerptWindow, checkShots };
