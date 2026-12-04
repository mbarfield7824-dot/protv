const test = require('node:test');
const assert = require('node:assert/strict');
const { intakePassthrough } = require('../src/integrations/creatorIntake');
const { replaceCreatorMaster } = require('../src/integrations/creatorMasterReplacement');

const SOURCE = 'a3bb667a-058e-444a-81fc-55a809afe8b9';
const MEDIA = 'd79a5a3b-b5e3-40a7-a0a7-7f294b03ba58';
const input = { videoId: 'creator_x', sourceProjectId: SOURCE, mediaId: MEDIA, assetId: 'NEWASSET', sessionId: MEDIA, approval: 'Owner 2026-12-04: swap to the creator\'s new cut.' };

function deps(overrides = {}) {
  const calls = { updates: [], audits: [], playback: 0 };
  const video = { id: 'creator_x', title: 'Film', contentType: 'MOVIE', creatorProjectId: 'p', status: 'ready', muxAssetId: 'OLD', muxPlaybackId: 'oldpb', duration: 2115 };
  const asset = { id: 'NEWASSET', status: 'ready', duration: 2482.56, passthrough: intakePassthrough({ projectId: SOURCE, slot: 'movie', sessionId: MEDIA }), playback_ids: [] };
  return {
    calls,
    getVideoById: async () => overrides.video || video,
    getAsset: async () => overrides.asset || asset,
    getPlaybackId: (a) => (a.playback_ids || []).find((p) => p.policy === 'public')?.id || null,
    addPublicPlaybackId: async () => { calls.playback += 1; return { id: 'newpb' }; },
    updateVideo: async (id, u) => { calls.updates.push([id, u]); },
    logAdminEvent: async (e) => { calls.audits.push(e); },
  };
}

test('replaces the master with the exact intake asset, adds a public playback ID and audits the previous values', async () => {
  const d = deps();
  const result = await replaceCreatorMaster(d, input, 'admin');
  assert.equal(d.calls.playback, 1);
  assert.deepEqual(d.calls.updates[0][1].muxAssetId, 'NEWASSET');
  assert.equal(d.calls.updates[0][1].muxPlaybackId, 'newpb');
  assert.equal(d.calls.updates[0][1].duration, 2483);
  assert.equal(d.calls.audits[0].details.previousAssetId, 'OLD');
  assert.equal(result.previousDuration, 2115);
});

test('refuses an asset from another project, an unready asset, a non-film and a missing approval', async () => {
  await assert.rejects(replaceCreatorMaster(deps({ asset: { id: 'NEWASSET', status: 'ready', passthrough: 'other' } }), input, 'a'), /does not match/);
  const d = deps(); const unready = { ...(await d.getAsset()), status: 'preparing' };
  await assert.rejects(replaceCreatorMaster(deps({ asset: unready }), input, 'a'), /still processing/);
  await assert.rejects(replaceCreatorMaster(deps({ video: { contentType: 'EPISODE', creatorProjectId: 'p', status: 'ready', muxAssetId: 'OLD' } }), input, 'a'), /Creator Portal film/);
  await assert.rejects(replaceCreatorMaster(deps(), { ...input, approval: '' }, 'a'), /approved/);
});
