// Executive Analytics API (Administrators only) and the daily snapshot cron.
const express = require('express');
const { createExecutiveService, summaryCsv, dailyCsv, proofCsv } = require('./service');
const { PERIODS, addDays, today } = require('./periods');

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PLATFORMS = ['roku', 'google-play', 'apple', 'amazon-fire-tv', 'samsung', 'website', 'other'];
const text = (value, max) => String(value ?? '').trim().slice(0, max);

function fail(res, error, what) {
  const status = error.status && error.status < 500 ? error.status : 500;
  if (status === 500) console.error(`[executive] ${what} failed`, error);
  return res.status(status).json({ error: status === 500 ? `Executive Analytics could not load ${what}.` : error.message });
}

function sendCsv(res, name, body) {
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${name}"`);
  return res.send(`﻿${body}`);
}

function createExecutiveRouter({ service, store, verifyAdmin, audit = async () => {} }) {
  const router = express.Router();
  router.use(verifyAdmin);
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/summary', async (req, res) => {
    const period = PERIODS.includes(req.query.period) ? req.query.period : '30d';
    try {
      const summary = await service.summary(period);
      if (req.query.format === 'csv') return sendCsv(res, `protv-executive-${period}-${summary.range.to}.csv`, summaryCsv(summary));
      if (req.query.format === 'daily-csv') return sendCsv(res, `protv-executive-daily-${period}-${summary.range.to}.csv`, dailyCsv(summary));
      return res.json(summary);
    } catch (error) { return fail(res, error, 'the summary'); }
  });

  router.post('/snapshots', async (req, res) => {
    const days = Math.min(95, Math.max(1, Number(req.body?.days) || 7));
    try {
      const result = await service.runSnapshots({ days, force: req.body?.force === true });
      await audit({ type: 'executive.snapshots', actorId: req.user.uid, message: `Ran Executive Analytics snapshots for ${days} day(s).`, details: { end: result.end, days } }).catch(() => {});
      return res.json(result);
    } catch (error) { return fail(res, error, 'snapshots'); }
  });

  router.get('/proof-of-play', async (req, res) => {
    const { from, to } = req.query;
    if (!DATE.test(String(from || '')) || !DATE.test(String(to || '')) || from > to) return res.status(400).json({ error: 'Choose a date range (YYYY-MM-DD).' });
    if (Date.parse(to) - Date.parse(from) > 366 * 86_400_000) return res.status(400).json({ error: 'Choose a range of up to one year.' });
    try {
      const proof = await service.proofOfPlay({ advertiser: text(req.query.advertiser, 120), creativeId: text(req.query.creativeId, 200), from, to });
      if (req.query.format === 'csv') return sendCsv(res, `protv-proof-of-play-${from}-${to}.csv`, proofCsv(proof));
      return res.json(proof);
    } catch (error) { return fail(res, error, 'proof of play'); }
  });

  router.get('/external', async (req, res) => {
    try { return res.json({ items: await store.listExternal() }); } catch (error) { return fail(res, error, 'platform figures'); }
  });
  router.post('/external', async (req, res) => {
    const body = req.body || {};
    const value = Number(body.value);
    const record = {
      platform: text(body.platform, 40), metric: text(body.metric, 80), value, unit: text(body.unit, 40),
      periodStart: text(body.periodStart, 10), periodEnd: text(body.periodEnd, 10), source: text(body.source, 200), note: text(body.note, 500),
    };
    if (!PLATFORMS.includes(record.platform)) return res.status(400).json({ error: `Platform must be one of: ${PLATFORMS.join(', ')}.` });
    if (!record.metric || !Number.isFinite(value) || value < 0) return res.status(400).json({ error: 'Enter the metric name and a non-negative number.' });
    if (!DATE.test(record.periodStart) || !DATE.test(record.periodEnd) || record.periodStart > record.periodEnd) return res.status(400).json({ error: 'Enter the reporting period (YYYY-MM-DD).' });
    if (record.source.length < 3) return res.status(400).json({ error: 'Name the dashboard the figure was read from.' });
    try {
      const saved = await store.addExternal(record, req.user.uid);
      await audit({ type: 'executive.external_added', actorId: req.user.uid, message: `Recorded ${record.platform} ${record.metric} = ${value}.`, details: { id: saved.id } }).catch(() => {});
      return res.status(201).json(saved);
    } catch (error) { return fail(res, error, 'the platform figure'); }
  });
  router.delete('/external/:id', async (req, res) => {
    try {
      await store.removeExternal(text(req.params.id, 60));
      await audit({ type: 'executive.external_removed', actorId: req.user.uid, message: `Removed platform figure ${req.params.id}.` }).catch(() => {});
      return res.json({ removed: true });
    } catch (error) { return fail(res, error, 'the platform figure'); }
  });

  router.get('/sponsorships', async (req, res) => {
    try { return res.json({ items: await store.listSponsorships() }); } catch (error) { return fail(res, error, 'sponsorships'); }
  });
  router.post('/sponsorships', async (req, res) => {
    const body = req.body || {};
    const record = {
      advertiser: text(body.advertiser, 120), description: text(body.description, 500),
      amountCents: Math.round(Number(body.amountCents)), currency: 'USD',
      bookedOn: text(body.bookedOn, 10), flightStart: text(body.flightStart, 10), flightEnd: text(body.flightEnd, 10),
      status: ['booked', 'invoiced', 'paid', 'cancelled'].includes(body.status) ? body.status : 'booked',
      creativeIds: Array.isArray(body.creativeIds) ? body.creativeIds.map((id) => text(id, 200)).filter(Boolean).slice(0, 20) : [],
    };
    if (record.advertiser.length < 2) return res.status(400).json({ error: 'Name the advertiser.' });
    if (!Number.isSafeInteger(record.amountCents) || record.amountCents < 0) return res.status(400).json({ error: 'Enter the amount in cents.' });
    if (![record.bookedOn, record.flightStart, record.flightEnd].every((d) => DATE.test(d)) || record.flightStart > record.flightEnd) return res.status(400).json({ error: 'Enter the booking date and flight dates (YYYY-MM-DD).' });
    try {
      const saved = await store.saveSponsorship(text(body.id, 60) || null, record, req.user.uid);
      await audit({ type: 'executive.sponsorship_saved', actorId: req.user.uid, message: `Saved sponsorship ${saved.id} for ${record.advertiser}.`, details: { id: saved.id, status: record.status } }).catch(() => {});
      return res.status(201).json(saved);
    } catch (error) { return fail(res, error, 'the sponsorship'); }
  });

  router.get('/staff', async (req, res) => {
    try { return res.json(await store.getStaff()); } catch (error) { return fail(res, error, 'the staff list'); }
  });
  router.put('/staff', async (req, res) => {
    const list = (value, max) => (Array.isArray(value) ? value : []).map((v) => text(v, max).toLowerCase()).filter(Boolean).slice(0, 200);
    const emails = list(req.body?.emails, 200).filter((e) => /^[^@\s]+@[^@\s]+$/.test(e));
    const uids = (Array.isArray(req.body?.uids) ? req.body.uids : []).map((v) => text(v, 128)).filter(Boolean).slice(0, 200);
    try {
      const saved = await store.saveStaff({ emails, uids }, req.user.uid);
      await audit({ type: 'executive.staff_saved', actorId: req.user.uid, message: `Updated the analytics staff list (${emails.length} addresses, ${uids.length} UIDs).` }).catch(() => {});
      return res.json(saved);
    } catch (error) { return fail(res, error, 'the staff list'); }
  });

  return router;
}

// Vercel cron (UTC) runs at 10:00 and 11:00 UTC; only the run that falls at 6 AM Eastern takes the snapshot, so it
// is 6 AM Eastern all year (10:00 UTC in daylight time, 11:00 UTC in standard time). Vercel sends
// "Authorization: Bearer $CRON_SECRET".
const SNAPSHOT_HOUR_EASTERN = '06';
function createExecutiveCronHandler({ service, secret = () => process.env.CRON_SECRET, now = () => Date.now() }) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const expected = secret();
    if (!expected) return res.status(503).json({ error: 'Snapshots are not configured.' });
    if (req.get('Authorization') !== `Bearer ${expected}`) return res.status(401).json({ error: 'Not authorized.' });
    const easternHour = require('../linear/time').zonedParts(now()).time.slice(0, 2);
    if (easternHour !== SNAPSHOT_HOUR_EASTERN) return res.json({ skipped: true, reason: `Snapshots run at 6 AM Eastern; it is ${easternHour}:00 Eastern.` });
    try { return res.json(await service.runSnapshots({ days: 7 })); } catch (error) {
      console.error('[executive] snapshot cron failed', error);
      return res.status(500).json({ error: 'Snapshot failed.' });
    }
  };
}

// The read-only Mux Data token from the environment. Values pasted into a dashboard often carry spaces or line breaks,
// and the two are easy to swap; Mux token IDs are UUIDs, so a swap is recognisable. Values are never logged.
const MUX_TOKEN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function muxDataCredentials(env) {
  const clean = (value) => String(value || '').replace(/\s+/g, '').replace(/^['"]|['"]$/g, '');
  let tokenId = clean(env.MUX_DATA_TOKEN_ID);
  let tokenSecret = clean(env.MUX_DATA_TOKEN_SECRET);
  if (!tokenId || !tokenSecret) return null;
  if (!MUX_TOKEN_ID.test(tokenId) && MUX_TOKEN_ID.test(tokenSecret)) {
    [tokenId, tokenSecret] = [tokenSecret, tokenId];
    console.warn('[executive] MUX_DATA_TOKEN_ID and MUX_DATA_TOKEN_SECRET appear to be swapped; using them the other way round.');
  }
  return { tokenId, tokenSecret };
}

// Production wiring: reuses the existing Mux client, Firebase Admin, PROtv LIVE analytics and store, ad measurement.
function createExecutiveRouters() {
  const { db, auth, getCatalogViewMetrics } = require('../firebase');
  // Mux Data needs an access token with Mux Data (read) permission. A separate read-only token can be supplied as
  // MUX_DATA_TOKEN_ID / MUX_DATA_TOKEN_SECRET; otherwise the existing video token is used.
  const credentials = muxDataCredentials(process.env);
  const mux = credentials
    ? new (require('@mux/mux-node'))({ tokenId: credentials.tokenId, tokenSecret: credentials.tokenSecret })
    : require('../mux').mux;
  const { ExecutiveStore } = require('./store');
  const { createMuxSource } = require('./sources');
  const { LinearAnalytics } = require('../linear/analytics');
  const { FirestoreLinearStore } = require('../linear/store');
  const { AdMeasurementService } = require('../ads/adMeasurement');
  const store = new ExecutiveStore(db);
  const service = createExecutiveService({
    store,
    mux: createMuxSource(mux),
    listUsers: async () => {
      const users = [];
      let pageToken;
      do {
        const page = await auth.listUsers(1000, pageToken);
        users.push(...page.users);
        pageToken = page.pageToken;
      } while (pageToken);
      return users;
    },
    linearAnalytics: new LinearAnalytics({ db }),
    adMeasurement: new AdMeasurementService({ db }),
    linearStore: new FirestoreLinearStore(db),
    getCatalogViewMetrics,
    getPlaybackDaily: async (from, to) => {
      const snapshot = await db.collection('playbackDailyMetrics').where('date', '>=', from).where('date', '<=', to).get();
      return snapshot.docs.map((doc) => doc.data());
    },
    adRevenueTotals: async () => {
      const snapshot = await db.collection('adTitleMetrics').get();
      let grossRevenueCents = 0; let providerImpressions = 0;
      for (const doc of snapshot.docs) {
        const row = doc.data();
        if (Number.isSafeInteger(row.grossRevenueCents) && row.grossRevenueCents > 0) grossRevenueCents += row.grossRevenueCents;
        if (Number.isSafeInteger(row.providerImpressions) && row.providerImpressions > 0) providerImpressions += row.providerImpressions;
      }
      return { grossRevenueCents, providerImpressions };
    },
    ownerEmail: process.env.OWNER_EMAIL || '',
  });
  const audit = (event) => require('../adminBot/adminAudit').logAdminEvent(event);
  return {
    adminRouter: createExecutiveRouter({ service, store, verifyAdmin: require('../middleware/auth').verifyAdmin, audit }),
    cronHandler: createExecutiveCronHandler({ service }),
  };
}

module.exports = { muxDataCredentials, createExecutiveRouter, createExecutiveCronHandler, createExecutiveRouters, PLATFORMS, addDays, today };
