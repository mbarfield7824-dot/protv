const express = require('express');
const cors = require('cors');
const path = require('path');

const authRoutes = require('./routes/auth');
const videoRoutes = require('./routes/videos');
const userRoutes = require('./routes/users');
const { createAccountDeletionRequestRouter } = require('./routes/accountDeletionRequests');
const { createAccountDeletionAdminRouter } = require('./routes/accountDeletionAdmin');
const { createAdminBotRouter } = require('./adminBot/router');
const { createDistributorIngestionRouter } = require('./distributorIngestion/router');
const { createAdminAssistantRouter } = require('./admin/router');
const { createAdsRouter } = require('./ads/router');
const { createCatalogRouter } = require('./catalog/router');
const { createAdminPodcastRouter } = require('./catalog/adminPodcastRouter');
const { createLiveRouter } = require('./live/router');
const { createAdminLiveRouter } = require('./live/adminRouter');
const { createLinearRouters } = require('./linear/router');
const { createReportRouters } = require('./reports/router');
const { createCreatorPosterRouter, createCreatorPosterStorageCheckRouter, posterNotFound } = require('./integrations/creatorPosterStore');
const { createTitlePosterRouter } = require('./integrations/titlePosterUpload');
const { createTitleTrailerRouter } = require('./integrations/titleTrailerRouter');
const { createPlaybackRouter } = require('./playback/router');
const { createShortLinkRouters } = require('./shortLinks/router');
const { createSocialArtworkRouter } = require('./catalog/socialArtwork');
const { createAdminPromotionRouter } = require('./catalog/comingSoonPromotions');
const { defaultSlugRegistry, publicPathsFor } = require('./catalog/slugs');
const { getApprovedVideos } = require('./firebase');

const app = express();
const apiPrefix = process.env.VERCEL ? '/api' : '';

app.use(cors());
// Apple apps refuse catalog, My List and progress responses unless the server says it applied their rights policy
// (the catalog is filtered by catalog/ctvPolicy.js; My List and progress hold only IDs the app resolves against it).
app.use((req, res, next) => {
  const platform = String(req.get('X-PROtv-Platform') || '').trim().toLowerCase();
  if ((platform === 'ios' || platform === 'appletv')
    && /^\/(api\/)?(v1\/catalog|users\/me\/(favorites|progress))(\/|$|\?)/.test(req.originalUrl)) {
    res.set('X-PROtv-Platform-Policy', `${platform}-rights-v1`);
  }
  next();
});
const reportRouters = createReportRouters();
app.use(`${apiPrefix}/reports`, reportRouters.publicRouter);
app.use(`${apiPrefix}/admin/reports`, reportRouters.adminRouter);
// Marketing Studio image uploads (base64, at most 3 MB of image) need a larger body than the default 100 KB.
app.use(`${apiPrefix}/admin/marketing/images`, express.json({ limit: '4.5mb' }));
app.use(express.json({
  verify: (request, response, buffer) => {
    request.rawBody = Buffer.from(buffer);
  },
}));
app.use(`${apiPrefix}/posters`, createCreatorPosterRouter());
app.use(`${apiPrefix}/admin/creator-posters`, createCreatorPosterStorageCheckRouter());
app.use(`${apiPrefix}/admin/title-posters`, createTitlePosterRouter());
app.use(`${apiPrefix}/admin/title-trailers`, createTitleTrailerRouter());
app.use(
  `${apiPrefix}/posters`,
  express.static(path.resolve(process.env.PD_POSTER_DIRECTORY || path.join(__dirname, '../.data/posters')), {
    fallthrough: false,
    maxAge: '7d',
  })
);

app.get(`${apiPrefix}/health`, (req, res) => {
  res.json({ status: 'Backend is running!' });
});

app.use(`${apiPrefix}/auth`, authRoutes);
app.use(`${apiPrefix}/videos`, videoRoutes);
app.use(`${apiPrefix}/mux`, (req, res, next) => {
  if (req.method === 'POST' && req.path === '/webhook') return videoRoutes(req, res, next);
  return next();
});
app.use(`${apiPrefix}/v1/catalog`, createCatalogRouter());
// Website Coming Soon promotions (Administrators only). Records carry their readable addresses for card links.
app.use(`${apiPrefix}/admin/coming-soon-promotions`, createAdminPromotionRouter({
  loadRecords: async () => {
    const videos = await getApprovedVideos();
    return (await publicPathsFor(videos, defaultSlugRegistry())).decorate(videos);
  },
}));
app.use(`${apiPrefix}/social`, createSocialArtworkRouter());
app.use(`${apiPrefix}/admin/podcasts`, createAdminPodcastRouter());
const shortLinks = createShortLinkRouters();
app.use(`${apiPrefix}/short-links`, shortLinks.publicRouter);
app.use(`${apiPrefix}/admin/short-links`, shortLinks.adminRouter);
app.use(`${apiPrefix}/v1/live`, createLiveRouter());
app.use(`${apiPrefix}/admin/live`, createAdminLiveRouter());
const linearChannel = createLinearRouters();
app.use(`${apiPrefix}/v1/linear`, linearChannel.publicRouter);
app.use(`${apiPrefix}/admin/linear`, linearChannel.adminRouter);
app.get(`${apiPrefix}/cron/linear-continue`, linearChannel.cronHandler);
// Executive Analytics (Administrators) and its daily aggregate snapshot.
const { createExecutiveRouters } = require('./executive/router');
const executive = createExecutiveRouters();
app.use(`${apiPrefix}/admin/executive`, executive.adminRouter);
app.get(`${apiPrefix}/cron/executive-snapshot`, executive.cronHandler);
app.get(`${apiPrefix}/cron/search-console`, executive.searchConsoleCronHandler);
// PROtv Marketing Studio (Administrators), anonymous campaign measurement, platform OAuth returns, and the publishing
// dispatcher (called by the portal render worker every few minutes, signed with the shared publishing secret).
const { createMarketingRouters } = require('./marketing/router');
const marketing = createMarketingRouters();
app.use(`${apiPrefix}/admin/marketing`, marketing.adminRouter);
app.use(`${apiPrefix}/marketing`, marketing.publicRouter);
app.get(`${apiPrefix}/integrations/marketing/dispatch`, marketing.dispatchHandler);
// PROtv Social Studio (studio PC) fetches approved Facebook/Instagram posts and reports results (signed).
app.use(`${apiPrefix}/integrations/pss`, marketing.pssRouter);
// Mounted before the users router so the existing favorites/progress routes are untouched.
app.use(`${apiPrefix}/users/me/deletion-request`, createAccountDeletionRequestRouter());
app.use(`${apiPrefix}/users`, userRoutes);
app.use(`${apiPrefix}/admin/account-deletion-requests`, createAccountDeletionAdminRouter());
app.use(`${apiPrefix}/playback`, createPlaybackRouter());
app.use(`${apiPrefix}/admin-bot`, createAdminBotRouter());
app.use(`${apiPrefix}/distributor-ingestion`, createDistributorIngestionRouter());
app.use(`${apiPrefix}/admin-assistant`, createAdminAssistantRouter());
app.use(`${apiPrefix}/ads`, createAdsRouter());

// Client errors raised by middleware (missing static files, oversized or
// malformed bodies) keep their 4xx status; everything else stays a generic 500.
app.use((err, req, res, next) => {
  const status = Number(err.status || err.statusCode);
  if (status === 404 && req.path.startsWith(`${apiPrefix}/posters/`)) return posterNotFound(res);
  if (status >= 400 && status < 500) {
    const messages = { 404: 'Not found.', 413: 'Request body is too large.' };
    return res.status(status).json({ error: messages[status] || 'Invalid request.' });
  }
  console.error(err.stack);
  return res.status(500).json({ error: 'Something went wrong!' });
});

module.exports = app;
