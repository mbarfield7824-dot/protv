const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const { createCatalogRouter } = require('../src/catalog/router');
const { footageClearance } = require('../src/marketing/rights');

const US = { 'x-vercel-ip-country': 'US' };
const CLIENTS = {
  roku: { 'User-Agent': 'Roku/DVP-14.0 (114.00E04114A)', ...US },
  firetv: { 'User-Agent': 'okhttp/4.12.0', 'X-PROtv-Platform': 'firetv', ...US },
  samsung: { 'X-PROtv-Platform': 'samsung', ...US },
  ios: { 'X-PROtv-Platform': 'ios', ...US },
  appletv: { 'X-PROtv-Platform': 'appletv', ...US },
  android: { 'User-Agent': 'PROtv/1.0.2', ...US },
};
const MOVIE_ONLY = ['roku', 'appletv', 'samsung'];
const ALASKA = 'creator_10467562-4227-417b-8066-1428ac98b48e';
const GRANT = { templateCode: 'PCL2-F', territory: 'WORLDWIDE', signed: '2026-12-01', ends: '2099-12-02', reference: '18d809ef-29b3-4862-ad38-52c90125051e' };
const base = (id, extra) => ({
  id, title: id, creatorProjectId: id.replace('creator_', ''), createdBy: 'creator-agent', approvalStatus: 'approved', status: 'ready',
  muxPlaybackId: `playback${id.replace(/[^a-z0-9]/gi, '')}`, duration: 200, ctvRights: GRANT, rokuCleared: true, ...extra,
});
const music = (id, extra = {}) => base(id, { contentType: 'MUSIC', musicFormat: 'music_video', category: 'Music', genres: ['Hip-Hop'], maturityRating: 'TV-14', ...extra });
const film = base('creator_film', { contentType: 'MOVIE', category: 'Drama', approvedAt: '2026-01-01T00:00:00Z' });
const song = music('creator_song', { approvedAt: '2027-01-01T00:00:00Z' });

async function serve(context, records) {
  const app = express();
  app.use('/v1/catalog', createCatalogRouter({ loadApproved: async () => records, promotionStore: { list: async () => [] } }));
  const server = app.listen(0, '127.0.0.1');
  context.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  return async (path, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/catalog${path}`, { headers });
    return { status: response.status, body: await response.json() };
  };
}
const ids = (response) => response.body.items.map((item) => item.id);

test('a signed Music Video is listed, opened and played on every app', async (context) => {
  const get = await serve(context, [song, film]);
  for (const [platform, headers] of Object.entries(CLIENTS)) {
    const list = (await get('?view=all', headers)).body.items;
    const item = list.find((entry) => entry.id === song.id);
    const type = MOVIE_ONLY.includes(platform) ? 'MOVIE' : 'MUSIC';
    assert.equal(item?.contentType, type, platform);
    assert.equal(item.category, 'Music', platform);
    assert.equal((await get(`/titles/${song.id}`, headers)).body.contentType, type, platform);
    const playback = await get(`/titles/${song.id}/playback`, headers);
    assert.equal(playback.status, 200, platform);
    assert.equal(playback.body.muxPlaybackId, song.muxPlaybackId, platform);
    // Shown as a movie, it follows the films, so a newer song never takes a film's place in a banner.
    if (type === 'MOVIE') assert.deepEqual(list.map((entry) => entry.id), [film.id, song.id], platform);
  }
});

test('without a signed worldwide agreement in force, Music stays off every app and stays on the website', async (context) => {
  const blocked = [
    music('creator_nogrant', { ctvRights: undefined }),
    music('creator_usonly', { ctvRights: { ...GRANT, territory: 'US' } }),
    music('creator_otherdeal', { ctvRights: { ...GRANT, templateCode: 'STD6040' } }),
    music('creator_ended', { ctvRights: { ...GRANT, signed: '2020-01-01', ends: '2021-01-01' } }),
    music('creator_admin', { createdBy: 'admin' }),
    music(ALASKA),
  ];
  const get = await serve(context, [...blocked, film]);
  for (const [platform, headers] of Object.entries(CLIENTS)) {
    assert.deepEqual(ids(await get('?view=all', headers)), [film.id], platform);
    for (const title of blocked) {
      assert.equal((await get(`/titles/${title.id}`, headers)).status, 404, `${platform} ${title.id}`);
      assert.equal((await get(`/titles/${title.id}/playback`, headers)).status, 404, `${platform} ${title.id}`);
    }
  }
  assert.deepEqual(ids(await get('?view=all')), [film.id], 'an app that does not say which it is follows the same rule');
  assert.deepEqual(ids(await get('?view=music')).sort(), blocked.map((title) => title.id).sort());
  assert.equal((await get(`/titles/${ALASKA}/playback`)).status, 200);
});

test('the website keeps Music as Music, and an unreleased, unapproved or held song reaches no app', async (context) => {
  const get = await serve(context, [song, film,
    music('creator_draft', { approvalStatus: 'draft' }), music('creator_processing', { status: 'processing' }),
    music('creator_later', { releaseStatus: 'scheduled', releaseAt: '2099-01-01T00:00:00Z' }),
    music('creator_held', { rokuHold: true, firetvHold: true, samsungHold: true, appleHold: true, androidHold: true })]);
  assert.equal((await get('')).body.items.find((item) => item.id === song.id).contentType, 'MUSIC');
  assert.deepEqual(ids(await get('?view=movies')), [film.id]);
  for (const [platform, headers] of Object.entries(CLIENTS)) {
    assert.deepEqual(ids(await get('?view=all', headers)).sort(), [film.id, song.id].sort(), platform);
  }
});

test('a TV-MA song stays off Samsung (16+) and plays on the other apps; its footage is not cleared for commercials', async (context) => {
  const mature = music('creator_mature', { maturityRating: 'TV-MA' });
  const get = await serve(context, [mature]);
  for (const [platform, headers] of Object.entries(CLIENTS)) {
    assert.deepEqual(ids(await get('?view=all', headers)), platform === 'samsung' ? [] : [mature.id], platform);
  }
  assert.equal(footageClearance(mature, { now: new Date() }).allowed, false);
});
