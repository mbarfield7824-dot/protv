// Marks staff, administrator, preview and development playback as internal in Mux Data (custom_4 = "internal"), so
// Executive Analytics can leave it out of audience figures. Nothing about the viewer is sent: only the tag.
let internalViewer = false;

export function setInternalViewer(value) { internalViewer = Boolean(value); }

export function isInternalSession(location = typeof window !== 'undefined' ? window.location : null) {
  if (internalViewer) return true;
  if (!location) return false;
  const host = String(location.hostname || '');
  if (!/(^|\.)watchprotv\.com$/i.test(host)) return true; // localhost, preview deployments, other hosts
  const params = new URLSearchParams(location.search || '');
  return params.get('preview') === '1' || params.has('test') || String(location.pathname || '').startsWith('/admin');
}

export function muxInternalMetadata() {
  return isInternalSession() ? { custom_4: 'internal' } : {};
}
