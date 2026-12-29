import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import ProTVShell from '../components/ProTVShell';
import ProTVHeader from '../components/ProTVHeader';
import CinematicHero from '../components/CinematicHero';
import FeaturedPodcastSpotlight from '../components/FeaturedPodcastSpotlight';
import ContinueWatchingRail from '../components/ContinueWatchingRail';
import CategoryShowcase from '../components/CategoryShowcase';
import StreamingRail from '../components/StreamingRail';
import StreamingCard from '../components/StreamingCard';
import SpotlightFeature from '../components/SpotlightFeature';
import CreatorBanner from '../components/CreatorBanner';
import ProTVFooter from '../components/ProTVFooter';
import { GetTheApp } from '../components/AppStoreBadge';
import MoviePreview from '../components/MoviePreview';
import EmptyState from '../components/EmptyState';
import ComingSoonCard from '../components/ComingSoonCard';
import { api } from '../api';
import { mockVideoData, FALLBACK_POSTER, FALLBACK_HERO } from '../data/mockData';
import { BROWSE_CATEGORIES, EXTRA_BROWSE_CATEGORIES, matchesCategory } from '../data/browseCategories';
import { BRAND_ART, STILL_TIMES } from '../data/brandArt';
import { useAuth } from '../hooks/useAuth';
import { isTvEpisode } from '../utils/shows';
import { creatorShowCards, isCreatorTitle } from '../utils/creatorTitles';
import { muxStillUrl } from '../utils/artwork';
import '../styles/Creators.css';

// Homepage hero titles, in order: United Nations, The Thirst, A Long Time Coming.
const FEATURED_PROTV_TITLE_IDS = [
  'creator_7451a32b-716f-4f5e-8797-ed84d2bdf1d6',
  'creator_613e215e-709f-48ee-91bb-b225d8da4a33',
  'creator_5a913abe-bbb5-44a5-9c8f-cc12b7496ba9',
];

const RAILS_AFTER_SPOTLIGHT = [
  { id: 'black-cinema', title: 'Black Cinema', matches: ['Black Cinema'] },
  { id: 'ai-cinema', title: 'AI Cinema', matches: ['AI Cinema'], includeShows: true },
  { id: 'independent', title: 'Independent Films', matches: ['Independent'] },
  { id: 'documentary', title: 'Documentaries', matches: ['Documentary'] },
  { id: 'music', title: 'Music & Hip-Hop', matches: ['Music', 'Hip-Hop'], viewAll: { to: '/music' } },
];

// Normalizes a raw Firestore video record (from the live backend) into the
// same shape the UI components expect from the curated mock catalog, so
// real content can appear in the rails without special-casing everywhere.
function normalizeApiVideo(raw) {
  const category = raw.category || raw.genre || 'General';
  const subgenre = raw.subgenre || '';
  return {
    id: raw.id,
    title: raw.title || 'Untitled',
    description: raw.description || '',
    category,
    subgenre,
    genreLabel: category,
    thumbnailUrl: raw.thumbnailUrl || FALLBACK_POSTER,
    heroImageUrl: raw.heroImageUrl || raw.thumbnailUrl,
    rating: typeof raw.rating === 'number' ? raw.rating : null,
    ratingCount: raw.ratingCount || 0,
    year: raw.year || null,
    duration: raw.duration ? Math.round(raw.duration / 60) : 0,
    durationSeconds: raw.duration || 0,
    contentType: raw.contentType || 'MOVIE',
    genres: [...new Set([...(raw.genres || []), category, subgenre].filter(Boolean))],
    categories: Array.isArray(raw.categories) ? raw.categories.filter((item) => typeof item === 'string') : [],
    protvOriginal: raw.protvOriginal === true,
    ageRating: raw.maturityRating || raw.ageRating || '',
    muxPlaybackId: raw.muxPlaybackId,
    seriesTitle: raw.seriesTitle || '',
    seasonNumber: raw.seasonNumber,
    episodeNumber: raw.episodeNumber,
    views: raw.views || 0,
    approvedAt: raw.approvedAt,
    createdAt: raw.createdAt,
    submittedAt: raw.submittedAt,
  };
}

function still(video, width, height, time) {
  return muxStillUrl(video, { width, height, time: time ?? STILL_TIMES[video.id] });
}

// Adds landscape artwork used by the hero and Spotlight.
function withBackdrop(video) {
  const poster = video.heroImageUrl || video.thumbnailUrl || FALLBACK_HERO;
  return {
    ...video,
    genreLabel: video.genreLabel || video.category,
    backdrop: still(video, 1920, 1080) || poster,
    backdropFallback: poster,
  };
}

function HomeSkeleton() {
  return (
    <ProTVShell>
      <ProTVHeader />
      <div className="ptv-skel ptv-skel--hero" aria-label="Loading PROtv" role="status" />
      {[0, 1].map((row) => (
        <div className="ptv-skel-rail" key={row} aria-hidden="true">
          <span className="ptv-skel ptv-skel--heading" />
          <div className="ptv-skel-rail__track">
            {Array.from({ length: 6 }, (_, index) => <span className="ptv-skel ptv-skel--poster" key={index} />)}
          </div>
        </div>
      ))}
    </ProTVShell>
  );
}

export default function Home() {
  const [apiVideos, setApiVideos] = useState([]);
  const [comingSoon, setComingSoon] = useState([]);
  const [loading, setLoading] = useState(true);
  const [previewVideo, setPreviewVideo] = useState(null);
  const { user, favorites, progress } = useAuth();
  const { hash } = useLocation();

  // Fetch the live catalog. Fails silently (the development fallback
  // catalog still renders) if the backend is offline.
  async function fetchApiVideos() {
    // Published Coming Soon listings (including Administrator promotions) load alongside the catalog; a failure only hides the row.
    const comingSoonRequest = api.getComingSoon()
      .then((items) => setComingSoon(Array.isArray(items) ? items : []))
      .catch(() => setComingSoon([]));
    try {
      const data = await api.getVideos();
      if (Array.isArray(data) && data.length > 0) {
        // A public catalog entry is playable only after Mux has produced its
        // public playback ID. Source-only, processing, and failed records
        // must stay out of viewer-facing rails.
        const readyVideos = data.filter(
          (video) => video.status === 'ready' && Boolean(video.muxPlaybackId)
        );
        // The server's order is kept: signed creators' newest titles first, older films last.
        setApiVideos(readyVideos.map(normalizeApiVideo));
      }
    } catch (error) {
      console.error('Failed to load live videos:', error);
    } finally {
      await comingSoonRequest;
      setLoading(false);
    }
  }

  useEffect(() => {
    const loadTimer = window.setTimeout(() => { void fetchApiVideos(); }, 0);
    const refreshCatalog = () => {
      if (document.visibilityState === 'visible') void fetchApiVideos();
    };
    window.addEventListener('focus', refreshCatalog);
    document.addEventListener('visibilitychange', refreshCatalog);
    return () => {
      window.clearTimeout(loadTimer);
      window.removeEventListener('focus', refreshCatalog);
      document.removeEventListener('visibilitychange', refreshCatalog);
    };
  }, []);

  useEffect(() => {
    if (loading || !hash) return undefined;
    const sectionId = decodeURIComponent(hash.slice(1));
    const scrollTimer = window.setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
    return () => window.clearTimeout(scrollTimer);
  }, [hash, loading]);

  if (loading) return <HomeSkeleton />;

  const isLive = apiVideos.length > 0;
  const catalog = (isLive ? apiVideos : mockVideoData).map((video) => ({
    ...video,
    genreLabel: video.genreLabel || video.category,
  }));
  const movieCatalog = catalog.filter((video) => !isTvEpisode(video));
  const byId = (id) => catalog.find((video) => video.id === id);
  const selection = hash ? decodeURIComponent(hash.slice(1)) : '';

  // ---- Hero -------------------------------------------------------------
  const featuredTitles = FEATURED_PROTV_TITLE_IDS.map(byId).filter(Boolean);
  const heroTitles = (featuredTitles.length ? featuredTitles : movieCatalog.slice(0, 3)).map(withBackdrop);
  const brandSource = byId(BRAND_ART.hero.catalogId);
  const brandImage = BRAND_ART.hero.imageUrl
    || (brandSource && still(brandSource, 1080, null, BRAND_ART.hero.stillTime))
    || brandSource?.heroImageUrl
    || FALLBACK_HERO;
  const brandSlide = {
    imageUrl: brandImage,
    portrait: Boolean(BRAND_ART.hero.portrait && !BRAND_ART.hero.imageUrl && brandSource?.muxPlaybackId),
    fallbackUrl: brandSource?.heroImageUrl || FALLBACK_HERO,
  };

  // ---- Continue Watching ------------------------------------------------
  // Show a title after five seconds, rather than a percentage threshold that
  // can hide early progress on long movies. Finished titles remain in history.
  const continueWatchingItems = Object.entries(progress || {})
    .filter(([, entry]) => (
      Number.isFinite(entry?.positionSeconds)
      && Number.isFinite(entry?.durationSeconds)
      && entry.positionSeconds >= 5
      && entry.positionSeconds < entry.durationSeconds * 0.95
    ))
    .sort(([, a], [, b]) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .map(([videoId, entry]) => {
      const source = byId(videoId);
      if (!source) return null;
      return {
        id: videoId,
        title: source.title,
        genreLabel: source.genreLabel,
        thumbnailUrl: source.thumbnailUrl,
        still: still(source, 640, 360, Math.floor(entry.positionSeconds)),
        season: source.seasonNumber,
        episode: source.episodeNumber,
        minutesLeft: Math.max(1, Math.round((entry.durationSeconds - entry.positionSeconds) / 60)),
        progressPercent: Math.round((entry.positionSeconds / entry.durationSeconds) * 100),
      };
    })
    .filter(Boolean);

  // ---- Browse by Category -----------------------------------------------
  const usedArtwork = new Set();
  const categoryTiles = BROWSE_CATEGORIES.map((category) => {
    const matches = catalog.filter((video) => matchesCategory(video, category));
    const art = BRAND_ART.categories[category.id];
    if (!matches.length) {
      const moodSource = art?.mood && byId(art.catalogId);
      return {
        category,
        count: 0,
        comingSoon: true,
        artwork: art?.imageUrl || (moodSource && still(moodSource, 480, 560, art.stillTime)) || '',
        fallback: '',
      };
    }
    const curated = art?.catalogId && matches.find((video) => video.id === art.catalogId);
    const pick = curated
      || matches.find((video) => video.muxPlaybackId && !usedArtwork.has(video.id))
      || matches[0];
    usedArtwork.add(pick.id);
    return {
      category,
      count: matches.length,
      artwork: art?.imageUrl || still(pick, 480, 560, curated ? art.stillTime : undefined) || pick.thumbnailUrl,
      fallback: pick.thumbnailUrl || FALLBACK_POSTER,
    };
  });

  // Coming Soon leads the Browse tiles. It shows its first title's artwork, or the empty tile style when none are published.
  const comingSoonTile = {
    category: { id: 'coming-soon', name: 'Coming Soon' },
    count: comingSoon.length,
    comingSoon: comingSoon.length === 0,
    artwork: comingSoon.find((item) => item.artwork)?.artwork || '',
    fallback: FALLBACK_POSTER,
  };

  // ---- New on PROtv / Spotlight -----------------------------------------
  const newOnProtv = isLive
    ? movieCatalog.slice(0, 12)
    : [];
  // Creators under agreement: one card per show, then every film that is not already in New on PROtv.
  const creatorShows = isLive ? creatorShowCards(catalog) : [];
  const moreCreatorFilms = isLive
    ? movieCatalog.filter((video) => isCreatorTitle(video) && !newOnProtv.includes(video))
    : [];
  // The newest creator film outside the hero, then the curated title.
  const spotlightSource = movieCatalog.find((video) => isCreatorTitle(video) && !FEATURED_PROTV_TITLE_IDS.includes(video.id))
    || byId(BRAND_ART.spotlight.catalogId)
    || movieCatalog.find((video) => !FEATURED_PROTV_TITLE_IDS.includes(video.id))
    || movieCatalog[0];
  const spotlight = spotlightSource
    ? {
      ...withBackdrop(spotlightSource),
      ...(BRAND_ART.spotlight.imageUrl ? { backdrop: BRAND_ART.spotlight.imageUrl } : {}),
    }
    : null;

  // ---- Editorial rails --------------------------------------------------
  const editorialRails = RAILS_AFTER_SPOTLIGHT
    .map((rail) => ({
      ...rail,
      // AI Cinema also carries creator shows, one card per show, ahead of its films.
      items: [...(rail.includeShows ? creatorShows : []), ...movieCatalog]
        .filter((video) => matchesCategory(video, rail)).slice(0, 12),
    }))
    .filter((rail) => rail.items.length > 0);
  const renderedIds = new Set([
    'continue-watching', 'categories', 'new-on-protv', 'submit',
    ...(comingSoon.length ? ['coming-soon'] : []),
    ...(creatorShows.length ? ['creator-series'] : []),
    ...(moreCreatorFilms.length ? ['creator-films'] : []),
    ...editorialRails.map((rail) => rail.id),
  ]);

  // ---- Hash-driven destination (nav, category tiles, footer links) -------
  const allCategories = [...BROWSE_CATEGORIES, ...EXTRA_BROWSE_CATEGORIES];
  const myListVideos = catalog.filter((video) => favorites.includes(video.id));
  let destination = null;
  if (selection && !renderedIds.has(selection)) {
    const category = allCategories.find((item) => item.id === selection);
    if (selection === 'my-list') {
      destination = user && myListVideos.length
        ? { id: 'my-list', title: 'My List', items: myListVideos, removable: true }
        : { id: 'my-list', empty: { title: 'Your list is waiting.', body: 'Browse PROtv and add movies, documentaries and shows you want to watch later.' } };
    } else if (selection === 'movies') {
      destination = { id: 'movies', title: 'Movies', items: movieCatalog };
    } else if (selection === 'coming-soon') {
      destination = { id: 'coming-soon', empty: { title: 'Nothing is announced just yet.', body: 'New series and films appear here with their trailers before they premiere on PROtv.' } };
    } else if (category) {
      const items = catalog.filter((video) => matchesCategory(video, category));
      destination = items.length
        ? { id: category.id, title: category.name, items }
        : { id: category.id, comingSoon: category.name };
    }
  }

  const stats = isLive
    ? [
      { label: 'Titles', value: catalog.length },
      { label: 'Genres', value: new Set(catalog.map((video) => video.category).filter(Boolean)).size },
    ]
    : [];
  const creatorArtSource = byId(BRAND_ART.creatorBanner.catalogId);
  const creatorArt = BRAND_ART.creatorBanner.imageUrl
    || (creatorArtSource && still(creatorArtSource, 1280, 720, BRAND_ART.creatorBanner.stillTime))
    || '';

  const renderRail = ({ id, title, items, viewAll, removable }) => (
    <StreamingRail key={id} id={id} title={title} viewAll={viewAll}>
      {items.map((video) => (
        <StreamingCard key={video.id} video={video} onInfo={setPreviewVideo} showRemove={removable} />
      ))}
    </StreamingRail>
  );

  return (
    <ProTVShell>
      <ProTVHeader />
      <main>
        <CinematicHero brand={brandSlide} titles={heroTitles} featuredPodcast />

        <div className="ptv-stack ptv-stack--lead">
        <CategoryShowcase tiles={[comingSoonTile, ...categoryTiles]} activeId={selection} />
        <ContinueWatchingRail items={continueWatchingItems} />
        <FeaturedPodcastSpotlight />

          {destination && (
            destination.comingSoon ? (
              <section id={destination.id} className="ptv-coming" aria-live="polite">
                <p className="ptv-coming__eyebrow">Coming to PRO<span>tv</span></p>
                <h2>{destination.comingSoon}</h2>
                <p className="ptv-coming__body">
                  We&apos;re building this collection now. The first {destination.comingSoon} titles will premiere here soon.
                </p>
                <div className="ptv-coming__actions">
                  <Link className="ptv-btn ptv-btn--primary" to="/#new-on-protv">Browse New on PROtv</Link>
                  <Link className="ptv-btn ptv-btn--ghost" to="/creators">Submit Your Film</Link>
                </div>
              </section>
            ) : destination.empty ? (
              <section id={destination.id} className="ptv-destination">
                <EmptyState title={destination.empty.title}>
                  {destination.empty.body}
                </EmptyState>
              </section>
            ) : renderRail(destination)
          )}

          {newOnProtv.length > 0 && renderRail({ id: 'new-on-protv', title: 'New on PROtv', items: newOnProtv, viewAll: { to: '/#movies' } })}
          {creatorShows.length > 0 && renderRail({ id: 'creator-series', title: 'Creator Series', items: creatorShows, viewAll: { to: '/shows' } })}
          {comingSoon.length > 0 && (
            <StreamingRail id="coming-soon" title="Coming Soon">
              {comingSoon.map((item) => <ComingSoonCard key={item.id} item={item} />)}
            </StreamingRail>
          )}
          {moreCreatorFilms.length > 0 && renderRail({ id: 'creator-films', title: 'More from PROtv Creators', items: moreCreatorFilms })}
        </div>

        <SpotlightFeature video={spotlight} />

        <div className="ptv-stack">
          {editorialRails.map(renderRail)}
        </div>

        <GetTheApp />

        <CreatorBanner imageUrl={creatorArt} stats={stats} />
      </main>
      <ProTVFooter />

      {previewVideo && (
        <MoviePreview video={previewVideo} onClose={() => setPreviewVideo(null)} />
      )}
    </ProTVShell>
  );
}
