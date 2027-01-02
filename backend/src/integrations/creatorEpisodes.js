const crypto = require('crypto');
const { verifyIntakeAsset } = require('./creatorIntake');
const { CreatorSeriesRecordService, validateSeriesProfile } = require('./creatorSeriesRecord');

// Episodes are ingested with no Mux playback ID at all. A public ID is created only at release, so before
// that there is nothing a viewer, a device or a leaked response could play. Unpublishing deletes the ID.
const EPISODE_ACTIONS = new Set(['episode_publishing', 'episode_status', 'episode_release', 'episode_unpublish']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BINDING = ['creatorProjectId', 'creatorSubmissionId', 'creatorEpisodeId', 'creatorMediaId', 'creatorMediaSha256', 'creatorContractReference', 'seriesId', 'seasonId', 'episodeNumber', 'seasonNumber'];
const CLOCK_TOLERANCE_MS = 60_000;

// The episode's revision is the one the agreement was signed for, or (season blanket agreement) a later revision the
// Creator Portal recorded for an episode delivered after signing. The portal decides eligibility; this independently
// re-checks the coverage it states: the same signed revision, the covered season and episode range, and either an
// episode unchanged since signing or an approved delivery of this exact video.
function coveredRevision({ project, submission, episode, coverage }) {
  if (project.contract.seriesSubmissionId === submission.id) return true;
  if (!coverage || coverage.kind !== 'season_blanket') return false;
  if (!UUID.test(String(coverage.signedSubmissionId || '')) || coverage.signedSubmissionId !== project.contract.seriesSubmissionId) return false;
  // throughSeason is stated only by a multi-season agreement; without it exactly one season is covered.
  const lastSeason = coverage.throughSeason === undefined ? coverage.season : coverage.throughSeason;
  if (!Number.isInteger(coverage.season) || !Number.isInteger(coverage.authorizedEpisodes) || coverage.authorizedEpisodes < 1
    || !Number.isInteger(lastSeason) || lastSeason < coverage.season || lastSeason - coverage.season >= 10
    || !Number.isInteger(episode.seasonNumber) || episode.seasonNumber < coverage.season || episode.seasonNumber > lastSeason || episode.number < 1 || episode.number > coverage.authorizedEpisodes) return false;
  if (coverage.signedEpisode === true) return true;
  const delivery = coverage.delivery;
  return Boolean(delivery && delivery.status === 'approved' && UUID.test(String(delivery.id || ''))
    && delivery.mediaId === episode.media.assetId && delivery.mediaSha256 === episode.media.sha256
    && UUID.test(String(delivery.approvedBy || '')) && Number.isFinite(Date.parse(delivery.approvedAt)));
}

function validateEpisodeRequest(payload, now = Date.now()) {
  const { project, episode, submission, authorization } = payload;
  for (const id of [project?.id, episode?.id, episode?.seasonId, episode?.media?.assetId, submission?.id, authorization?.actorId]) {
    if (!UUID.test(String(id || ''))) throw new Error('Valid series, submission, season, episode, media and Administrator IDs are required.');
  }
  if (!EPISODE_ACTIONS.has(payload.action)
    || payload.requestId !== `episode:${project.id}:${submission.id}:${episode.id}`
    || project.contentType !== 'Series') {
    throw new Error('Approved exact revision, valid signed agreement and explicit Administrator authorization are required.');
  }
  // A revoked agreement is exactly when an episode must still be able to come down.
  if (payload.action === 'episode_unpublish') return payload;
  validateSeriesProfile(payload.seriesProfile);
  if (submission.status !== 'approved'
    || !Number.isInteger(submission.revision) || submission.revision < 1
    || authorization.role !== 'admin' || !Number.isFinite(Date.parse(authorization.authorizedAt))
    || project.ownership?.status !== 'verified' || project.contract?.status !== 'signed'
    || !Number.isFinite(Date.parse(project.contract.signedAt)) || project.contract.revokedAt
    || !coveredRevision(payload) || project.contract.contentType !== 'Series'
    || project.contractApproval !== 'approved' || typeof project.contract.reference !== 'string'
    || !project.contract.reference.trim()) {
    throw new Error('Approved exact revision, valid signed agreement and explicit Administrator authorization are required.');
  }
  if (![episode.title, episode.synopsis, project.title, episode.seasonTitle, project.ownership.copyrightHolderName]
    .every((value) => typeof value === 'string' && value.trim() && value.length <= 10_000)
    || !Number.isInteger(episode.number) || episode.number < 1
    || !Number.isInteger(episode.seasonNumber) || episode.seasonNumber < 1
    || typeof episode.media.mimeType !== 'string' || !episode.media.mimeType.startsWith('video/')
    || !Number.isSafeInteger(episode.media.bytes) || episode.media.bytes <= 0
    || !/^[a-f0-9]{64}$/.test(episode.media.sha256 || '')) {
    throw new Error('Complete episode metadata and an immutable video revision are required.');
  }
  if (payload.action === 'episode_release') {
    const { release } = payload;
    if (!['scheduled', 'manual'].includes(release?.kind) || !Number.isFinite(Date.parse(release.releaseAt))) {
      throw new Error('Episode release requires a release time.');
    }
    if (release.kind === 'scheduled' && Date.parse(release.releaseAt) > now + CLOCK_TOLERANCE_MS) {
      throw new Error('This episode cannot be released before its scheduled time.');
    }
  }
  return payload;
}

// The language and maturity rating an Administrator recorded for the series, when the request states them.
const RATINGS = new Set(['TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA', 'G', 'PG', 'PG-13', 'R', 'NC-17', 'NR']);
function episodeClassification(metadata) {
  const language = typeof metadata?.language === 'string' ? metadata.language.trim() : '';
  return {
    ...(language && language.length <= 100 ? { language } : {}),
    ...(RATINGS.has(metadata?.maturityRating) ? { maturityRating: metadata.maturityRating } : {}),
  };
}

function episodeData({ project, episode, submission, authorization }) {
  return {
    contentType: 'EPISODE', title: episode.title, episodeTitle: episode.title, description: episode.synopsis,
    seriesId: project.id, seriesTitle: project.title, seasonId: episode.seasonId, seasonTitle: episode.seasonTitle,
    seasonNumber: episode.seasonNumber, episodeId: episode.id, episodeNumber: episode.number,
    category: project.genre || 'Independent', genre: project.genre || 'Independent',
    ...episodeClassification(project.metadata),
    views: 0, createdBy: 'creator-agent',
    creatorProjectId: project.id, creatorSubmissionId: submission.id, creatorSubmissionRevision: submission.revision,
    creatorEpisodeId: episode.id, creatorMediaId: episode.media.assetId, creatorMediaSha256: episode.media.sha256,
    creatorContractReference: project.contract.reference, creatorContractSignedAt: project.contract.signedAt,
    creatorEpisodeAuthorization: authorization,
    ...(project.contract.rokuCleared === true ? { rokuCleared: true } : {}),
    copyrightStatus: 'creator-owned', rightsHolder: project.ownership.copyrightHolderName,
    commercialUseStatus: 'verified-contract',
  };
}

// Delivering a later episode under a season blanket agreement records a new series revision, and scheduling then sends
// every waiting episode from it. An episode already prepared from an earlier revision is the same episode when only
// the revision moved forward and everything else it is bound to (video, hash, agreement, season, number) is unchanged.
// The request itself was already checked against the signed agreement and its coverage (validateEpisodeRequest).
function laterCoveredRevision(video, data, coverage) {
  return coverage?.kind === 'season_blanket' && video.creatorSubmissionId !== data.creatorSubmissionId
    && Number.isInteger(video.creatorSubmissionRevision) && data.creatorSubmissionRevision > video.creatorSubmissionRevision
    && BINDING.every((key) => key === 'creatorSubmissionId' || video[key] === data[key]);
}

// Pure state transition shared by the Firestore transaction and test stores.
function claimEpisode(existing, data, now, token) {
  const rebinding = existing && BINDING.some((key) => existing[key] !== data[key]);
  if (rebinding && existing.firstReleasedAt) {
    throw new Error('This episode was already released from a different approved revision. Unpublish and review it before replacing its video.');
  }
  if (!rebinding && (['preparing', 'held', 'ready'].includes(existing?.status)
    || (existing?.status === 'ingesting' && existing.ingestionLeaseUntil > now))) {
    return { video: existing, claimed: false };
  }
  return {
    claimed: true,
    video: {
      thumbnailUrl: '', duration: 0, ...existing, ...data, id: `creator_episode_${data.creatorEpisodeId}`,
      approvalStatus: 'draft', releaseStatus: 'held', muxPlaybackId: null, muxAssetId: null,
      status: 'ingesting', integrationError: '', ingestionAttempt: (existing?.ingestionAttempt || 0) + 1,
      ingestionToken: token, ingestionLeaseUntil: now + 60_000,
    },
  };
}

function episodeUpdateMatches(video, expected) {
  return Boolean(video?.creatorEpisodeAuthorization && video.contentType === 'EPISODE'
    && video.status === expected.status && video.ingestionToken === expected.ingestionToken);
}

function isReleased(video) {
  return video.status === 'ready' && video.approvalStatus === 'approved' && video.releaseStatus === 'published'
    && Boolean(video.muxPlaybackId);
}

function publicationResult(video) {
  const released = isReleased(video);
  const failed = video.status === 'failed';
  const mediaReady = released || video.status === 'held';
  return {
    externalId: video.id,
    status: released ? 'published' : failed ? 'failed' : 'processing',
    releaseStatus: released ? 'published' : 'held',
    mediaReady,
    message: released ? 'PROtv confirms the episode is released and playable.'
      : failed ? (video.integrationError || 'PROtv could not process this episode.')
        : mediaReady ? 'The video is ready and private. It has no playback address until it is released.'
          : 'The video is being processed privately. It has no playback address.',
  };
}

// A durable poster image (an uploaded PROtv poster or other image), not an auto-generated Mux video frame.
const isPoster = (url) => typeof url === 'string' && /^https:\/\//i.test(url) && !/^https:\/\/image\.mux\.com\//i.test(url);

class CreatorEpisodeService {
  constructor({ creatorAgentOrigin, publishingSecret = '', dependencies }) {
    this.origin = creatorAgentOrigin;
    this.dependencies = dependencies;
    this.seriesRecords = new CreatorSeriesRecordService({ creatorAgentOrigin, publishingSecret, dependencies });
  }

  async execute(payload) {
    const data = episodeData(payload);
    const video = await this.adoptRevision(payload, data, await this.dependencies.getCreatorEpisode(data.creatorEpisodeId));
    if (payload.action === 'episode_publishing') return this.prepare(payload, data);
    if (!video) throw new Error('This episode has not been prepared in PROtv.');
    if (BINDING.some((key) => video[key] !== data[key])) throw new Error('This request does not match the prepared episode revision.');
    if (payload.action === 'episode_status') return publicationResult(await this.refresh(video));
    return payload.action === 'episode_release' ? this.release(payload, video) : this.unpublish(video);
  }

  async adoptRevision(payload, data, video) {
    if (!video || payload.action === 'episode_unpublish' || !laterCoveredRevision(video, data, payload.coverage)) return video;
    const updates = { creatorSubmissionId: data.creatorSubmissionId, creatorSubmissionRevision: data.creatorSubmissionRevision };
    if (!await this.dependencies.updateCreatorEpisode(video.id, video, updates)) throw new Error('The episode changed while its revision was being updated. It will be tried again.');
    await this.audit('episode_revision', video, `Same video and agreement; now bound to series revision ${data.creatorSubmissionRevision} (was ${video.creatorSubmissionRevision}).`);
    return { ...video, ...updates };
  }

  async prepare(payload, data) {
    if (!this.origin) throw new Error('Creator Agent media origin is not configured.');
    const media = payload.episode.media;
    const intake = media.storage === 'mux';
    let url = null;
    if (intake) {
      // Uploaded straight to Mux at intake (private, no playback ID): verify it is this exact episode's asset.
      await verifyIntakeAsset(this.dependencies, {
        assetId: media.muxAssetId, projectId: data.creatorProjectId, slot: `episode:${data.creatorEpisodeId}`, sessionId: media.intakeSessionId,
      });
    } else {
      url = new URL(media.sourceUrl);
      const expectedPath = `/api/integrations/protv/series-media/${data.creatorProjectId}/${data.creatorSubmissionId}/${data.creatorEpisodeId}/${data.creatorMediaId}`;
      if (url.protocol !== 'https:' || url.origin !== new URL(this.origin).origin
        || url.pathname !== expectedPath || url.username || url.password) {
        throw new Error('Episode media source does not match the protected Creator Agent revision.');
      }
    }
    const claim = await this.dependencies.claimCreatorEpisode(data.creatorEpisodeId, data, Date.now(), crypto.randomUUID());
    if (!claim.claimed) return publicationResult(await this.refresh(claim.video));
    const video = claim.video;
    try {
      const asset = intake ? { id: media.muxAssetId }
        : await this.dependencies.createPrivateAssetFromUrl(url.toString(), { passthrough: `${video.id}:${video.ingestionAttempt}` });
      if (!asset?.id) throw new Error('Mux returned no episode asset ID.');
      const updates = { status: 'preparing', muxAssetId: asset.id, ingestionLeaseUntil: 0 };
      if (!await this.dependencies.updateCreatorEpisode(video.id, video, updates)) {
        throw new Error('The episode changed while it was being prepared. Its status will be checked again.');
      }
      await this.audit('episode_prepare', video, 'Started private processing. No playback address exists.');
      return publicationResult(await this.refresh({ ...video, ...updates }));
    } catch (error) {
      await this.dependencies.updateCreatorEpisode(video.id, video, {
        status: 'failed', ingestionLeaseUntil: 0,
        integrationError: error instanceof Error ? error.message : 'Episode ingestion failed.',
      });
      throw error;
    }
  }

  async refresh(video) {
    if (video.status === 'ingesting' && video.ingestionLeaseUntil <= Date.now()) {
      const updates = { status: 'failed', integrationError: 'Processing did not start. It will be tried again.' };
      await this.dependencies.updateCreatorEpisode(video.id, video, updates);
      return { ...video, ...updates };
    }
    if (video.status !== 'preparing' || !video.muxAssetId) return video;
    const asset = await this.dependencies.getAsset(video.muxAssetId);
    if (asset.status === 'errored') {
      const updates = { status: 'failed', integrationError: 'Mux could not process this video.' };
      await this.dependencies.updateCreatorEpisode(video.id, video, updates);
      return { ...video, ...updates };
    }
    if (asset.status !== 'ready') return video;
    const updates = { status: 'held', duration: Math.round(asset.duration || 0), mediaReadyAt: new Date().toISOString() };
    await this.dependencies.updateCreatorEpisode(video.id, video, updates);
    return { ...video, ...updates };
  }

  // Releases the episode, then (when the Administrator set an official series description) creates or updates the
  // series' show record. The show record never blocks or undoes the episode release; its outcome is reported.
  async release(payload, stored) {
    const result = await this.releaseEpisode(payload, stored);
    if (result.status !== 'published' || !payload.seriesProfile) return result;
    const video = await this.dependencies.getCreatorEpisode(stored.creatorEpisodeId);
    const note = video && isReleased(video) ? await this.seriesRecords.sync(payload, video) : null;
    // A first release can create the show record (and copy its poster) only after the episode is out; apply it now.
    if (video && isReleased(video) && !isPoster(video.posterUrl)) {
      const poster = await this.showPoster(video);
      if (poster) await this.dependencies.updateCreatorEpisode(video.id, video, { posterUrl: poster, thumbnailUrl: poster }).catch(() => false);
    }
    return note ? { ...result, message: `${result.message} ${note}` } : result;
  }

  // The artwork an episode tile shows: its own poster when one was set, otherwise its show's poster. Never throws.
  async showPoster(video) {
    if (isPoster(video.posterUrl)) return video.posterUrl;
    if (typeof this.dependencies.getAllVideos !== 'function') return null;
    try {
      const keys = [video.creatorSeriesProjectId, video.seriesId].filter(Boolean);
      if (!keys.length) return null;
      const show = (await this.dependencies.getAllVideos()).find((record) => record.contentType === 'SERIES' && isPoster(record.posterUrl)
        && keys.some((key) => record.id === `coming_soon_${key}` || record.id === `creator_series_${key}`
          || record.creatorSeriesProjectId === key || record.comingSoonProjectId === key));
      return show ? show.posterUrl : null;
    } catch {
      return null;
    }
  }

  async releaseEpisode({ release }, stored) {
    if (isReleased(stored)) return publicationResult(stored);
    const video = await this.refresh(stored);
    if (video.status !== 'held') return publicationResult(video);
    const asset = await this.dependencies.getAsset(video.muxAssetId);
    // Reuses an ID left by an interrupted attempt, so a retry never creates a second one.
    const playbackId = this.dependencies.getPlaybackId(asset) || (await this.dependencies.addPublicPlaybackId(asset.id)).id;
    if (!playbackId) throw new Error('Mux did not create a playback ID.');
    const releasedAt = new Date().toISOString();
    const frame = `https://image.mux.com/${playbackId}/thumbnail.jpg?width=1280&time=${Math.round((asset.duration || 0) * 0.1)}`;
    // Episode tiles and PROtv LIVE show the show poster; the video frame is kept as the wide hero image.
    const poster = await this.showPoster(video);
    const updates = {
      status: 'ready', approvalStatus: 'approved', releaseStatus: 'published', muxPlaybackId: playbackId,
      duration: Math.round(asset.duration || video.duration || 0), thumbnailUrl: poster || frame, heroImageUrl: frame,
      ...(poster ? { posterUrl: poster } : {}),
      releaseAt: release.releaseAt, releaseTimeZone: release.timeZone || null, releasedAt,
      firstReleasedAt: video.firstReleasedAt || releasedAt, firetvCleared: release.firetvCleared === true,
      approvedBy: video.creatorEpisodeAuthorization.actorId, approvedAt: releasedAt,
    };
    if (!await this.dependencies.updateCreatorEpisode(video.id, video, updates)) {
      const current = await this.dependencies.getCreatorEpisode(video.creatorEpisodeId);
      if (current && isReleased(current)) return publicationResult(current);
      throw new Error('The episode changed during release. It will be tried again.');
    }
    await this.audit('episode_release', video, `Released episode (${release.kind}).`);
    return publicationResult({ ...video, ...updates });
  }

  async unpublish(stored) {
    let video = stored;
    if (isReleased(video)) {
      const updates = { status: 'held', approvalStatus: 'draft', releaseStatus: 'held', muxPlaybackId: null, thumbnailUrl: '', heroImageUrl: '', unpublishedAt: new Date().toISOString() };
      if (!await this.dependencies.updateCreatorEpisode(video.id, video, updates)) throw new Error('The episode changed during unpublishing. Try again.');
      video = { ...video, ...updates };
    }
    // Runs on a retry too, so a playback ID left by an interrupted attempt is still removed.
    if (video.muxAssetId) {
      const asset = await this.dependencies.getAsset(video.muxAssetId);
      for (const item of asset.playback_ids || []) await this.dependencies.deletePlaybackId(asset.id, item.id);
    }
    await this.audit('episode_unpublish', video, 'Unpublished episode and removed its playback address.');
    const result = publicationResult(video);
    const note = await this.seriesRecords.hideIfUnreleased(video.creatorProjectId);
    return note ? { ...result, message: `${result.message} ${note}` } : result;
  }

  async audit(action, video, message) {
    await this.dependencies.logAdminEvent({
      type: `creator-agent.${action}`, message, actorId: 'creator-agent',
      details: { projectId: video.creatorProjectId, externalId: video.id },
    });
  }
}

module.exports = { EPISODE_ACTIONS, CreatorEpisodeService, validateEpisodeRequest, claimEpisode, episodeUpdateMatches, isReleased };
