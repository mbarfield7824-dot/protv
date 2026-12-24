const crypto = require('crypto');
const { sanitizeGrant } = require('../catalog/creatorRightsGrant');
const {
  createCreatorVideo,
  getVideoByCreatorProjectId,
  getVideoByAssetId,
  updateVideo,
  updateCreatorPosterTransfer,
  getCreatorEpisode,
  claimCreatorEpisode,
  updateCreatorEpisode,
  getTitleViewMetrics,
  getAppReportingSince,
  getTitleLiveMetrics,
  getCatalogViewMetrics,
  getAllVideosAdmin,
  transactCreatorSeries,
} = require('../firebase');
const {
  createAssetFromUrl,
  createPrivateAssetFromUrl,
  addPublicPlaybackId,
  deletePlaybackId,
  getAsset,
  getPlaybackId,
  deleteAsset,
  getUpload,
  createIntakeUpload,
  cancelUpload,
  addSignedPlaybackId,
  signPlayback,
} = require('../mux');
const { verifySignedBody } = require('../ads/adRevenueService');
const { logAdminEvent } = require('../adminBot/adminAudit');
const {
  validatePromotional, posterSource, transferPoster, promotionalBinding,
} = require('./creatorPromotional');
const { checkPremiereReadiness } = require('./premiereReadiness');
const { EPISODE_ACTIONS, CreatorEpisodeService, validateEpisodeRequest } = require('./creatorEpisodes');
const { SERIES_PROMOTION_ACTIONS, CreatorSeriesPromotionService, validateSeriesPromotionRequest } = require('./creatorSeriesPromotion');
const { INTAKE_ACTIONS, CreatorIntakeService, validateIntakeRequest, verifyIntakeAsset } = require('./creatorIntake');

const ACTIONS = new Set(['licensing', 'contracting', 'publishing', 'music_publishing', 'publishing_status', 'distribution', 'premiere_readiness', 'view_metrics', 'catalog_view_metrics', ...EPISODE_ACTIONS, ...SERIES_PROMOTION_ACTIONS, ...INTAKE_ACTIONS]);
const REQUEST_WINDOW_MS = 5 * 60 * 1000;
const MAX_VIEW_METRIC_TITLES = 500;

const validReportingStart = () => {
  const value = process.env.PLAYBACK_REPORTING_STARTED_AT || '';
  return Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
};

function requiredText(value, label, maxLength = 500) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new Error(`${label} is required and must be no more than ${maxLength} characters.`);
  }
  return value.trim();
}

function optionalText(value, maxLength = 5000) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function validateViewMetricTitleIds(titleIds) {
  if (!Array.isArray(titleIds) || titleIds.length > MAX_VIEW_METRIC_TITLES
    || titleIds.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id))) {
    throw new Error(`titleIds must list at most ${MAX_VIEW_METRIC_TITLES} valid catalog IDs.`);
  }
}

function validateCreatorActionRequest(rawBody, signature, secret, now = Date.now()) {
  verifySignedBody(rawBody, signature, secret);
  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new Error('The signed Creator Agent request is not valid JSON.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('The Creator Agent request must be an object.');
  }
  requiredText(payload.requestId, 'requestId', 200);
  if (!ACTIONS.has(payload.action)) throw new Error('The requested Creator Agent action is invalid.');
  if (!Number.isFinite(payload.timestamp) || Math.abs(now - payload.timestamp) > REQUEST_WINDOW_MS) {
    throw new Error('The Creator Agent request has expired.');
  }
  if (payload.action === 'premiere_readiness') {
    if (payload.requestId !== 'premiere_readiness') throw new Error('requestId must identify the readiness check.');
    return payload;
  }
  if (payload.action === 'catalog_view_metrics') {
    if (payload.requestId !== 'catalog_view_metrics') throw new Error('requestId must identify the catalog view metrics request.');
    return payload;
  }
  if (payload.action === 'view_metrics') {
    if (payload.requestId !== 'view_metrics') throw new Error('requestId must identify the view metrics request.');
    validateViewMetricTitleIds(payload.titleIds);
    return payload;
  }
  if (INTAKE_ACTIONS.has(payload.action)) return validateIntakeRequest(payload);
  if (EPISODE_ACTIONS.has(payload.action)) return validateEpisodeRequest(payload, now);
  if (SERIES_PROMOTION_ACTIONS.has(payload.action)) return validateSeriesPromotionRequest(payload);
  const project = payload.project;
  if (!project || typeof project !== 'object' || Array.isArray(project)) {
    throw new Error('Project details are required.');
  }
  if (!/^[0-9a-f-]{36}$/i.test(String(project.id || ''))) {
    throw new Error('A valid creator project ID is required.');
  }
  if (payload.requestId !== `${project.id}:${payload.action}`) {
    throw new Error('requestId must identify the creator project and action.');
  }
  requiredText(project.title, 'Project title', 300);
  if (String(project.contentType).trim().toLowerCase() === 'series') {
    throw new Error('Series are published one episode at a time, not through the title bridge.');
  }
  if (project.ownership?.status !== 'verified') {
    throw new Error('Creator ownership must be verified before this action.');
  }
  if (project.approval?.status !== 'approved') {
    throw new Error('Explicit Administrator approval is required for this action.');
  }
  if (isMusicVideo(project) !== (payload.action === 'music_publishing') && (payload.action === 'publishing' || payload.action === 'music_publishing')) {
    throw new Error('Music Videos must use Music publishing, and only Music Videos may use it.');
  }
  if (['publishing', 'music_publishing', 'publishing_status', 'distribution'].includes(payload.action)) {
    if (project.contract?.status !== 'signed' || !project.contract.signedAt) {
      throw new Error('A signed creator contract is required before publishing or distribution.');
    }
    if (payload.action === 'publishing') validatePromotional(project.promotional);
    if (payload.action === 'music_publishing') validateMusicPublication(project);
  }
  return payload;
}

function parseSourceUrl(value, creatorAgentOrigin) {
  let sourceUrl;
  try {
    sourceUrl = new URL(requiredText(value, 'Media source URL', 2000));
  } catch (error) {
    if (error.message.startsWith('Media source URL')) throw error;
    throw new Error('Media source URL must be a valid HTTPS URL.');
  }
  if (sourceUrl.protocol !== 'https:') throw new Error('Media source URL must use HTTPS.');
  if (creatorAgentOrigin) {
    const allowedOrigin = new URL(creatorAgentOrigin).origin;
    if (sourceUrl.origin !== allowedOrigin) {
      throw new Error('Media source URL does not match the configured Creator Agent origin.');
    }
  }
  return sourceUrl.toString();
}

function isMusicVideo(project) {
  return String(project?.contentType).trim().toLowerCase() === 'music video';
}

function validateMusicPublication(project) {
  if (project.musicRights?.status !== 'verified') {
    throw new Error('Music rights must be verified before publishing a Music Video.');
  }
  if (!requiredPromotionalPoster(project.promotional)) {
    throw new Error('A poster is required before publishing a Music Video.');
  }
  if (!optionalText(project.promotional.credits, 5000)) {
    throw new Error('Credits are required before publishing a Music Video.');
  }
  if (!optionalText(project.metadata?.language, 100) || !optionalText(project.metadata?.maturityRating, 50)) {
    throw new Error('Language and maturity rating are required before publishing a Music Video.');
  }
}

function requiredPromotionalPoster(promotional) {
  return validatePromotional(promotional).poster;
}

function metadataFromProject(project) {
  const metadata = project.metadata && typeof project.metadata === 'object' && !Array.isArray(project.metadata)
    ? project.metadata
    : {};
  const genre = optionalText(metadata.genre, 100) || 'Independent';
  if (isMusicVideo(project)) {
    const musicGenre = optionalText(metadata.genre, 100);
    return {
      title: requiredText(project.title, 'Project title', 300),
      description: optionalText(metadata.synopsis, 5000) || optionalText(project.description, 5000),
      category: 'Music',
      categories: ['Music'],
      genre: 'Music',
      genres: musicGenre ? [musicGenre] : [],
      creator: optionalText(project.creatorName, 300),
      contentType: 'MUSIC',
      musicFormat: 'music_video',
      language: optionalText(metadata.language, 100),
      maturityRating: optionalText(metadata.maturityRating, 50),
    };
  }
  return {
    title: requiredText(project.title, 'Project title', 300),
    description: optionalText(metadata.synopsis, 5000) || optionalText(project.description, 5000),
    category: genre,
    genre,
    creator: optionalText(project.creatorName, 300),
    contentType: 'MOVIE',
    language: optionalText(metadata.language, 100),
    maturityRating: optionalText(metadata.maturityRating, 50),
  };
}

class CreatorPublishingService {
  constructor({
    creatorAgentOrigin = '',
    publishingSecret = process.env.PROTV_PUBLISHING_SECRET || '',
    dependencies = {
      getTitleViewMetrics,
      getAppReportingSince,
      getTitleLiveMetrics,
      getCatalogViewMetrics,
      createCreatorVideo,
      getVideoByCreatorProjectId,
      updateVideo,
      updateCreatorPosterTransfer,
      transferPoster,
      getCreatorEpisode,
      claimCreatorEpisode,
      updateCreatorEpisode,
      createAssetFromUrl,
      createPrivateAssetFromUrl,
      addPublicPlaybackId,
      deletePlaybackId,
      getAsset,
      getPlaybackId,
      deleteAsset,
      getUpload,
      createIntakeUpload,
      cancelUpload,
      addSignedPlaybackId,
      signPlayback,
      getVideoByAssetId,
      getAllVideos: getAllVideosAdmin,
      transactSeries: transactCreatorSeries,
      logAdminEvent,
    },
  } = {}) {
    this.creatorAgentOrigin = creatorAgentOrigin;
    this.publishingSecret = publishingSecret;
    this.dependencies = dependencies;
    this.episodes = new CreatorEpisodeService({ creatorAgentOrigin, publishingSecret, dependencies });
    this.seriesPromotion = new CreatorSeriesPromotionService({ creatorAgentOrigin, publishingSecret, dependencies });
    this.intake = new CreatorIntakeService({ creatorAgentOrigin, dependencies });
  }

  async execute(payload) {
    const { action, project } = payload;
    if (action === 'premiere_readiness') return checkPremiereReadiness();
    if (action === 'view_metrics') {
      const [titles, appReportingSince, live] = await Promise.all([
        this.dependencies.getTitleViewMetrics(payload.titleIds), this.dependencies.getAppReportingSince(),
        this.dependencies.getTitleLiveMetrics(payload.titleIds),
      ]);
      return { reportingStartedAt: validReportingStart(), appReportingSince, live, titles };
    }
    if (action === 'catalog_view_metrics') {
      return { reportingStartedAt: validReportingStart(), titles: await this.dependencies.getCatalogViewMetrics() };
    }
    if (INTAKE_ACTIONS.has(action)) return this.intake.execute(payload);
    if (EPISODE_ACTIONS.has(action)) return this.episodes.execute(payload);
    if (SERIES_PROMOTION_ACTIONS.has(action)) return this.seriesPromotion.execute(payload);
    if (action === 'licensing' || action === 'contracting') {
      const externalId = `creator_${action}_${project.id}`;
      await this.audit(action, project.id, externalId, 'Accepted approved Creator Agent milestone.');
      return {
        externalId,
        status: 'recorded',
        message: `PROtv recorded the approved ${action} milestone.`,
      };
    }

    if (action === 'publishing' || action === 'music_publishing') return this.publish(payload);
    if (action === 'publishing_status') {
      const video = await this.dependencies.getVideoByCreatorProjectId(project.id);
      if (!video || project.catalogId !== video.id) {
        throw new Error('The linked catalog title could not be verified.');
      }
      return this.publicationResult(await this.refreshMuxStatus(video));
    }
    return this.distribute(payload);
  }

  publicationResult(video) {
    const failed = ['failed', 'ingestion_failed', 'errored', 'poster_transfer_failed'].includes(video.status);
    const ready = video.status === 'ready' && Boolean(video.muxPlaybackId) && video.approvalStatus === 'approved';
    return {
      externalId: video.id,
      status: ready ? 'published' : failed ? 'failed' : 'processing',
      message: ready ? 'PROtv confirms approved, playback-ready publication.'
        : failed ? `PROtv ingestion failed (${video.status}). Resolve the integration error before retrying.`
          : video.status === 'ready' ? 'Mux processing is complete; catalog approval or a playback ID is still required.'
            : 'Mux is processing the approved media. Distribution remains blocked until playback is ready.',
    };
  }

  async refreshMuxStatus(video) {
    if (video.status !== 'processing' || !video.muxAssetId) return video;
    const asset = await this.dependencies.getAsset(video.muxAssetId);
    if (asset.status === 'errored') {
      await this.dependencies.updateVideo(video.id, { status: 'errored' });
      return { ...video, status: 'errored' };
    }
    if (asset.status !== 'ready') return video;
    const playbackId = this.dependencies.getPlaybackId(asset);
    if (!playbackId) throw new Error('Mux finished processing without a public playback ID.');
    const updates = {
      status: 'ready',
      muxPlaybackId: playbackId,
      duration: asset.duration ? Math.round(asset.duration) : video.duration,
    };
    await this.dependencies.updateVideo(video.id, updates);
    return { ...video, ...updates };
  }

  async publish({ requestId, project }) {
    const promotional = validatePromotional(project.promotional);
    const binding = promotionalBinding(promotional);
    const existing = await this.dependencies.getVideoByCreatorProjectId(project.id);
    if (existing) {
      if (['poster_transfer_failed', 'poster_transferring'].includes(existing.status)) {
        if (!promotional.poster || existing.creatorPromotionalBinding !== binding) {
          throw new Error('Poster retry must match the reserved promotional asset and credits.');
        }
        if (existing.status === 'poster_transferring' && existing.posterTransferLeaseUntil > Date.now()) {
          throw new Error('Poster transfer is in progress; retry publishing later.');
        }
        return this.resumePoster(project, promotional, existing);
      }
      await this.audit('publishing', project.id, existing.id, 'Returned existing catalog title for an idempotent retry.');
      return this.publicationResult(existing);
    }

    if (!project.media || typeof project.media !== 'object') {
      throw new Error('A protected media source is required for publishing.');
    }
    const metadata = metadataFromProject(project);
    if (promotional.poster) posterSource(project.id, promotional.poster, this.creatorAgentOrigin, this.publishingSecret);
    const transferState = promotional.poster ? {
      status: 'poster_transferring',
      posterTransferToken: crypto.randomUUID(),
      posterTransferLeaseUntil: Date.now() + 120_000,
      creatorPromotionalBinding: binding,
    } : {};
    const reservation = await this.dependencies.createCreatorVideo(project.id, {
      ...metadata,
      credits: promotional.credits,
      thumbnailUrl: '',
      duration: 0,
      views: 0,
      createdBy: 'creator-agent',
      creatorRequestId: requestId,
      approvalStatus: 'draft',
      status: 'initializing',
      copyrightStatus: 'creator-owned',
      ...(project.contract.rokuCleared === true ? { rokuCleared: true } : {}),
      licenseType: optionalText(project.contract.scheduleCode, 20)
        ? `Creator Schedule ${optionalText(project.contract.scheduleCode, 20)}`
        : 'Creator Contract',
      rightsHolder: optionalText(project.ownership.copyrightHolderName, 300)
        || optionalText(project.creatorName, 300),
      commercialUseStatus: 'verified-contract',
      rightsVerificationNotes: isMusicVideo(project)
        ? `Ownership, music rights and signed contract were verified in the PROtv Creator Agent before Administrator-approved publishing. ${optionalText(project.musicRights.note, 2000)}`.trim()
        : 'Ownership and signed contract were verified in the PROtv Creator Agent before Administrator-approved publishing.',
      creatorContractReference: optionalText(project.contract.reference, 300),
      creatorContractSignedAt: project.contract.signedAt,
      // Fully executed PCL2-F films carry their connected-TV grant, so every PROtv app may offer them at release.
      ...(sanitizeGrant(project.contract.connectedTv) ? { ctvRights: sanitizeGrant(project.contract.connectedTv) } : {}),
      ...transferState,
    });
    const catalogId = reservation.id;
    if (!reservation.created) {
      const reserved = await this.dependencies.getVideoByCreatorProjectId(project.id);
      if (!reserved) throw new Error('The existing creator catalog reservation could not be loaded.');
      return this.publicationResult(reserved);
    }

    if (promotional.poster) {
      return this.ingestWithPoster(project, promotional, { id: catalogId, ...transferState });
    }
    return this.startMovieIngestion(project, catalogId);
  }

  async resumePoster(project, promotional, existing) {
    if (project.media?.storage !== 'mux') parseSourceUrl(project.media?.sourceUrl, this.creatorAgentOrigin);
    posterSource(project.id, promotional.poster, this.creatorAgentOrigin, this.publishingSecret);
    const state = {
      status: 'poster_transferring', posterTransferToken: crypto.randomUUID(),
      posterTransferLeaseUntil: Date.now() + 120_000, integrationError: '',
    };
    if (!await this.dependencies.updateCreatorPosterTransfer(existing.id, existing, state)) {
      throw new Error('Poster reservation changed; retry publishing later.');
    }
    return this.ingestWithPoster(project, promotional, { ...existing, ...state });
  }

  async ingestWithPoster(project, promotional, reservation) {
    let posterUrl;
    try {
      posterUrl = await this.dependencies.transferPoster(project.id, promotional.poster, {
        origin: this.creatorAgentOrigin, secret: this.publishingSecret,
      });
      if (typeof posterUrl !== 'string' || !posterUrl || posterUrl.includes('/api/integrations/protv/')) {
        throw new Error('Poster storage did not return a durable catalog URL.');
      }
    } catch {
      await this.dependencies.updateCreatorPosterTransfer(reservation.id, reservation, {
        status: 'poster_transfer_failed', posterTransferLeaseUntil: 0,
        integrationError: 'Poster transfer failed before Mux ingestion. Retry publishing with a fresh signed poster URL.',
      });
      throw new Error('Poster transfer failed before Mux ingestion. Retry publishing with a fresh signed poster URL.');
    }
    const updated = await this.dependencies.updateCreatorPosterTransfer(reservation.id, reservation, {
      status: 'initializing', posterTransferLeaseUntil: 0, integrationError: '',
      thumbnailUrl: posterUrl, posterUrl, credits: promotional.credits,
    });
    if (!updated) throw new Error('Poster reservation changed; Mux ingestion was not started.');
    return this.startMovieIngestion(project, reservation.id);
  }

  async startMovieIngestion(project, catalogId) {
    try {
      let asset;
      if (project.media.storage === 'mux') {
        // Uploaded straight to Mux at intake: reuse that asset rather than encoding and storing a second copy.
        asset = await verifyIntakeAsset(this.dependencies, {
          assetId: project.media.muxAssetId, projectId: project.id, slot: 'movie', sessionId: project.media.intakeSessionId,
        });
        if (!this.dependencies.getPlaybackId(asset)) await this.dependencies.addPublicPlaybackId(asset.id);
      } else {
        const sourceUrl = parseSourceUrl(project.media.sourceUrl, this.creatorAgentOrigin);
        asset = await this.dependencies.createAssetFromUrl(sourceUrl);
      }
      await this.dependencies.updateVideo(catalogId, {
        approvalStatus: 'approved',
        approvalNotes: 'Published after Creator Agent ownership, contract, and Administrator approval checks.',
        approvedBy: 'creator-agent',
        approvedAt: new Date().toISOString(),
        status: 'processing',
        muxAssetId: asset.id,
      });
    } catch (error) {
      await this.dependencies.updateVideo(catalogId, {
        status: 'ingestion_failed',
        integrationError: error instanceof Error ? error.message : 'Mux ingestion failed.',
      });
      throw error;
    }
    await this.audit('publishing', project.id, catalogId, 'Created an approved catalog title and started Mux processing.');
    return {
      externalId: catalogId,
      status: 'processing',
      message: `PROtv created catalog title ${catalogId}; Mux is processing the media.`,
    };
  }

  async distribute({ project }) {
    const video = await this.dependencies.getVideoByCreatorProjectId(project.id);
    if (!video) throw new Error('Publish this creator project before starting distribution.');
    if (project.catalogId && project.catalogId !== video.id) {
      throw new Error('The Creator Agent catalog reference does not match the linked PROtv title.');
    }

    const current = await this.refreshMuxStatus(video);
    if (current.status === 'errored') throw new Error('Mux could not process this title, so distribution cannot begin.');
    if (current.status !== 'ready' || !current.muxPlaybackId) {
      throw new Error('Mux is still processing this title. Retry distribution after playback is ready.');
    }

    const distributedAt = current.distributedAt || new Date().toISOString();
    await this.dependencies.updateVideo(current.id, {
      distributionStatus: 'active',
      distributedAt,
      distributedBy: 'creator-agent',
    });
    await this.audit('distribution', project.id, current.id, 'Activated distribution for the playback-ready catalog title.');
    return {
      externalId: current.id,
      status: 'active',
      message: `Distribution is active for PROtv catalog title ${current.id}.`,
    };
  }

  async audit(action, projectId, externalId, message) {
    await this.dependencies.logAdminEvent({
      type: `creator-agent.${action}`,
      message,
      actorId: 'creator-agent',
      details: { projectId, externalId },
    });
  }
}

module.exports = {
  CreatorPublishingService,
  validateCreatorActionRequest,
};
