const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');

const ADMIN_ONLY = ['createdBy', 'approvedBy', 'approvalNotes', 'muxAssetId', 'muxUploadId', 'integrationError',
  'rightsRemediation', 'creatorMasterSourceProjectId', 'distributedBy', 'protvOriginalUpdatedBy'];

test('public video list and title responses leave out admin-only fields', async (context) => {
  const firebase = require('../src/firebase');
  const slugs = require('../src/catalog/slugs');
  const record = {
    id: 'film-1', title: 'Public Film', status: 'ready', approvalStatus: 'approved', contentType: 'movie',
    muxPlaybackId: 'playback-1', duration: 600, description: 'A public film.',
    createdBy: 'creator-uid', approvedBy: 'admin-uid', approvalNotes: 'Internal review note',
    muxAssetId: 'asset-1', muxUploadId: 'upload-1', integrationError: 'old error',
    rightsRemediation: { note: 'internal' }, creatorMasterSourceProjectId: 'project-1',
    distributedBy: 'admin-uid', protvOriginalUpdatedBy: 'admin-uid',
  };
  context.mock.method(firebase, 'getApprovedVideos', async () => [{ ...record }]);
  context.mock.method(firebase, 'getVideoById', async (id) => {
    if (id !== record.id) throw new Error('Video not found');
    return { ...record };
  });
  context.mock.method(slugs, 'publicPathsFor', async () => ({ decorate: (videos) => videos }));

  const routePath = require.resolve('../src/routes/videos');
  delete require.cache[routePath];
  const app = express();
  app.use('/videos', require(routePath));
  const server = app.listen(0, '127.0.0.1');
  context.after(() => {
    server.close();
    delete require.cache[routePath];
  });
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const list = await fetch(`${base}/videos`);
  assert.equal(list.status, 200);
  const videos = await list.json();
  assert.equal(videos.length, 1);
  const single = await fetch(`${base}/videos/film-1`);
  assert.equal(single.status, 200);
  const title = await single.json();

  for (const body of [videos[0], title]) {
    assert.equal(body.id, 'film-1');
    assert.equal(body.title, 'Public Film');
    assert.equal(body.muxPlaybackId, 'playback-1');
    for (const field of ADMIN_ONLY) assert.equal(Object.hasOwn(body, field), false, field);
  }
});
