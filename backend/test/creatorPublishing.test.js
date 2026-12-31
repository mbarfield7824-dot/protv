const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const {
  CreatorPublishingService,
  validateCreatorActionRequest,
} = require('../src/integrations/creatorPublishingService');
const { transferMatches } = require('../src/integrations/creatorPromotional');
const { publicTitle } = require('../src/catalog/readModel');

function signedRequest(overrides = {}) {
  const payload = {
    requestId: '4d7132eb-2a9d-4de0-a455-05467113a97e:publishing',
    timestamp: Date.now(),
    action: 'publishing',
    project: {
      id: '4d7132eb-2a9d-4de0-a455-05467113a97e',
      title: 'Creator Film',
      ownership: { status: 'verified' },
      approval: { status: 'approved' },
      contract: { status: 'signed', signedAt: new Date().toISOString() },
    },
    ...overrides,
  };
  const rawBody = JSON.stringify(payload);
  return {
    payload,
    rawBody,
    signature: crypto.createHmac('sha256', 'publishing-secret').update(rawBody).digest('hex'),
  };
}

test('accepts an exact signed, approved Creator Agent request', () => {
  const request = signedRequest();
  assert.deepEqual(
    validateCreatorActionRequest(request.rawBody, request.signature, 'publishing-secret'),
    request.payload,
  );
});

test('rejects tampered and expired Creator Agent requests', () => {
  const request = signedRequest();
  assert.throws(
    () => validateCreatorActionRequest(`${request.rawBody} `, request.signature, 'publishing-secret'),
    /signature/i,
  );

  const expired = signedRequest({ timestamp: Date.now() - (6 * 60 * 1000) });
  assert.throws(
    () => validateCreatorActionRequest(expired.rawBody, expired.signature, 'publishing-secret'),
    /expired/i,
  );
});

test('rejects publishing without verified ownership, approval, or signature', () => {
  for (const project of [
    {
      id: '4d7132eb-2a9d-4de0-a455-05467113a97e',
      title: 'Creator Film',
      ownership: { status: 'pending' },
      approval: { status: 'approved' },
      contract: { status: 'signed', signedAt: new Date().toISOString() },
    },
    {
      id: '4d7132eb-2a9d-4de0-a455-05467113a97e',
      title: 'Creator Film',
      ownership: { status: 'verified' },
      approval: { status: 'rejected' },
      contract: { status: 'signed', signedAt: new Date().toISOString() },
    },
    {
      id: '4d7132eb-2a9d-4de0-a455-05467113a97e',
      title: 'Creator Film',
      ownership: { status: 'verified' },
      approval: { status: 'approved' },
      contract: { status: 'link_issued', signedAt: null },
    },
  ]) {
    const request = signedRequest({ project });
    assert.throws(
      () => validateCreatorActionRequest(request.rawBody, request.signature, 'publishing-secret'),
    );
  }
});

function publishingPayload() {
  return {
    requestId: '4d7132eb-2a9d-4de0-a455-05467113a97e:publishing',
    action: 'publishing',
    project: {
      id: '4d7132eb-2a9d-4de0-a455-05467113a97e',
      title: 'Creator Film',
      description: 'A creator-owned film.',
      creatorName: 'Creator',
      metadata: { synopsis: 'A film.', genre: 'Drama' },
      ownership: { status: 'verified', copyrightHolderName: 'Creator' },
      contract: {
        status: 'signed',
        signedAt: new Date().toISOString(),
        scheduleCode: 'A',
        reference: 'envelope-1',
      },
      media: {
        sourceUrl: 'https://creator.example/api/integrations/protv/media/project/asset',
      },
    },
  };
}

function dependencies(overrides = {}) {
  return {
    createCreatorVideo: async () => ({
      id: 'creator_4d7132eb-2a9d-4de0-a455-05467113a97e',
      created: true,
    }),
    getVideoByCreatorProjectId: async () => null,
    updateVideo: async () => true,
    createAssetFromUrl: async () => ({ id: 'mux-asset-1' }),
    getAsset: async () => ({ status: 'ready', duration: 120 }),
    getPlaybackId: () => 'playback-1',
    logAdminEvent: async () => ({}),
    ...overrides,
  };
}

test('publishing reserves one catalog ID and starts Mux from the allowlisted Creator Agent', async () => {
  const updates = [];
  let sourceUrl = '';
  const service = new CreatorPublishingService({
    creatorAgentOrigin: 'https://creator.example',
    dependencies: dependencies({
      createAssetFromUrl: async (url) => {
        sourceUrl = url;
        return { id: 'mux-asset-1' };
      },
      updateVideo: async (id, update) => updates.push({ id, update }),
    }),
  });

  const result = await service.execute(publishingPayload());
  assert.equal(result.status, 'processing');
  assert.equal(sourceUrl, publishingPayload().project.media.sourceUrl);
  assert.equal(updates[0].update.muxAssetId, 'mux-asset-1');
});

test('a fully executed PCL2-F grant from the Creator Portal is recorded on the new title; anything else is not', async () => {
  const grant = { templateCode: 'PCL2-F', territory: 'WORLDWIDE', signed: '2026-12-03', ends: '2028-12-02', reference: '18d809ef-29b3-4862-ad38-52c90125051e' };
  for (const [connectedTv, expected] of [[grant, grant], [{ ...grant, territory: 'US' }, undefined], [undefined, undefined]]) {
    let created;
    const service = new CreatorPublishingService({
      creatorAgentOrigin: 'https://creator.example',
      dependencies: dependencies({ createCreatorVideo: async (_id, data) => { created = data; return { id: 'creator_4d7132eb-2a9d-4de0-a455-05467113a97e', created: true }; } }),
    });
    const payload = publishingPayload();
    payload.project.contract.connectedTv = connectedTv;
    await service.execute(payload);
    assert.deepEqual(created.ctvRights, expected);
  }
});

test('publishing retry returns the existing title without contacting Mux', async () => {
  let muxCalls = 0;
  const service = new CreatorPublishingService({
    creatorAgentOrigin: 'https://creator.example',
    dependencies: dependencies({
      getVideoByCreatorProjectId: async () => ({ id: 'catalog-1', status: 'processing' }),
      createAssetFromUrl: async () => {
        muxCalls += 1;
        return { id: 'unexpected' };
      },
    }),
  });

  const result = await service.execute(publishingPayload());
  assert.equal(result.externalId, 'catalog-1');
  assert.equal(muxCalls, 0);
});

test('status requests preserve signature, approval and signed-contract checks', () => {
  const base = signedRequest().payload;
  const status = { ...base, action: 'publishing_status', requestId: `${base.project.id}:publishing_status` };
  const request = signedRequest(status);
  assert.equal(validateCreatorActionRequest(request.rawBody, request.signature, 'publishing-secret').action, 'publishing_status');
  assert.throws(() => validateCreatorActionRequest(request.rawBody, 'bad', 'publishing-secret'), /signature/i);
  for (const change of [{ ownership: { status: 'pending' } }, { approval: null }, { contract: { status: 'link_issued' } }]) {
    const invalid = signedRequest({ ...status, project: { ...base.project, ...change } });
    assert.throws(() => validateCreatorActionRequest(invalid.rawBody, invalid.signature, 'publishing-secret'));
  }
});

test('a concurrent catalog reservation returns normalized readiness without duplicate ingestion', async () => {
  let reads = 0;
  const service = new CreatorPublishingService({
    creatorAgentOrigin: 'https://creator.example',
    dependencies: dependencies({
      getVideoByCreatorProjectId: async () => ++reads === 1 ? null : ({
        id: 'catalog-1', status: 'ready', muxPlaybackId: 'playback-1', approvalStatus: 'approved',
      }),
      createCreatorVideo: async () => ({ id: 'catalog-1', created: false }),
      createAssetFromUrl: async () => assert.fail('A concurrent reservation must not create another Mux asset'),
    }),
  });
  assert.equal((await service.execute(publishingPayload())).status, 'published');
  assert.equal(reads, 2);
});

test('status reconciliation confirms Mux readiness without re-ingesting or activating distribution', async () => {
  const updates = [];
  let reads = 0;
  const service = new CreatorPublishingService({
    dependencies: dependencies({
      getVideoByCreatorProjectId: async () => ({ id: 'catalog-1', status: 'processing', muxAssetId: 'asset-1', approvalStatus: 'approved' }),
      getAsset: async (id) => { assert.equal(id, 'asset-1'); reads += 1; return { status: 'ready', duration: 120 }; },
      updateVideo: async (id, update) => updates.push({ id, update }),
      createAssetFromUrl: async () => assert.fail('Status checks must not create Mux assets'),
      createCreatorVideo: async () => assert.fail('Status checks must not reserve catalog titles'),
      logAdminEvent: async () => assert.fail('Status checks must not activate distribution'),
    }),
  });
  const payload = { action: 'publishing_status', project: { id: 'project-1', catalogId: 'catalog-1' } };
  assert.deepEqual(await service.execute(payload), {
    externalId: 'catalog-1', status: 'published', message: 'PROtv confirms approved, playback-ready publication.',
  });
  assert.equal(reads, 1);
  assert.deepEqual(updates, [{ id: 'catalog-1', update: { status: 'ready', muxPlaybackId: 'playback-1', duration: 120 } }]);
  await assert.rejects(() => service.execute({ ...payload, project: { ...payload.project, catalogId: 'wrong' } }), /could not be verified/);
  assert.equal(reads, 1);
});

test('status checks retain processing, failures and approval gates', async () => {
  for (const [status, assetStatus, approval, playback, expected] of [
    ['processing', 'preparing', 'approved', null, 'processing'],
    ['processing', 'errored', 'approved', null, 'failed'],
    ['ingestion_failed', null, 'approved', null, 'failed'],
    ['ready', null, 'draft', 'playback-1', 'processing'],
    ['ready', null, 'approved', null, 'processing'],
    ['ready', null, 'approved', 'playback-1', 'published'],
  ]) {
    const service = new CreatorPublishingService({
      dependencies: dependencies({
        getVideoByCreatorProjectId: async () => ({ id: 'catalog-1', status, muxAssetId: 'asset-1', approvalStatus: approval, muxPlaybackId: playback }),
        getAsset: async () => ({ status: assetStatus }),
        createAssetFromUrl: async () => assert.fail('Unexpected ingestion'),
      }),
    });
    assert.equal((await service.execute({ action: 'publishing_status', project: { id: 'project-1', catalogId: 'catalog-1' } })).status, expected);
  }
});

test('Mux read failures and missing playback IDs never confirm publication', async () => {
  for (const getAsset of [async () => { throw new Error('Mux unavailable'); }, async () => ({ status: 'ready' })]) {
    const service = new CreatorPublishingService({
      dependencies: dependencies({
        getVideoByCreatorProjectId: async () => ({ id: 'catalog-1', status: 'processing', muxAssetId: 'asset-1' }),
        getAsset, getPlaybackId: () => null,
        updateVideo: async () => assert.fail('No verified state to persist'),
      }),
    });
    await assert.rejects(() => service.execute({ action: 'publishing_status', project: { id: 'project-1', catalogId: 'catalog-1' } }), /Mux unavailable|without a public playback ID/);
  }
});

test('distribution waits for Mux readiness and activates a ready title', async () => {
  const payload = publishingPayload();
  payload.action = 'distribution';
  payload.project.catalogId = 'catalog-1';
  const updates = [];
  const processingService = new CreatorPublishingService({
    dependencies: dependencies({
      getVideoByCreatorProjectId: async () => ({
        id: 'catalog-1',
        status: 'processing',
        muxAssetId: 'mux-asset-1',
      }),
      getAsset: async () => ({ status: 'preparing' }),
    }),
  });

  await assert.rejects(() => processingService.execute(payload), /still processing/);

  const readyService = new CreatorPublishingService({
    dependencies: dependencies({
      getVideoByCreatorProjectId: async () => ({
        id: 'catalog-1',
        status: 'processing',
        muxAssetId: 'mux-asset-1',
      }),
      updateVideo: async (id, update) => updates.push({ id, update }),
    }),
  });
  const result = await readyService.execute(payload);
  assert.equal(result.status, 'active');
  assert.equal(updates.at(-1).update.distributionStatus, 'active');
});

test('local poster retry storage exports token-checked updates without touching unrelated metadata', (context) => {
  const fs = require('node:fs');
  const storage = require('../src/storage');
  const file = require('path').resolve(__dirname, '../.data/videos.json');
  let records = {};
  const exists = fs.existsSync;
  const read = fs.readFileSync;
  context.mock.method(fs, 'existsSync', (name) => name === file ? true : exists(name));
  context.mock.method(fs, 'readFileSync', (name, ...args) => name === file ? JSON.stringify(records) : read(name, ...args));
  context.mock.method(fs, 'writeFileSync', (name, data) => {
    assert.equal(name, file);
    records = JSON.parse(data);
  });
  const id = storage.createCreatorVideo('local-project', {
    title: 'Original movie', credits: 'Original credits',
    status: 'poster_transfer_failed', posterTransferToken: 'old',
  }).id;
  const expected = { status: 'poster_transfer_failed', posterTransferToken: 'old' };
  assert.equal(storage.updateCreatorPosterTransfer(id, expected, {
    status: 'poster_transferring', posterTransferToken: 'new',
  }), true);
  assert.equal(storage.updateCreatorPosterTransfer(id, expected, { status: 'initializing' }), false);
  assert.equal(storage.getVideoById(id).title, 'Original movie');
  assert.equal(storage.getVideoById(id).credits, 'Original credits');
});

test.describe('movie promotional publishing', () => {
  function posterPayload() {
    const payload = publishingPayload();
    const assetId = 'poster-asset-1';
    const expires = String(Math.floor(Date.now() / 1000) + 300);
    const signature = crypto.createHmac('sha256', 'publishing-secret')
      .update(`${payload.project.id}:${assetId}:poster:${expires}`).digest('hex');
    payload.project.promotional = {
      credits: 'Director: Creator\nCast: First, Second',
      poster: {
        assetId, mimeType: 'image/png', bytes: 100,
        sourceUrl: `https://creator.example/api/integrations/protv/promotional/${payload.project.id}/${assetId}?expires=${expires}&signature=${signature}`,
      },
    };
    return payload;
  }

  function movieStore(overrides = {}) {
    let video = null;
    let muxCalls = 0;
    let transfers = 0;
    const events = [];
    const deps = dependencies({
      getVideoByCreatorProjectId: async () => video,
      createCreatorVideo: async (projectId, data) => {
        if (video) return { id: video.id, created: false };
        video = { id: `creator_${projectId}`, ...data };
        return { id: video.id, created: true };
      },
      updateCreatorPosterTransfer: async (id, expected, updates) => {
        if (!transferMatches(video, expected)) return false;
        video = { ...video, ...updates };
        return true;
      },
      updateVideo: async (id, updates) => { video = { ...video, ...updates }; },
      transferPoster: async () => {
        transfers += 1;
        events.push('poster');
        return 'https://catalog.example/posters/creator.png';
      },
      createAssetFromUrl: async (url) => {
        muxCalls += 1;
        events.push('mux');
        assert.equal(url, publishingPayload().project.media.sourceUrl);
        return { id: 'mux-1' };
      },
      ...overrides,
    });
    const service = new CreatorPublishingService({
      creatorAgentOrigin: 'https://creator.example', publishingSecret: 'publishing-secret', dependencies: deps,
    });
    return { service, events, video: () => video, muxCalls: () => muxCalls, transfers: () => transfers };
  }

  test('poster is durably persisted with credits before primary video Mux ingestion; retries are idempotent', async () => {
    const store = movieStore();
    const payload = posterPayload();
    const first = await store.service.execute(payload);
    assert.equal(first.status, 'processing');
    assert.deepEqual(store.events, ['poster', 'mux']);
    assert.equal(store.video().thumbnailUrl, store.video().posterUrl);
    assert.equal(store.video().credits, payload.project.promotional.credits);
    assert.equal(store.video().approvalStatus, 'approved');
    assert.equal(JSON.stringify(store.video()).includes('signature='), false);
    assert.equal(JSON.stringify(store.video()).includes('/api/integrations/protv/'), false);
    assert.equal(publicTitle({ ...store.video(), muxPlaybackId: 'public' }).credits, payload.project.promotional.credits);
    await store.service.execute(payload);
    assert.equal(store.transfers(), 1);
    assert.equal(store.muxCalls(), 1);
  });

  test('legacy missing and empty promotional fields preserve movie publishing without poster transfer', async () => {
    for (const promotional of [undefined, null, '', {}, { credits: '', poster: null }, { credits: '', poster: '' }]) {
      const store = movieStore();
      const payload = publishingPayload();
      payload.project.promotional = promotional;
      assert.equal((await store.service.execute(payload)).status, 'processing');
      assert.equal(store.video().credits, '');
      assert.equal(store.transfers(), 0);
      assert.equal(store.muxCalls(), 1);
    }
  });

  test('poster transfer failure keeps an unapproved retryable reservation and never starts Mux', async () => {
    let fail = true;
    const store = movieStore({ transferPoster: async () => {
      if (fail) throw new Error('private signed URL must not appear in public errors');
      return 'https://catalog.example/posters/creator.png';
    } });
    const payload = posterPayload();
    await assert.rejects(store.service.execute(payload), /Poster transfer failed before Mux/);
    const id = store.video().id;
    assert.equal(store.video().status, 'poster_transfer_failed');
    assert.equal(store.video().approvalStatus, 'draft');
    assert.equal(store.muxCalls(), 0);
    assert.equal(store.video().integrationError.includes('private signed'), false);
    const changed = posterPayload();
    changed.project.promotional.credits = 'Changed';
    await assert.rejects(store.service.execute(changed), /must match/);
    fail = false;
    await store.service.execute(posterPayload());
    assert.equal(store.video().id, id);
    assert.equal(store.video().approvalStatus, 'approved');
    assert.equal(store.muxCalls(), 1);
  });

  test('concurrent retries cannot steal a live transfer reservation', async () => {
    let release;
    const store = movieStore({ transferPoster: () => new Promise((resolve) => { release = resolve; }) });
    const pending = store.service.execute(posterPayload());
    while (!release) await new Promise((resolve) => setImmediate(resolve));
    await assert.rejects(store.service.execute(posterPayload()), /in progress/);
    release('https://catalog.example/posters/creator.png');
    await pending;
    assert.equal(store.muxCalls(), 1);
  });

  test('expired transfer leases are safely reclaimed and stale workers cannot start Mux', async () => {
    const releases = [];
    const store = movieStore({
      transferPoster: () => new Promise((resolve) => releases.push(resolve)),
    });
    const first = store.service.execute(posterPayload());
    while (releases.length < 1) await new Promise((resolve) => setImmediate(resolve));
    store.video().posterTransferLeaseUntil = 0;
    const second = store.service.execute(posterPayload());
    while (releases.length < 2) await new Promise((resolve) => setImmediate(resolve));
    releases[0]('https://catalog.example/posters/stale.png');
    await assert.rejects(first, /reservation changed/);
    assert.equal(store.muxCalls(), 0);
    releases[1]('https://catalog.example/posters/current.png');
    await second;
    assert.equal(store.muxCalls(), 1);
    assert.equal(store.video().thumbnailUrl, 'https://catalog.example/posters/current.png');
  });

  test('uncertain Mux failure is not automatically retried after a safe poster transfer', async () => {
    let muxCalls = 0;
    const store = movieStore({
      createAssetFromUrl: async () => { muxCalls += 1; throw new Error('Uncertain Mux result'); },
    });
    await assert.rejects(store.service.execute(posterPayload()), /Uncertain Mux/);
    assert.equal(store.video().status, 'ingestion_failed');
    const retry = await store.service.execute(posterPayload());
    assert.equal(retry.status, 'failed');
    assert.equal(muxCalls, 1);
    assert.equal(store.transfers(), 1);
  });

  test('invalid poster origin, identity, type and size never reserve a title or contact Mux', async () => {
    for (const change of [
      { sourceUrl: 'https://evil.example/poster.png' },
      { sourceUrl: 'https://creator.example/api/integrations/protv/promotional/wrong/asset' },
      { mimeType: 'image/svg+xml' }, { bytes: '100' }, { bytes: 0 }, { bytes: 10 * 1024 * 1024 + 1 },
    ]) {
      const payload = posterPayload();
      Object.assign(payload.project.promotional.poster, change);
      const store = movieStore();
      await assert.rejects(store.service.execute(payload));
      assert.equal(store.video(), null);
      assert.equal(store.muxCalls(), 0);
    }
  });

  test('request validation rejects malformed promotional structures but ignores them for other milestones', () => {
    for (const promotional of [[], 3, { credits: [] }, { credits: 'a'.repeat(5001) }, { poster: true }]) {
      const payload = publishingPayload();
      payload.project.approval = { status: 'approved' };
      payload.project.promotional = promotional;
      const request = signedRequest({ project: payload.project });
      assert.throws(() => validateCreatorActionRequest(request.rawBody, request.signature, 'publishing-secret'));
      const licensing = signedRequest({
        action: 'licensing', requestId: `${payload.project.id}:licensing`, project: payload.project,
      });
      assert.doesNotThrow(() => validateCreatorActionRequest(licensing.rawBody, licensing.signature, 'publishing-secret'));
    }
  });

test('Firestore poster retry updates are transactional and reject stale or approved reservations without fallback', async () => {
      const fs = require('node:fs');
      const vm = require('node:vm');
      const filename = require.resolve('../src/firebase');
      let video = {
        approvalStatus: 'draft', status: 'poster_transfer_failed', posterTransferToken: 'first',
      };
      let fail = false;
      const db = {
        collection: () => ({ doc: () => ({}) }),
        runTransaction: async (operation) => {
          if (fail) throw new Error('Synthetic Firestore unavailable.');
          return operation({
            get: async () => ({ data: () => video }),
            update: (reference, updates) => { video = { ...video, ...updates }; },
          });
        },
      };
      const admin = { initializeApp() {}, credential: { cert: () => ({}) }, firestore: () => db, auth: () => ({}) };
      const module = { exports: {} };
      vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, process: { env: { FIREBASE_SERVICE_ACCOUNT_JSON: '{}' } },
        console: { log() {}, warn() {} },
        require: (name) => {
          if (name === 'firebase-admin') return admin;
          if (name === './storage') throw new Error('Unexpected local storage fallback.');
          return require(name.startsWith('.') ? `../src/${name.slice(2)}` : name);
        },
      }, { filename });
      const stale = { ...video };
      const updates = { status: 'poster_transferring', posterTransferToken: 'second' };
      assert.equal(await module.exports.updateCreatorPosterTransfer('movie', stale, updates), true);
      assert.equal(await module.exports.updateCreatorPosterTransfer('movie', stale, updates), false);
      const current = { ...video };
      video.approvalStatus = 'approved';
      assert.equal(await module.exports.updateCreatorPosterTransfer('movie', current, { status: 'initializing' }), false);
      fail = true;
      await assert.rejects(module.exports.updateCreatorPosterTransfer('movie', current, {}), /Firestore unavailable/);
  });
});

function musicVideoPayload(overrides = {}) {
  const base = publishingPayload();
  const id = base.project.id;
  return {
    ...base,
    action: 'music_publishing',
    requestId: `${id}:music_publishing`,
    project: {
      ...base.project,
      title: 'Synthetic Music Video',
      contentType: 'Music Video',
      approval: { status: 'approved' },
      musicRights: { status: 'verified', note: 'Synthetic rights evidence.' },
      metadata: { synopsis: 'A video.', genre: 'Hip-Hop', language: 'English', maturityRating: 'TV-14' },
      promotional: {
        credits: 'Directed by Synthetic',
        poster: { assetId: 'poster-1', mimeType: 'image/png', bytes: 100, sourceUrl: `https://creator.example/api/integrations/protv/promotional/${id}/poster-1` },
      },
      ...overrides,
    },
  };
}

test.describe('Music Video publishing', () => {
  test('rejects a Music Video missing rights, poster, credits, language or maturity', () => {
    const complete = musicVideoPayload();
    const accepted = signedRequest(complete);
    assert.equal(validateCreatorActionRequest(accepted.rawBody, accepted.signature, 'publishing-secret').project.contentType, 'Music Video');
    for (const [change, message] of [
      [{ musicRights: { status: 'incomplete' } }, /rights/i],
      [{ musicRights: undefined }, /rights/i],
      [{ promotional: { credits: 'Credits only' } }, /poster/i],
      [{ promotional: { ...complete.project.promotional, credits: ' ' } }, /credits/i],
      [{ metadata: { synopsis: 'A video.', maturityRating: 'TV-14' } }, /language/i],
      [{ metadata: { synopsis: 'A video.', language: 'English' } }, /maturity/i],
      [{ contract: { status: 'link_issued' } }, /signed/i],
      [{ approval: null }, /approval/i],
      [{ ownership: { status: 'pending' } }, /ownership/i],
    ]) {
      const invalid = signedRequest(musicVideoPayload(change));
      assert.throws(() => validateCreatorActionRequest(invalid.rawBody, invalid.signature, 'publishing-secret'), message);
    }
  });

  test('reserves a MUSIC title and stays out of the public catalog until Mux playback is ready', async () => {
    const { browse, isViewerEligible } = require('../src/catalog/readModel');
    let reserved;
    const updates = [];
    const service = new CreatorPublishingService({
      creatorAgentOrigin: 'https://creator.example',
      dependencies: dependencies({
        createCreatorVideo: async (_id, video) => { reserved = video; return { id: 'creator_music', created: true }; },
        updateVideo: async (id, update) => { updates.push(update); return true; },
        updateCreatorPosterTransfer: async () => true,
        transferPoster: async () => 'https://storage.example/poster.png',
      }),
    });
    const project = musicVideoPayload().project;
    const originalPosterCheck = project.promotional.poster.sourceUrl;
    const secret = 'publishing-secret';
    const expires = String(Date.now() + 60_000);
    const signature = require('crypto').createHmac('sha256', secret).update(`${project.id}:poster-1:poster:${expires}`).digest('hex');
    project.promotional.poster.sourceUrl = `${originalPosterCheck}?expires=${expires}&signature=${signature}`;
    service.publishingSecret = secret;
    const result = await service.execute({ requestId: `${project.id}:music_publishing`, action: 'music_publishing', project });
    assert.equal(result.status, 'processing');
    assert.equal(reserved.contentType, 'MUSIC');
    assert.equal(reserved.musicFormat, 'music_video');
    assert.equal(reserved.category, 'Music');
    assert.deepEqual(reserved.genres, ['Hip-Hop']);
    assert.equal(reserved.credits, 'Directed by Synthetic');
    assert.equal(reserved.language, 'English');
    assert.equal(reserved.maturityRating, 'TV-14');
    assert.match(reserved.rightsVerificationNotes, /music rights/);
    assert.equal(reserved.ctvRights, undefined, 'no app rights without a fully executed PCL2-F grant');
    const grant = { templateCode: 'PCL2-F', territory: 'WORLDWIDE', signed: '2026-12-03', ends: '2028-12-02', reference: '18d809ef-29b3-4862-ad38-52c90125051e' };
    await service.execute({ requestId: `${project.id}:music_publishing`, action: 'music_publishing', project: { ...project, contract: { ...project.contract, connectedTv: grant } } });
    assert.deepEqual(reserved.ctvRights, grant, 'a signed Music Video carries its app rights');
    assert.equal(reserved.approvalStatus, 'draft');
    assert.ok(updates.some((update) => update.status === 'processing' && update.approvalStatus === 'approved'));

    const title = { ...reserved, id: 'creator_music', approvalStatus: 'approved', status: 'processing' };
    assert.equal(isViewerEligible(title), false);
    assert.deepEqual(browse([title], { view: 'music' }), []);
    const ready = { ...title, status: 'ready', muxPlaybackId: 'playback-1' };
    assert.equal(service.publicationResult(ready).status, 'published');
    assert.deepEqual(browse([ready], { view: 'music' }).map(({ id, musicFormat, category }) => [id, musicFormat, category]), [['creator_music', 'music_video', 'Music']]);
    assert.deepEqual(browse([ready], { view: 'movies' }), []);
  });

  test('a Music Video cannot use the movie action and a film cannot use the Music action', () => {
    const asMovie = musicVideoPayload();
    const movie = signedRequest({ ...asMovie, action: 'publishing', requestId: `${asMovie.project.id}:publishing` });
    assert.throws(() => validateCreatorActionRequest(movie.rawBody, movie.signature, 'publishing-secret'), /Music publishing/);
    const film = signedRequest({ ...signedRequest().payload, action: 'music_publishing', requestId: `${asMovie.project.id}:music_publishing` });
    assert.throws(() => validateCreatorActionRequest(film.rawBody, film.signature, 'publishing-secret'), /Music publishing/);
  });

  test('film publishing remains classified as a movie', async () => {
    let reserved;
    const service = new CreatorPublishingService({
      creatorAgentOrigin: 'https://creator.example',
      dependencies: dependencies({ createCreatorVideo: async (_id, video) => { reserved = video; return { id: 'catalog-1', created: true }; } }),
    });
    await service.execute(publishingPayload());
    assert.equal(reserved.contentType, 'MOVIE');
    assert.equal(reserved.category, 'Drama');
    assert.equal(reserved.musicFormat, undefined);
  });
});

function signedViewMetrics(titleIds) {
  const rawBody = JSON.stringify({ requestId: 'view_metrics', timestamp: Date.now(), action: 'view_metrics', titleIds });
  return { rawBody, signature: crypto.createHmac('sha256', 'publishing-secret').update(rawBody).digest('hex') };
}

test('view metrics need a signed request and return only counts for the requested titles', async () => {
  const { rawBody, signature } = signedViewMetrics(['creator_a', 'creator_b']);
  assert.throws(() => validateCreatorActionRequest(rawBody, 'bad', 'publishing-secret'));
  const payload = validateCreatorActionRequest(rawBody, signature, 'publishing-secret');
  const requested = [];
  const service = new CreatorPublishingService({ dependencies: {
    getTitleViewMetrics: async (ids) => { requested.push(...ids); return [{ id: 'creator_a', websiteViews: 3, websitePlayStarts: 5 }]; },
    getAppReportingSince: async () => ({ firetv: '2026-12-22' }),
    getTitleLiveMetrics: async () => ({ creator_a: { plays: 4, watchSeconds: 90 } }),
  } });
  process.env.PLAYBACK_REPORTING_STARTED_AT = '2026-11-02T00:00:00Z';
  assert.deepEqual(await service.execute(payload), { reportingStartedAt: '2026-11-02T00:00:00.000Z', appReportingSince: { firetv: '2026-12-22' }, live: { creator_a: { plays: 4, watchSeconds: 90 } }, titles: [{ id: 'creator_a', websiteViews: 3, websitePlayStarts: 5 }] });
  delete process.env.PLAYBACK_REPORTING_STARTED_AT;
  assert.equal((await service.execute(payload)).reportingStartedAt, null);
  assert.deepEqual([...new Set(requested)], ['creator_a', 'creator_b']);
});

test('view metrics reject malformed or oversized title lists', () => {
  for (const titleIds of ['creator_a', ['../secrets'], Array.from({ length: 501 }, (_, index) => `t${index}`)]) {
    const { rawBody, signature } = signedViewMetrics(titleIds);
    assert.throws(() => validateCreatorActionRequest(rawBody, signature, 'publishing-secret'), /titleIds/);
  }
});
