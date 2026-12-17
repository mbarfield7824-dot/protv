// Real PROtv publication and modification dates for search engines (sitemap <lastmod>, VideoObject uploadDate).
// Only timestamps the platform itself recorded are used; a film's own release year is never treated as the
// PROtv publication date, and nothing is estimated. A record with no usable timestamp simply has no date.

function toMs(value) {
  if (value === null || value === undefined || value === '') return null;
  let ms = null;
  if (typeof value.toDate === 'function') ms = value.toDate().getTime();
  else if (value instanceof Date) ms = value.getTime();
  else if (typeof value === 'object' && Number.isFinite(value._seconds)) ms = value._seconds * 1000;
  else if (typeof value === 'object' && Number.isFinite(value.seconds)) ms = value.seconds * 1000;
  else if (typeof value === 'string') ms = Date.parse(value);
  else if (typeof value === 'number') ms = value;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

// When the title became public on PROtv: its first release, a scheduled release that has passed, its approval,
// or (for older records without those) when it was added.
function publishedMs(record, now = Date.now()) {
  if (!record) return null;
  for (const field of ['firstReleasedAt', 'releasedAt', 'releaseAt', 'approvedAt', 'createdAt', 'submittedAt']) {
    const ms = toMs(record[field]);
    if (ms && ms <= now) return ms;
  }
  return null;
}

// The latest change a visitor could see: publication, a replaced master, or an edit recorded on the title.
function modifiedMs(record, now = Date.now()) {
  const values = [publishedMs(record, now),
    ...['updatedAt', 'creatorMasterReplacedAt', 'protvOriginalUpdatedAt', 'ratingUpdatedAt'].map((field) => toMs(record?.[field]))]
    .filter((ms) => ms && ms <= now);
  return values.length ? Math.max(...values) : null;
}

const isoDate = (ms) => (ms ? new Date(ms).toISOString() : null);
const latest = (values) => {
  const list = values.filter(Boolean);
  return list.length ? Math.max(...list) : null;
};

module.exports = { toMs, publishedMs, modifiedMs, isoDate, latest };
