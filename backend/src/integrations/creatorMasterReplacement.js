const { verifyIntakeAsset } = require('./creatorIntake');

// Administrator replacement of a published Creator film's master with a newer file the same creator uploaded to the
// Creator Portal (for example a corrected cut delivered as a new draft project). The new Mux asset must be the exact
// intake asset of that source project, ready and not test-mode. The previous asset is left untouched so the change can
// be reverted, and every previous value is kept in the audit log.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/i;

class MasterReplacementError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

async function replaceCreatorMaster(dependencies, input = {}, actorId) {
  const { videoId, sourceProjectId, mediaId, assetId, sessionId, sourceSha256 = '', approval = '' } = input;
  const note = String(approval || '').trim();
  if (note.length < 10) throw new MasterReplacementError('Record who approved the replacement and why.');
  if (!UUID.test(String(sourceProjectId || '')) || !UUID.test(String(mediaId || ''))) {
    throw new MasterReplacementError('A valid source Creator project and media ID are required.');
  }
  if (sourceSha256 && !SHA256.test(sourceSha256)) throw new MasterReplacementError('The source SHA-256 is invalid.');

  let video;
  try { video = await dependencies.getVideoById(String(videoId || '')); } catch { video = null; }
  if (!video) throw new MasterReplacementError('Title not found.', 404);
  if (video.contentType !== 'MOVIE' || !video.creatorProjectId) {
    throw new MasterReplacementError('Only a published Creator Portal film can have its master replaced here.');
  }
  if (video.status !== 'ready' || !video.muxAssetId) throw new MasterReplacementError('The title must be ready before its master is replaced.', 409);
  if (video.muxAssetId === assetId) throw new MasterReplacementError('That asset is already the master.', 409);

  let asset;
  try {
    asset = await verifyIntakeAsset(dependencies, { assetId, projectId: sourceProjectId, slot: 'movie', sessionId });
  } catch (error) {
    throw new MasterReplacementError(error.message, 409);
  }
  if (asset.status !== 'ready') throw new MasterReplacementError('Mux is still processing the new master.', 409);
  let playbackId = dependencies.getPlaybackId(asset);
  if (!playbackId) {
    const created = await dependencies.addPublicPlaybackId(asset.id);
    playbackId = created?.id || null;
  }
  if (!playbackId) throw new MasterReplacementError('Mux did not create a public playback ID.', 502);

  const updates = {
    muxAssetId: asset.id,
    muxPlaybackId: playbackId,
    duration: asset.duration ? Math.round(asset.duration) : video.duration,
    creatorMediaId: mediaId,
    creatorMediaSha256: sourceSha256 || null,
    creatorMasterSourceProjectId: sourceProjectId,
    creatorMasterReplacedAt: new Date().toISOString(),
  };
  await dependencies.updateVideo(video.id, updates);
  await dependencies.logAdminEvent({
    type: 'creator_master_replaced',
    message: `Replaced the master of ${video.title || video.id} with Creator Portal media ${mediaId}.`,
    actorId,
    details: {
      videoId: video.id, approval: note.slice(0, 2000), sourceProjectId, mediaId,
      newAssetId: asset.id, newPlaybackId: playbackId, newDuration: updates.duration,
      previousAssetId: video.muxAssetId, previousPlaybackId: video.muxPlaybackId || null, previousDuration: video.duration ?? null,
      previousMediaId: video.creatorMediaId || null, previousMediaSha256: video.creatorMediaSha256 || null,
    },
  }).catch(() => {});
  return { videoId: video.id, ...updates, previousAssetId: video.muxAssetId, previousDuration: video.duration ?? null };
}

module.exports = { MasterReplacementError, replaceCreatorMaster };
