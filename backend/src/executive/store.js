// Executive Analytics storage (Firestore, server-only). Adds new collections; never edits existing analytics data.
//   executiveDaily/{YYYY-MM-DD}        one aggregate snapshot per Eastern day (counts only)
//   executiveExternalMetrics/{id}      figures read from store dashboards (Roku, Google Play, Apple, Amazon, Samsung)
//   executiveSponsorshipRevenue/{id}   direct-sold sponsorship bookings and their revenue
//   executiveSettings/staff            Administrator-maintained staff list (emails and UIDs) for exclusion
const crypto = require('crypto');

class ExecutiveStore {
  constructor(db) { this.db = db; }
  requireDb() { if (!this.db) throw new Error('Executive Analytics requires Firestore.'); }

  async getDaily(from, to) {
    this.requireDb();
    const snapshot = await this.db.collection('executiveDaily').where('date', '>=', from).where('date', '<=', to).get();
    return snapshot.docs.map((doc) => doc.data()).sort((a, b) => a.date.localeCompare(b.date));
  }
  async getDay(date) {
    this.requireDb();
    const doc = await this.db.collection('executiveDaily').doc(date).get();
    return doc.exists ? doc.data() : null;
  }
  // Each section is merged on its own, so a later run can fill a section an earlier run could not reach, and a
  // section that was measured is never replaced by an unavailable one.
  async saveDay(date, sections) {
    this.requireDb();
    const ref = this.db.collection('executiveDaily').doc(date);
    return this.db.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() || { date };
      const next = { ...current, date, updatedAt: new Date().toISOString() };
      for (const [key, value] of Object.entries(sections)) {
        if (!value) continue;
        if (value.status === 'unavailable' && current[key]?.status === 'measured') continue;
        next[key] = value;
      }
      transaction.set(ref, next);
      return next;
    });
  }

  async listExternal() {
    this.requireDb();
    const snapshot = await this.db.collection('executiveExternalMetrics').get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort((a, b) => (b.periodEnd || '').localeCompare(a.periodEnd || ''));
  }
  async addExternal(record, actorId) {
    this.requireDb();
    const id = `ext_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const value = { ...record, enteredBy: actorId, enteredAt: new Date().toISOString() };
    await this.db.collection('executiveExternalMetrics').doc(id).set(value);
    return { id, ...value };
  }
  async removeExternal(id) { this.requireDb(); await this.db.collection('executiveExternalMetrics').doc(id).delete(); }

  async listSponsorships() {
    this.requireDb();
    const snapshot = await this.db.collection('executiveSponsorshipRevenue').get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort((a, b) => (b.bookedOn || '').localeCompare(a.bookedOn || ''));
  }
  async saveSponsorship(id, record, actorId) {
    this.requireDb();
    const key = id || `spn_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const value = { ...record, updatedBy: actorId, updatedAt: new Date().toISOString() };
    await this.db.collection('executiveSponsorshipRevenue').doc(key).set(value, { merge: true });
    return { id: key, ...value };
  }

  async getStaff() {
    this.requireDb();
    const doc = await this.db.collection('executiveSettings').doc('staff').get();
    const data = doc.exists ? doc.data() : {};
    return { emails: Array.isArray(data.emails) ? data.emails : [], uids: Array.isArray(data.uids) ? data.uids : [] };
  }
  async saveStaff({ emails, uids }, actorId) {
    this.requireDb();
    const value = { emails, uids, updatedBy: actorId, updatedAt: new Date().toISOString() };
    await this.db.collection('executiveSettings').doc('staff').set(value);
    return { emails, uids };
  }
}

module.exports = { ExecutiveStore };
