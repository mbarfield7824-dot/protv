const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeGrant, rightsEntryFor } = require('../src/catalog/creatorRightsGrant');
const { evaluate } = require('../src/catalog/ctvPolicy');
const { firetvEligible } = require('../src/catalog/platformEligibility');
const { footageClearance } = require('../src/marketing/rights');

const GRANT = { templateCode: 'PCL2-F', territory: 'WORLDWIDE', signed: '2026-12-03', ends: '2028-12-02', reference: '18d809ef-29b3-4862-ad38-52c90125051e' };
const film = (extra = {}) => ({
  id: 'creator_00000000-0000-4000-8000-000000000001', creatorProjectId: '00000000-0000-4000-8000-000000000001', createdBy: 'creator-agent',
  contentType: 'MOVIE', title: 'New Film', status: 'ready', approvalStatus: 'approved', muxPlaybackId: 'pb', duration: 3600, ctvRights: GRANT, ...extra,
});
const at = new Date('2026-12-10T12:00:00Z');

test('a fully executed PCL2-F film reaches Fire TV, Samsung and Apple with no registry edit', () => {
  for (const platform of ['firetv', 'samsung', 'ios', 'appletv', 'roku']) {
    const decision = evaluate(film(), platform, { now: at, territory: 'US' });
    assert.equal(decision.eligible, true, `${platform}: ${decision.deny.join(',')}`);
  }
  assert.equal(firetvEligible(film(), at, 'US'), true);
});

test('the automatic grant clears its own footage for PROtv marketing', () => {
  const clearance = footageClearance(film(), { now: at });
  assert.equal(clearance.allowed, true, clearance.deny.join(','));
  assert.equal(clearance.scope, 'title-and-protv');
});

test('outside its term, under a hold, or without a valid grant, the film stays off the apps', () => {
  assert.ok(evaluate(film(), 'samsung', { now: new Date('2026-12-02T12:00:00Z') }).deny.includes('before-term'));
  assert.ok(evaluate(film(), 'samsung', { now: new Date('2028-12-03T12:00:00Z') }).deny.includes('term-expired'));
  assert.ok(evaluate(film({ samsungHold: true }), 'samsung', { now: at }).deny.includes('samsung-hold'));
  assert.ok(evaluate(film({ ctvRights: { ...GRANT, territory: 'US' } }), 'samsung', { now: at }).deny.includes('no-rights-record'));
  assert.ok(evaluate(film({ ctvRights: { ...GRANT, templateCode: 'STD6040' } }), 'samsung', { now: at }).deny.includes('no-rights-record'));
  assert.ok(evaluate(film({ createdBy: 'admin' }), 'samsung', { now: at }).deny.includes('no-rights-record'));
  assert.ok(evaluate(film({ contentType: 'EPISODE' }), 'samsung', { now: at }).deny.includes('no-rights-record'));
  assert.equal(firetvEligible(film({ ctvRights: undefined }), at, 'US'), false);
});

test('the hand-kept registry always takes precedence, and malformed grants are refused', () => {
  const registry = { [film().id]: { kind: 'agreement', territory: 'US', signed: '2026-01-01' } };
  assert.equal(rightsEntryFor(film(), registry).territory, 'US');
  assert.equal(rightsEntryFor(film(), {}).source, 'creator-portal');
  assert.equal(sanitizeGrant({ ...GRANT, ends: '2026-01-01' }), null);
  assert.equal(sanitizeGrant({ ...GRANT, signed: 'yesterday' }), null);
  assert.equal(sanitizeGrant({ ...GRANT, reference: '' }), null);
  assert.equal(sanitizeGrant(null), null);
  assert.deepEqual(sanitizeGrant({ ...GRANT, extra: 'x' }), GRANT);
});
