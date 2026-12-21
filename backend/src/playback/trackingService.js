const crypto = require('crypto');
const { isViewerEligible } = require('../catalog/readModel');

const QUALIFIED_VIEW_SECONDS = 30;
const EVENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
// Each platform keeps its own counters until cross-device deduplication is verified.
const PLATFORM_COUNTERS = {
  web: { views: 'websiteViews', playStarts: 'websitePlayStarts' },
  roku: { views: 'rokuViews', playStarts: 'rokuPlayStarts' },
  android: { views: 'androidViews', playStarts: 'androidPlayStarts' },
  ios: { views: 'iosViews', playStarts: 'iosPlayStarts' },
  firetv: { views: 'firetvViews', playStarts: 'firetvPlayStarts' },
  samsung: { views: 'samsungViews', playStarts: 'samsungPlayStarts' },
  appletv: { views: 'appletvViews', playStarts: 'appletvPlayStarts' },
};
// Watch time is credited from heartbeats of at most this many seconds, never more than real elapsed time.
const HEARTBEAT_MAX_SECONDS = 60;
const EVENT_TYPES = ['play_start', 'qualified_view', 'heartbeat', 'complete'];

// Daily on-demand counters per Eastern date (playbackDailyMetrics/{date}), kept in total and per platform
// (field__platform), so reports can cover any period. Title counters above stay lifetime totals, as before.
function easternDate(epochMs) {
  return require('../linear/time').zonedParts(epochMs).date;
}
function addDaily(daily, platform, field, amount) {
  daily[field] = safeCount(daily[field], field) + amount;
  daily[`${field}__${platform}`] = safeCount(daily[`${field}__${platform}`], field) + amount;
}

class PlaybackInputError extends Error {}
class PlaybackNotEligibleError extends Error {}
class PlaybackRateLimitError extends Error {
  constructor(retryAfter) {
    super('Playback event rate limit exceeded.');
    this.retryAfter = retryAfter;
  }
}

function validUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validatePlaybackEvent(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new PlaybackInputError('A playback event object is required.');
  }
  const allowedKeys = body.eventType === 'qualified_view'
    ? ['videoId', 'sessionId', 'guestId', 'eventType', 'platform', 'playedSeconds']
    : body.eventType === 'heartbeat'
      ? ['videoId', 'sessionId', 'guestId', 'eventType', 'platform', 'seconds']
      : ['videoId', 'sessionId', 'guestId', 'eventType', 'platform'];
  if (Object.keys(body).some((key) => !allowedKeys.includes(key))) {
    throw new PlaybackInputError('The playback event contains unsupported fields.');
  }
  if (typeof body.videoId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(body.videoId)) {
    throw new PlaybackInputError('A valid title ID is required.');
  }
  if (!validUuid(body.sessionId) || !validUuid(body.guestId)) {
    throw new PlaybackInputError('Valid playback session and guest IDs are required.');
  }
  if (body.platform !== undefined && !Object.hasOwn(PLATFORM_COUNTERS, body.platform)) {
    throw new PlaybackInputError('Unsupported playback platform.');
  }
  if (!EVENT_TYPES.includes(body.eventType)) {
    throw new PlaybackInputError('Unsupported playback event type.');
  }
  if (body.eventType === 'qualified_view'
    && body.playedSeconds !== QUALIFIED_VIEW_SECONDS) {
    throw new PlaybackInputError('A qualified-view event must represent the 30-second threshold.');
  }
  if (body.eventType === 'heartbeat'
    && (!Number.isInteger(body.seconds) || body.seconds < 1 || body.seconds > HEARTBEAT_MAX_SECONDS)) {
    throw new PlaybackInputError(`Heartbeats report 1 to ${HEARTBEAT_MAX_SECONDS} watched seconds.`);
  }
  return {
    videoId: body.videoId,
    sessionId: body.sessionId,
    guestId: body.guestId,
    eventType: body.eventType,
    platform: body.platform || 'web',
    ...(body.eventType === 'qualified_view' ? { playedSeconds: body.playedSeconds } : {}),
    ...(body.eventType === 'heartbeat' ? { seconds: body.seconds } : {}),
  };
}

function dateMilliseconds(value) {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value.toDate === 'function') return value.toDate().getTime();
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function safeCount(value, label) {
  if (value === undefined || value === null) return 0;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Stored ${label} count is invalid.`);
  }
  return value;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function ownerAccount(user) {
  const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  return Boolean(ownerEmail && user?.email_verified === true
    && String(user.email || '').trim().toLowerCase() === ownerEmail);
}

class PlaybackTrackingService {
  constructor({
    db,
    secret = process.env.PLAYBACK_TRACKING_SECRET || '',
    now = () => Date.now(),
    ipLimit = 600,
    viewerLimit = 90,
  } = {}) {
    this.db = db;
    this.secret = secret;
    this.now = now;
    this.ipLimit = ipLimit;
    this.viewerLimit = viewerLimit;
  }

  requireConfigured() {
    if (!this.db) throw new Error('Playback tracking requires Firestore.');
    if (typeof this.secret !== 'string' || this.secret.length < 32) {
      throw new Error('Playback tracking requires a 32-character PLAYBACK_TRACKING_SECRET.');
    }
  }

  guestIdentityKey(guestId) {
    return `guest:${this.digest(`guest:${guestId}`)}`;
  }

  identityKeys({ user, guestId }) {
    if (user) {
      if (typeof user.uid !== 'string' || !user.uid) {
        throw new PlaybackInputError('The signed-in viewer identity is invalid.');
      }
      return [`account:${this.digest(`account:${user.uid}`)}`];
    }
    return [this.guestIdentityKey(guestId)];
  }

  digest(value) {
    return crypto.createHmac('sha256', this.secret).update(value).digest('hex');
  }

  async consumeRateLimit(clientAddress, identityKey) {
    const now = this.now();
    const windowStart = Math.floor(now / RATE_WINDOW_MS) * RATE_WINDOW_MS;
    const expiresAt = new Date(now + EVENT_RETENTION_MS);
    const ipHash = this.digest(`address:${clientAddress || 'unknown'}`);
    const viewerHash = this.digest(identityKey);
    const limits = [
      { id: `${ipHash}_${windowStart}`, maximum: this.ipLimit },
      { id: `${viewerHash}_${windowStart}`, maximum: this.viewerLimit },
    ];
    const refs = limits.map(({ id }) => this.db.collection('playbackRateLimits').doc(id));
    await this.db.runTransaction(async (transaction) => {
      const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
      const counts = snapshots.map((snapshot) => snapshot.exists ? safeCount(snapshot.data().count, 'rate limit') : 0);
      const exceeded = counts.findIndex((count, index) => count >= limits[index].maximum);
      if (exceeded !== -1) {
        throw new PlaybackRateLimitError(Math.max(1, Math.ceil((windowStart + RATE_WINDOW_MS - now) / 1000)));
      }
      refs.forEach((ref, index) => transaction.set(ref, {
        count: counts[index] + 1,
        expiresAt,
      }));
    });
  }

  async recordEvent({ event, user = null, clientAddress = '' }) {
    this.requireConfigured();
    const identityKeys = this.identityKeys({ user, guestId: event.guestId });
    await this.consumeRateLimit(clientAddress, identityKeys[identityKeys.length - 1]);

    const videoRef = this.db.collection('videos').doc(event.videoId);
    const sessionRef = this.db.collection('playbackViewSessions').doc(event.sessionId);
    const eventId = sha256(`${event.sessionId}:${event.eventType}`);
    const dailyRef = this.db.collection('playbackDailyMetrics').doc(easternDate(this.now()));
    const dailyViewerRef = this.db.collection('playbackDailyViewers').doc(sha256(`${easternDate(this.now())}:${event.platform}:${identityKeys[0]}`));
    const eventRef = this.db.collection('playbackViewEvents').doc(eventId);
    const metricsRef = this.db.collection('playbackTitleMetrics').doc(event.videoId);
    const counters = PLATFORM_COUNTERS[event.platform];
    const dedupId = (key) => sha256(`${event.platform}:${event.videoId}:${key}`);
    const dedupRefs = identityKeys.map((key) => this.db.collection('playbackViewDedup').doc(dedupId(key)));
    const now = this.now();

    const result = await this.db.runTransaction(async (transaction) => {
      const videoSnapshot = await transaction.get(videoRef);
      const sessionSnapshot = await transaction.get(sessionRef);
      const eventSnapshot = await transaction.get(eventRef);
      const metricsSnapshot = await transaction.get(metricsRef);
      const dailySnapshot = await transaction.get(dailyRef);
      const dailyViewerSnapshot = event.eventType === 'play_start' ? await transaction.get(dailyViewerRef) : null;
      const daily = dailySnapshot.exists ? dailySnapshot.data() : { date: easternDate(now) };
      const dedupSnapshots = event.eventType === 'qualified_view'
        ? await Promise.all(dedupRefs.map((ref) => transaction.get(ref))) : [];
      let parentSnapshot = null;
      let parentRef = null;
      let video = videoSnapshot.exists ? { id: videoSnapshot.id, ...videoSnapshot.data() } : null;
      if (video?.contentType === 'PODCAST_EPISODE'
        && typeof video.podcastShowId === 'string'
        && /^[A-Za-z0-9_-]{1,200}$/.test(video.podcastShowId)) {
        parentRef = this.db.collection('videos').doc(video.podcastShowId);
        parentSnapshot = await transaction.get(parentRef);
        if (parentSnapshot.exists) {
          video = { ...video, podcastShow: { id: parentSnapshot.id, ...parentSnapshot.data() } };
        }
      }
      if (!videoSnapshot.exists || !isViewerEligible(
        video,
        video?.podcastShow ? [video, video.podcastShow] : [video].filter(Boolean),
      ) || video.muxPlaybackId.startsWith('demo-playback')) {
        throw new PlaybackNotEligibleError('Playback tracking is available only for published, playable titles.');
      }

      if (user?.admin === true || ownerAccount(user)) {
        return { excluded: true, recorded: false };
      }

      const expectedKeys = new Set(identityKeys);
      if (event.eventType === 'heartbeat' || event.eventType === 'complete') {
        // Watch time and completion need the session this viewer started; a completion counts once per session.
        if (!sessionSnapshot.exists) throw new PlaybackInputError('A playback start is required first.');
        const current = sessionSnapshot.data();
        const guestKey = this.guestIdentityKey(event.guestId);
        const allowedKeys = user ? new Set([...expectedKeys, guestKey]) : expectedKeys;
        if (current.videoId !== event.videoId || !current.viewerKeys?.some((key) => allowedKeys.has(key))) {
          throw new PlaybackInputError('The playback session does not match this title or viewer.');
        }
        if (event.eventType === 'complete') {
          if (eventSnapshot.exists) return { duplicate: true };
          transaction.create(eventRef, { videoId: event.videoId, eventType: 'complete', sessionId: event.sessionId, expiresAt: new Date(now + EVENT_RETENTION_MS) });
          addDaily(daily, event.platform, 'completes', 1);
          transaction.set(dailyRef, { ...daily, date: easternDate(now) });
          return { recorded: true };
        }
        const elapsed = Math.floor((now - dateMilliseconds(current.lastCreditAt || current.startedAt)) / 1000);
        const credited = Math.max(0, Math.min(event.seconds, HEARTBEAT_MAX_SECONDS, elapsed));
        if (!credited) return { recorded: false, reason: 'too-soon' };
        transaction.set(sessionRef, { lastCreditAt: new Date(now), expiresAt: new Date(now + EVENT_RETENTION_MS) }, { merge: true });
        addDaily(daily, event.platform, 'watchSeconds', credited);
        transaction.set(dailyRef, { ...daily, date: easternDate(now) });
        return { recorded: true, creditedSeconds: credited };
      }
      if (eventSnapshot.exists) {
        const storedEvent = eventSnapshot.data();
        if (storedEvent.videoId !== event.videoId || storedEvent.eventType !== event.eventType) {
          throw new PlaybackInputError('The playback event ID conflicts with an existing event.');
        }
        const qualifiedAfterMs = event.eventType === 'play_start' && sessionSnapshot.exists
          ? Math.max(0, dateMilliseconds(sessionSnapshot.data().startedAt)
            + QUALIFIED_VIEW_SECONDS * 1000 - now)
          : event.eventType === 'play_start' ? QUALIFIED_VIEW_SECONDS * 1000 : undefined;
        return {
          duplicate: true,
          qualified: event.eventType === 'qualified_view' && storedEvent.qualified === true,
          ...(event.eventType === 'play_start' ? { qualifiedAfterMs } : {}),
        };
      }

      if (event.eventType === 'play_start') {
        if (sessionSnapshot.exists) {
          const existing = sessionSnapshot.data();
          if (existing.videoId !== event.videoId
            || !existing.viewerKeys?.some((key) => expectedKeys.has(key))) {
            throw new PlaybackInputError('The playback session does not match this title or viewer.');
          }
          transaction.set(sessionRef, {
            viewerKeys: [...new Set([...existing.viewerKeys, ...identityKeys])],
            expiresAt: new Date(now + EVENT_RETENTION_MS),
          }, { merge: true });
        } else {
          transaction.set(sessionRef, {
            videoId: event.videoId,
            viewerKeys: identityKeys,
            startedAt: new Date(now),
            expiresAt: new Date(now + EVENT_RETENTION_MS),
          });
        }
        transaction.create(eventRef, {
          videoId: event.videoId,
          eventType: event.eventType,
          sessionId: event.sessionId,
          expiresAt: new Date(now + EVENT_RETENTION_MS),
        });
        const metrics = metricsSnapshot.exists ? metricsSnapshot.data() : {};
        transaction.set(metricsRef, {
          [counters.playStarts]: safeCount(metrics[counters.playStarts], 'play-start') + 1,
          updatedAt: new Date(now),
        }, { merge: true });
        addDaily(daily, event.platform, 'playStarts', 1);
        if (!dailyViewerSnapshot?.exists) {
          addDaily(daily, event.platform, 'uniqueViewers', 1);
          transaction.set(dailyViewerRef, { expiresAt: new Date(now + 2 * 24 * 60 * 60 * 1000) });
        }
        transaction.set(dailyRef, { ...daily, date: easternDate(now) });
        const session = sessionSnapshot.exists ? sessionSnapshot.data() : null;
        return {
          recorded: true,
          qualifiedAfterMs: Math.max(0, (session
            ? dateMilliseconds(session.startedAt) : now) + QUALIFIED_VIEW_SECONDS * 1000 - now),
        };
      }

      if (!sessionSnapshot.exists) {
        throw new PlaybackInputError('A playback start is required before a qualified view.');
      }
      const session = sessionSnapshot.data();
      const guestKey = this.guestIdentityKey(event.guestId);
      const transitionKeys = user ? new Set([...expectedKeys, guestKey]) : expectedKeys;
      if (session.videoId !== event.videoId
        || !session.viewerKeys?.some((key) => transitionKeys.has(key))) {
        throw new PlaybackInputError('The playback session does not match this title or viewer.');
      }
      if (now - dateMilliseconds(session.startedAt) < QUALIFIED_VIEW_SECONDS * 1000) {
        throw new PlaybackInputError('A qualified view requires at least 30 seconds after playback starts.');
      }

      const dedupKeys = user && session.viewerKeys.includes(guestKey)
        ? [...new Set([...identityKeys, guestKey])]
        : identityKeys;
      const effectiveDedupRefs = dedupKeys.map((key) => this.db.collection('playbackViewDedup').doc(dedupId(key)));
      const effectiveDedupSnapshots = dedupKeys.length === dedupRefs.length
        ? dedupSnapshots
        : await Promise.all(effectiveDedupRefs.map((ref) => transaction.get(ref)));
      const activeDedup = effectiveDedupSnapshots.find((snapshot) =>
        snapshot.exists && dateMilliseconds(snapshot.data().expiresAt) > now);
      const dedupExpiresAt = activeDedup
        ? activeDedup.data().expiresAt
        : new Date(now + 24 * 60 * 60 * 1000);
      effectiveDedupRefs.forEach((ref, index) => {
        const snapshot = effectiveDedupSnapshots[index];
        if (!snapshot.exists || dateMilliseconds(snapshot.data().expiresAt) <= now) {
          transaction.set(ref, {
            qualifiedAt: activeDedup ? activeDedup.data().qualifiedAt : new Date(now),
            expiresAt: dedupExpiresAt,
          });
        }
      });
      transaction.set(sessionRef, {
        viewerKeys: [...new Set([...session.viewerKeys, ...identityKeys])],
        expiresAt: new Date(now + EVENT_RETENTION_MS),
      }, { merge: true });
      transaction.create(eventRef, {
        videoId: event.videoId,
        eventType: event.eventType,
        sessionId: event.sessionId,
        qualified: !activeDedup,
        expiresAt: new Date(now + EVENT_RETENTION_MS),
      });
      const qualified = !activeDedup;
      if (qualified) {
        const metrics = metricsSnapshot.exists ? metricsSnapshot.data() : {};
        transaction.set(metricsRef, {
          [counters.views]: safeCount(metrics[counters.views], 'view') + 1,
          updatedAt: new Date(now),
        }, { merge: true });
        addDaily(daily, event.platform, 'qualifiedViews', 1);
        transaction.set(dailyRef, { ...daily, date: easternDate(now) });
      }
      return {
        recorded: true,
        qualified,
        duplicateView: Boolean(activeDedup),
      };
    });
    if (event.eventType === 'play_start' && Number.isFinite(result.qualifiedAfterMs)) {
      return {
        ...result,
        qualifiedAfterMs: Math.max(0, result.qualifiedAfterMs - Math.max(0, this.now() - now)),
      };
    }
    return result;
  }
}

module.exports = {
  EVENT_RETENTION_MS,
  HEARTBEAT_MAX_SECONDS,
  PLATFORM_COUNTERS,
  PlaybackInputError,
  PlaybackNotEligibleError,
  PlaybackRateLimitError,
  PlaybackTrackingService,
  QUALIFIED_VIEW_SECONDS,
  validatePlaybackEvent,
};
