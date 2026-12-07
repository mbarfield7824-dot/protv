import { firebaseAuth } from './firebase';
import { musicCatalogItems, musicCatalogUrl } from './data/musicCatalog';
import { podcastCatalogItems, podcastCatalogUrl, podcastSearchEpisodes, podcastShowDetail } from './data/podcastCatalog';
import { fetchSearchVideos } from './data/searchCatalog';
import { fetchPlayerTitle } from './data/playerCatalog';
import { submitSafetyReport } from './data/safetyReports';
import { adminReportRequest } from './admin/safetyReports';
import { preparePosterUpload, uploadTitlePoster } from './admin/posterUpload';

// API client for PROtv backend
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

async function podcastRequest(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${API_URL}/admin/podcasts/${path}`, {
    method,
    headers: await authenticatedHeaders(),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const response = await res.json();
  if (!res.ok) {
    const error = new Error(response.error || 'Podcast operation failed.');
    error.status = res.status;
    throw error;
  }
  return response;
}

async function authenticatedHeaders() {
  const user = firebaseAuth?.currentUser;
  return {
    'Content-Type': 'application/json',
    ...(user ? { Authorization: `Bearer ${await user.getIdToken()}` } : {}),
  };
}

export const api = {
  async getAdminSafetyReports(options = {}) {
    return adminReportRequest(API_URL, authenticatedHeaders, options);
  },

  async getAdminSafetyReport(id, options = {}) {
    return adminReportRequest(API_URL, authenticatedHeaders, { ...options, id });
  },

  async reviewAdminSafetyReport(id, body, options = {}) {
    return adminReportRequest(API_URL, authenticatedHeaders, { ...options, id, body });
  },

  async approveDeviceSession(code) {
    const res = await fetch(`${API_URL}/auth/device-sessions/approve`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
      body: JSON.stringify({ code }),
    });
    if (!res.ok) {
      const error = new Error('Unable to activate TV.');
      error.status = res.status;
      throw error;
    }
    if (res.status !== 200 || (await res.json())?.status !== 'approved') {
      throw new Error('Unexpected activation response.');
    }
    return { status: 'approved' };
  },

  async createCreatorSso() {
    const res = await fetch(`${API_URL}/auth/creator-sso`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to open the Creator Portal.');
    return response;
  },

  async createOwnerCreatorSso() {
    const res = await fetch(`${API_URL}/auth/owner-creator-sso`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to open the owner Creator Portal.');
    return response;
  },

  // Videos
  async getVideos() {
    try {
      const res = await fetch(`${API_URL}/videos`, { cache: 'no-store' });
      if (!res.ok) return [];
      return res.json();
    } catch {
      return [];
    }
  },

  async getSearchVideos({ signal } = {}) {
    return fetchSearchVideos(API_URL, fetch, { signal });
  },

  async getMusicCatalog() {
    const res = await fetch(musicCatalogUrl(API_URL), { cache: 'no-store' });
    const payload = await res.json();
    if (!res.ok) {
      throw new Error(payload.error || 'The Music catalog is temporarily unavailable.');
    }
    return musicCatalogItems(payload);
  },

  async getPodcastShows({ signal } = {}) {
    const res = await fetch(podcastCatalogUrl(API_URL), { cache: 'no-store', ...(signal ? { signal } : {}) });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || 'The Podcast catalog is temporarily unavailable.');
    return podcastCatalogItems(payload);
  },

  async getPodcastShow(id, { signal } = {}) {
    const res = await fetch(podcastCatalogUrl(API_URL, id), { cache: 'no-store', ...(signal ? { signal } : {}) });
    if (res.status === 404) return null;
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || 'The Podcast Show is temporarily unavailable.');
    return podcastShowDetail(payload);
  },

  async getPodcastEpisodes({ signal } = {}) {
    const res = await fetch(`${API_URL.replace(/\/+$/, '')}/v1/catalog`, { cache: 'no-store', ...(signal ? { signal } : {}) });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || 'The Podcast catalog is temporarily unavailable.');
    return podcastSearchEpisodes(payload);
  },

  async getVideo(id) {
    const res = await fetch(`${API_URL}/v1/catalog/titles/${encodeURIComponent(id)}/details`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('Title details are temporarily unavailable.');
    const title = await res.json();
    // id may be the title's internal ID or its readable address.
    if (title?.id !== id && title?.slug !== id) throw new Error('The title response does not match the requested title.');
    return title;
  },

  async getMovieDetails() {
    const res = await fetch(`${API_URL}/v1/catalog/details`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Movie details are temporarily unavailable.');
    return (await res.json()).items;
  },

  async getSeriesDetails() {
    const res = await fetch(`${API_URL}/v1/catalog/series-details`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Series details are temporarily unavailable.');
    return (await res.json()).items;
  },

  async getComingSoon() {
    const res = await fetch(`${API_URL}/v1/catalog/coming-soon`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Coming Soon titles are temporarily unavailable.');
    return (await res.json()).items;
  },

  async getOriginals() {
    const res = await fetch(`${API_URL}/v1/catalog/originals`, { cache: 'no-store' });
    if (!res.ok) throw new Error('PROtv Originals are temporarily unavailable.');
    return (await res.json()).items;
  },

  async getAdPlacements() {
    const res = await fetch(`${API_URL}/ads/placements`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Advertising settings are temporarily unavailable.');
    return res.json();
  },

  async getAdminAdPlacements() {
    const res = await fetch(`${API_URL}/ads/admin/placements`, { headers: await authenticatedHeaders(), cache: 'no-store' });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Advertising settings are temporarily unavailable.');
    return response;
  },

  async setNativeBannerEnabled(nativeBannerEnabled) {
    const res = await fetch(`${API_URL}/ads/admin/placements`, {
      method: 'PUT', headers: await authenticatedHeaders(), body: JSON.stringify({ nativeBannerEnabled }),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Advertising settings could not be saved.');
    return response;
  },

  async createSeriesTrailerRecord(body) {
    const res = await fetch(`${API_URL}/admin/title-trailers/series-record`, {
      method: 'POST', headers: await authenticatedHeaders(), body: JSON.stringify(body),
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Unable to create show trailer record.');
    return result;
  },

  async getPlayerTitle(id, options) {
    return fetchPlayerTitle(API_URL, id, options);
  },

  async getTitleTrailerPlayback(id) {
    const res = await fetch(`${API_URL}/v1/catalog/titles/${encodeURIComponent(id)}/trailer/playback`, { cache: 'no-store' });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Trailer is temporarily unavailable.');
    return response;
  },

  async submitSafetyReport(payload) {
    return submitSafetyReport(API_URL, payload);
  },

  // Signed-in Administrators send their sign-in only so their own activity is kept out of advertising totals.
  async getAdSession(videoId) {
    const res = await fetch(`${API_URL}/ads/session/${encodeURIComponent(videoId)}`, { headers: await authenticatedHeaders(), cache: 'no-store' });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to prepare advertising.');
    return response;
  },

  async startAdMeasurement(request) {
    const res = await fetch(`${API_URL}/ads/measurement/session`, {
      method: 'POST', headers: await authenticatedHeaders(), body: JSON.stringify(request), cache: 'no-store',
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(response.error || 'Ad measurement is unavailable.'), { status: res.status });
    return response;
  },

  // keepalive lets the final events of an ad still arrive when the viewer navigates away or closes the page.
  async recordAdMeasurement(event) {
    const res = await fetch(`${API_URL}/ads/measurement/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event), keepalive: true,
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(response.error || 'The ad event was not recorded.'), { status: res.status });
    return response;
  },

  // Executive Analytics (Administrators). `path` is relative to /admin/executive.
  async executiveRequest(path, { method = 'GET', body } = {}) {
    const res = await fetch(`${API_URL}/admin/executive/${path}`, {
      method, headers: await authenticatedHeaders(), cache: 'no-store', ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(response.error || 'Executive Analytics is unavailable.');
    return response;
  },

  async downloadExecutiveCsv(path, filename) {
    const res = await fetch(`${API_URL}/admin/executive/${path}`, { headers: await authenticatedHeaders(), cache: 'no-store' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The report could not be downloaded.');
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  async getAdMeasurementReport({ from, to }) {
    const query = new URLSearchParams({ from, to });
    const res = await fetch(`${API_URL}/ads/admin/measurement?${query}`, { headers: await authenticatedHeaders(), cache: 'no-store' });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(response.error || 'Ad measurement reporting is unavailable.');
    return response;
  },

  // PROtv LIVE. Signed-in Administrators send their sign-in so they can preview before launch and are kept out of channel analytics.
  async getLinearChannelStatus() {
    const res = await fetch(`${API_URL}/v1/linear/status`, { cache: 'no-store' });
    if (!res.ok) return { public: false };
    return res.json();
  },

  async getLinearChannel({ preview = false, signal } = {}) {
    const res = await fetch(`${API_URL}/v1/linear/channel${preview ? '?preview=1' : ''}`, {
      headers: await authenticatedHeaders(), cache: 'no-store', signal,
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(response.error || 'PROtv LIVE is temporarily unavailable.'), { status: res.status });
    return response;
  },

  // Administrator test mode: the channel as it would be at a simulated moment, for this signed-in Administrator only.
  async getLinearTestChannel({ at, signal } = {}) {
    const res = await fetch(`${API_URL}/admin/linear/test/channel?at=${encodeURIComponent(String(Math.round(at)))}`, {
      headers: await authenticatedHeaders(), cache: 'no-store', signal,
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(response.error || 'PROtv LIVE test mode is unavailable.'), { status: res.status });
    return response;
  },

  async recordLinearEvent(event) {
    const res = await fetch(`${API_URL}/v1/linear/events`, {
      method: 'POST', headers: await authenticatedHeaders(), body: JSON.stringify(event), keepalive: true,
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(response.error || 'The channel event was not recorded.'), { status: res.status });
    return response;
  },

  async adminLinear(path, { method = 'GET', body } = {}) {
    const res = await fetch(`${API_URL}/admin/linear/${path}`, {
      method, headers: await authenticatedHeaders(), cache: 'no-store',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 204) return null;
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(response.error || 'PROtv LIVE administration failed.'), { status: res.status });
    return response;
  },

  async adminMarketing(path, { method = 'GET', body } = {}) {
    const res = await fetch(`${API_URL}/admin/marketing/${path}`, {
      method, headers: await authenticatedHeaders(), cache: 'no-store',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 204) return null;
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(response.error || 'Marketing Studio request failed.'), { status: res.status });
    return response;
  },

  async recordPlaybackEvent(event, { token, signal } = {}) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const res = await fetch(`${API_URL}/playback/events`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(event),
        signal: controller.signal,
      });
      const response = await res.json();
      if (!res.ok) {
        const error = new Error(response.error || 'Unable to record the playback event.');
        error.status = res.status;
        throw error;
      }
      return response;
    } finally {
      window.clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
  },

  async getCategories() {
    try {
      const res = await fetch(`${API_URL}/videos/categories/list`, { cache: 'no-store' });
      if (!res.ok) return [];
      return res.json();
    } catch {
      return [];
    }
  },

  async addVideo(videoData) {
    const res = await fetch(`${API_URL}/videos`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
      body: JSON.stringify(videoData),
    });
    return res.json();
  },

  // Step 1 of the file-upload flow: get a Mux direct-upload URL + placeholder video doc
  async getUploadUrl(metadata) {
    const res = await fetch(`${API_URL}/videos/upload-url`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
      body: JSON.stringify(metadata),
    });
    return res.json();
  },

  // Step 2 of the file-upload flow: PUT the raw file bytes straight to Mux
  async uploadFileToMux(uploadUrl, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl);
      xhr.upload.onprogress = (e) => {
        if (onProgress && e.lengthComputable) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(new Error(`Upload failed: ${xhr.status}`));
      xhr.onerror = () => reject(new Error('Upload failed'));
      xhr.send(file);
    });
  },

  // "Paste a URL" flow: ingest an already-hosted video file directly, no upload needed
  async addVideoFromUrl(metadata) {
    const res = await fetch(`${API_URL}/videos/from-url`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
      body: JSON.stringify(metadata),
    });
    return res.json();
  },

  // Poll a video's processing status until Mux finishes transcoding
  async getVideoStatus(id) {
    const res = await fetch(`${API_URL}/videos/${id}/status`, {
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) {
      const error = new Error(response.error || 'Unable to check video status.');
      error.status = res.status;
      throw error;
    }
    return response;
  },

  createPodcastShow: (data) => podcastRequest('shows', { method: 'POST', body: data }),
  async getAdminShortLinks(cursor) {
    const response = await fetch(`${API_URL}/admin/short-links${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { headers: await authenticatedHeaders() });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Unable to load short links.');
    return result;
  },
  async saveAdminShortLink(id, data) {
    const response = await fetch(`${API_URL}/admin/short-links${id ? `/${encodeURIComponent(id)}` : ''}`, {
      method: id ? 'PATCH' : 'POST', headers: await authenticatedHeaders(), body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Unable to save short link.');
    return result;
  },
  // Coming Soon promotions (Administrators only). Promotions change homepage cards, never the promoted title.
  async getComingSoonPromotions() {
    const response = await fetch(`${API_URL}/admin/coming-soon-promotions`, { headers: await authenticatedHeaders() });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Unable to load Coming Soon promotions.');
    return result;
  },
  async saveComingSoonPromotion(id, data) {
    const response = await fetch(`${API_URL}/admin/coming-soon-promotions${id ? `/${encodeURIComponent(id)}` : ''}`, {
      method: id ? 'PATCH' : 'POST', headers: await authenticatedHeaders(), body: JSON.stringify(data),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Unable to save the promotion.');
    return result;
  },
  async removeComingSoonPromotion(id, version) {
    const response = await fetch(`${API_URL}/admin/coming-soon-promotions/${encodeURIComponent(id)}`, {
      method: 'DELETE', headers: await authenticatedHeaders(), body: JSON.stringify({ version }),
    });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Unable to remove the promotion.');
  },
  async createComingSoonTrailerUpload(id) {
    const response = await fetch(`${API_URL}/admin/coming-soon-promotions/${encodeURIComponent(id)}/trailer/upload-url`, {
      method: 'POST', headers: await authenticatedHeaders(),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Unable to start the trailer upload.');
    return result;
  },
  async getComingSoonTrailerStatus(id) {
    const response = await fetch(`${API_URL}/admin/coming-soon-promotions/${encodeURIComponent(id)}/trailer/status`, {
      headers: await authenticatedHeaders(), cache: 'no-store',
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Unable to check the trailer.');
    return result;
  },
  async selectComingSoonTrailer(id, titleId) {
    const response = await fetch(`${API_URL}/admin/coming-soon-promotions/${encodeURIComponent(id)}/trailer/select`, {
      method: 'POST', headers: await authenticatedHeaders(), body: JSON.stringify({ titleId }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Unable to use that trailer.');
    return result;
  },
  async removeComingSoonTrailer(id) {
    const response = await fetch(`${API_URL}/admin/coming-soon-promotions/${encodeURIComponent(id)}/trailer`, {
      method: 'DELETE', headers: await authenticatedHeaders(),
    });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Unable to remove the trailer.');
  },
  async getAdminComingSoonTrailerPreview(id) {
    const response = await fetch(`${API_URL}/admin/coming-soon-promotions/${encodeURIComponent(id)}/trailer/preview`, {
      headers: await authenticatedHeaders(), cache: 'no-store',
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Unable to preview the trailer.');
    return result;
  },
  // Public: the trailer on a live promotional Coming Soon card.
  async getComingSoonPromotionTrailer(promotionId) {
    const response = await fetch(`${API_URL}/v1/catalog/coming-soon/promotions/${encodeURIComponent(promotionId)}/trailer`, { cache: 'no-store' });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'The trailer is unavailable.');
    return result;
  },
  async uploadComingSoonArtwork(file) {
    const body = await preparePosterUpload(file);
    const { Authorization } = await authenticatedHeaders();
    const response = await fetch(`${API_URL}/admin/coming-soon-promotions/artwork`, {
      method: 'PUT', headers: { 'Content-Type': body.type, ...(Authorization ? { Authorization } : {}) }, body,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Unable to upload the artwork.');
    return result.artworkUrl;
  },
  async resolveShortLink(slug) {
    const response = await fetch(`${API_URL}/short-links/resolve/${encodeURIComponent(slug)}?format=json`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Short link not found.');
    return result;
  },
  editPodcastShow: (id, data) => podcastRequest(`shows/${encodeURIComponent(id)}`, { method: 'PATCH', body: data }),
  approvePodcastShow: (id) => podcastRequest(`shows/${encodeURIComponent(id)}/approve`, { method: 'POST', body: {} }),
  unpublishPodcastShow: (id) => podcastRequest(`shows/${encodeURIComponent(id)}/unpublish`, { method: 'POST', body: {} }),
  createPodcastEpisode: (data) => podcastRequest('episodes', { method: 'POST', body: data }),
  attachPodcastUpload: (id, data) => podcastRequest(`episodes/${encodeURIComponent(id)}/attach-upload`, { method: 'POST', body: data }),
  editPodcastEpisode: (id, data) => podcastRequest(`episodes/${encodeURIComponent(id)}`, { method: 'PATCH', body: data }),
  approvePodcastEpisode: (id) => podcastRequest(`episodes/${encodeURIComponent(id)}/approve`, { method: 'POST', body: {} }),
  unpublishPodcastEpisode: (id) => podcastRequest(`episodes/${encodeURIComponent(id)}/unpublish`, { method: 'POST', body: {} }),
  podcastUploadUrl: (id) => podcastRequest(`episodes/${encodeURIComponent(id)}/upload-url`, { method: 'POST', body: {} }),
  podcastFromUrl: (id, sourceUrl) => podcastRequest(`episodes/${encodeURIComponent(id)}/from-url`, { method: 'POST', body: { sourceUrl } }),

  uploadTitlePoster: (videoId, file) => uploadTitlePoster(API_URL, authenticatedHeaders, videoId, file),

  async createTitleTrailerUpload(videoId) {
    const res = await fetch(`${API_URL}/admin/title-trailers/${encodeURIComponent(videoId)}/upload-url`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to start the trailer upload.');
    return response;
  },

  async getTitleTrailerStatus(videoId) {
    const res = await fetch(`${API_URL}/admin/title-trailers/${encodeURIComponent(videoId)}/status`, {
      headers: await authenticatedHeaders(),
      cache: 'no-store',
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to check trailer status.');
    return response;
  },

  async getAdminTitleTrailerPreview(videoId) {
    const res = await fetch(`${API_URL}/admin/title-trailers/${encodeURIComponent(videoId)}/preview`, {
      headers: await authenticatedHeaders(),
      cache: 'no-store',
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to preview the trailer.');
    return response;
  },

  async deleteTitleTrailer(videoId) {
    const res = await fetch(`${API_URL}/admin/title-trailers/${encodeURIComponent(videoId)}`, {
      method: 'DELETE',
      headers: await authenticatedHeaders(),
    });
    if (!res.ok) {
      const response = await res.json();
      throw new Error(response.error || 'Unable to remove the trailer.');
    }
  },

  async updateVideoMetadata(videoId, metadata) {
    const res = await fetch(`${API_URL}/videos/${encodeURIComponent(videoId)}`, {
      method: 'PATCH',
      headers: await authenticatedHeaders(),
      body: JSON.stringify(metadata),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to update the video.');
    return response;
  },

  async refreshImdbRating(videoId) {
    const res = await fetch(`${API_URL}/videos/admin/${encodeURIComponent(videoId)}/imdb-rating`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to refresh the IMDb rating.');
    return response;
  },

  async deleteUnpublishedVideo(videoId) {
    const res = await fetch(`${API_URL}/videos/${encodeURIComponent(videoId)}`, {
      method: 'DELETE',
      headers: await authenticatedHeaders(),
    });
    if (!res.ok) {
      const response = await res.json();
      throw new Error(response.error || 'Unable to remove the video.');
    }
  },

  async claimOwnerAdmin() {
    const res = await fetch(`${API_URL}/videos/admin/claim-owner`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to activate owner access.');
    return response;
  },

  // ADMIN: Get all videos (including draft, pending, rejected) for review dashboard
  async getAdminAllVideos() {
    const res = await fetch(`${API_URL}/videos/admin/all`, {
      method: 'GET',
      headers: await authenticatedHeaders(),
    });
    return res.json();
  },

  // ADMIN: Approve a video
  async approveVideo(videoId, approvalNotes) {
    const res = await fetch(`${API_URL}/videos/admin/${videoId}/approve`, {
      method: 'PATCH',
      headers: await authenticatedHeaders(),
      body: JSON.stringify({ approvalNotes }),
    });
    return res.json();
  },

  // ADMIN: Reject a video
  async rejectVideo(videoId, approvalNotes) {
    const res = await fetch(`${API_URL}/videos/admin/${videoId}/reject`, {
      method: 'PATCH',
      headers: await authenticatedHeaders(),
      body: JSON.stringify({ approvalNotes }),
    });
    return res.json();
  },

  // ADMIN: Request rights verification for a video
  async requestVerification(videoId, approvalNotes) {
    const res = await fetch(`${API_URL}/videos/admin/${videoId}/verify`, {
      method: 'PATCH',
      headers: await authenticatedHeaders(),
      body: JSON.stringify({ approvalNotes }),
    });
    return res.json();
  },

  async startAdminBot(dryRun = true) {
    const res = await fetch(`${API_URL}/admin-bot/run`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
      body: JSON.stringify({ dryRun }),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to start the Admin Bot.');
    return response;
  },

  async getAdminBotStatus() {
    const res = await fetch(`${API_URL}/admin-bot/status`, {
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to load the Admin Bot status.');
    return response;
  },

  async getAdminBotAudit() {
    const res = await fetch(`${API_URL}/admin-bot/audit`, {
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to load Admin Bot activity.');
    return response;
  },

  async sendAdminAssistantMessage(message, contextCatalogId = null, history = []) {
    const res = await fetch(`${API_URL}/admin-assistant/query`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
      body: JSON.stringify({ message, contextCatalogId, history }),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to contact the Administrator Assistant.');
    return response;
  },

  async confirmAdminAssistantAction(endpoint, confirmationId, catalogId) {
    const allowedEndpoints = new Set([
      'update-poster',
      'update-metadata',
      'regenerate-poster',
      'regenerate-metadata',
    ]);
    if (!allowedEndpoints.has(endpoint)) throw new Error('Unsupported Administrator Assistant action.');
    const res = await fetch(`${API_URL}/admin-assistant/${endpoint}`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
      body: JSON.stringify({ confirmationId, catalogId, confirmed: true }),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || response.message || 'The catalog change failed.');
    return response;
  },

  async searchPublicDomainWeb(query, contentKind, page = 1) {
    const params = new URLSearchParams({ q: query, contentKind, page: String(page) });
    const res = await fetch(`${API_URL}/admin-bot/web-search?${params}`, {
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to search Internet Archive.');
    return response;
  },

  async startPublicDomainDiscovery() {
    const res = await fetch(`${API_URL}/admin-bot/discovery/run`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to start content discovery.');
    return response;
  },

  async getPublicDomainDiscoveryStatus() {
    const res = await fetch(`${API_URL}/admin-bot/discovery/status`, {
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to load discovery status.');
    return response;
  },

  async getPublicDomainCandidates(decision = 'review') {
    const params = new URLSearchParams({ decision });
    const res = await fetch(`${API_URL}/admin-bot/discovery/candidates?${params}`, {
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to load the review queue.');
    return response;
  },

  async rejectPublicDomainCandidate(candidateId) {
    const res = await fetch(
      `${API_URL}/admin-bot/discovery/candidates/${encodeURIComponent(candidateId)}/reject`,
      { method: 'POST', headers: await authenticatedHeaders() }
    );
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to reject the candidate.');
    return response;
  },

  async ingestPublicDomainWebItem(candidateId) {
    const res = await fetch(`${API_URL}/admin-bot/web-ingest`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
      body: JSON.stringify({ candidateId, confirmation: true }),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to ingest the selected title.');
    return response;
  },

  async getPublicDomainWebStatus() {
    const res = await fetch(`${API_URL}/admin-bot/web-status`, {
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to load web ingestion status.');
    return response;
  },

  async startDistributorIngestion() {
    const res = await fetch(`${API_URL}/distributor-ingestion/run`, {
      method: 'POST',
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to start distributor ingestion.');
    return response;
  },

  async getDistributorIngestionStatus() {
    const res = await fetch(`${API_URL}/distributor-ingestion/status`, {
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to load distributor ingestion status.');
    return response;
  },

  async getDistributorIngestionAudit() {
    const res = await fetch(`${API_URL}/distributor-ingestion/audit`, {
      headers: await authenticatedHeaders(),
    });
    const response = await res.json();
    if (!res.ok) throw new Error(response.error || 'Unable to load distributor activity.');
    return response;
  },

  // Auth
  async signup(email, password, displayName) {
    const res = await fetch(`${API_URL}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, displayName }),
    });
    return res.json();
  },

  async getFavorites(token) {
    const res = await fetch(`${API_URL}/users/me/favorites`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('Unable to load favorites.');
    return res.json();
  },

  async setFavorite(videoId, favorite, token) {
    const res = await fetch(`${API_URL}/users/me/favorites/${encodeURIComponent(videoId)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ favorite }),
    });
    if (!res.ok) throw new Error('Unable to update favorites.');
    return res.json();
  },

  async getProgress(token) {
    const res = await fetch(`${API_URL}/users/me/progress`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('Unable to load watch progress.');
    return res.json();
  },

  async setProgress(videoId, { positionSeconds, durationSeconds }, token) {
    const res = await fetch(`${API_URL}/users/me/progress/${encodeURIComponent(videoId)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ positionSeconds, durationSeconds }),
    });
    if (!res.ok) throw new Error('Unable to save watch progress.');
    return res.json();
  },

  async clearProgress(videoId, token) {
    const res = await fetch(`${API_URL}/users/me/progress/${encodeURIComponent(videoId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('Unable to remove watch progress.');
    return res.json();
  },

  async getAccountDeletionRequest(token) {
    return accountDeletionRequest(token, 'GET', 'Unable to load your deletion request.');
  },

  async requestAccountDeletion(token) {
    return accountDeletionRequest(token, 'POST', 'Unable to submit your deletion request.');
  },

  async getAccountDeletionRequests() {
    return adminAccountDeletionRequest('', { fallback: 'Unable to load account deletion requests.' });
  },

  async recordEmailAccountDeletionRequest(body) {
    const response = await adminAccountDeletionRequest('', {
      method: 'POST', body, fallback: 'Unable to record the email request.',
    });
    return response.request;
  },

  async reviewAccountDeletionRequest(id, body) {
    const response = await adminAccountDeletionRequest(`/${encodeURIComponent(id)}`, {
      method: 'PATCH', body, fallback: 'Unable to save the account deletion review.',
    });
    return response.request;
  },
};

async function accountDeletionRequest(token, method, fallback) {
  const res = await fetch(`${API_URL}/users/me/deletion-request`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const response = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(response.error || fallback);
    error.status = res.status;
    error.code = response.code;
    throw error;
  }
  return response.request;
}

async function adminAccountDeletionRequest(path, { method = 'GET', body, fallback }) {
  const res = await fetch(`${API_URL}/admin/account-deletion-requests${path}`, {
    method,
    headers: await authenticatedHeaders(),
    cache: 'no-store',
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const response = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(response.error || fallback);
    error.status = res.status;
    throw error;
  }
  return response;
}
