// Executive Analytics: staff, administrator and test-traffic identification.
//
// Two places need it:
// - Mux Data views carry the page address the player ran on. Development hosts, Mux's own preview pages, Admin pages
//   and preview/test links are not audience. Players also tag internal sessions with custom_4 = "internal".
// - Firebase accounts: staff are the PROtv domain, the owner's own addresses (including +aliases), accounts with the
//   admin claim, and any address or UID on the Administrator-maintained staff list.
// Only counts leave this module; no email address is ever returned or stored.

const PRODUCTION_HOST = /(^|\.)watchprotv\.com$/i;
const STAFF_DOMAINS = ['watchprotv.com'];
const INTERNAL_TAG = 'internal';

function classifyPageUrl(value) {
  if (!value) return 'unknown';
  let url;
  try { url = new URL(value); } catch { return 'unknown'; }
  if (!PRODUCTION_HOST.test(url.hostname)) return 'non-production';
  if (url.pathname.startsWith('/admin') || url.searchParams.get('preview') === '1' || url.searchParams.has('test')) return 'internal';
  return 'production';
}

function isLivePage(value) {
  try { return new URL(value).pathname.startsWith('/live'); } catch { return false; }
}

const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

function emailBase(email) {
  const [local, domain] = normalizeEmail(email).split('@');
  if (!domain) return '';
  return `${local.split('+')[0]}@${domain}`;
}

// staff: { emails: string[], uids: string[] } maintained by Administrators; ownerEmail from the environment.
function classifyAccount(user, { ownerEmail = '', staff = {} } = {}) {
  const email = normalizeEmail(user.email);
  const domain = email.split('@')[1] || '';
  const owner = emailBase(ownerEmail);
  if (owner && emailBase(email) === owner) return 'owner';
  if (user.customClaims?.admin === true) return 'staff';
  if (STAFF_DOMAINS.includes(domain)) return 'staff';
  const staffEmails = new Set((staff.emails || []).map(emailBase));
  if (email && staffEmails.has(emailBase(email))) return 'staff';
  if ((staff.uids || []).includes(user.uid)) return 'staff';
  return 'viewer';
}

module.exports = { classifyPageUrl, classifyAccount, isLivePage, emailBase, INTERNAL_TAG, STAFF_DOMAINS };
