export const ADMIN_GROUPS = [
  { title: 'Overview', items: [
    { mode: 'overview', label: 'Overview', description: 'Your PROtv administration workspace.' },
    { mode: 'executive-analytics', label: 'Executive Analytics', description: 'Audience, viewing, platforms, content, commercial delivery and revenue, with advertiser reports and proof of play.' },
  ] },
  { title: 'Content', items: [
    { mode: 'file', label: 'Upload Content', modes: ['file', 'url', 'add-content'], description: 'Upload a file, ingest a direct URL, or prepare content with rights.' },
    { mode: 'review-content', label: 'Review Content', description: 'Inspect rights evidence and review catalog approvals.' },
    { mode: 'edit-catalog', label: 'Catalog & Metadata', description: 'Edit existing titles, artwork, formats and episode metadata.' },
    { mode: 'bulk', label: 'Series & Seasons', description: 'Upload a season with per-episode titles and numbering.' },
    { mode: 'coming-soon', label: 'Coming Soon Promotions', description: 'Promote upcoming films, episodes and shows on the homepage with artwork and a premiere date or TBD.' },
  ] },
  { title: 'Podcasts', items: [
    { mode: 'mmwf', label: 'Me and My White Friend', description: 'Upload Reggie Reg and Marv episodes or attach an existing upload to the featured Podcast.' },
    { mode: 'podcasts', label: 'Shows & Episodes', description: 'Manage Podcast Shows, Episode drafts and publishing.' },
  ] },
  { title: 'Marketing', items: [
    { mode: 'marketing-studio', label: 'Marketing Studio', description: 'AI commercials, campaigns, social calendar, paid media, creator promotion and LIVE spots.' },
  ] },
  { title: 'Programming', items: [
    { mode: 'linear-channel', label: 'PROtv LIVE', description: 'Schedule the linear channel, confirm linear rights, draft primetime and review channel viewing.' },
  ] },
  { title: 'Discovery', items: [
    { mode: 'admin-bot', label: 'Public Domain Discovery', description: 'Review source evidence, discover candidates and manage ingestion.' },
    { mode: 'distributor-ingestion', label: 'Distributor Feed', description: 'Process the configured licensed distributor feed.' },
  ] },
  { title: 'Safety', items: [
    { mode: 'safety-reports', label: 'Safety Reports', description: 'Review private reports and record review notes.' },
  ] },
  { title: 'Account Privacy', items: [
    { mode: 'account-deletion-requests', label: 'Account Deletion Requests', description: 'Track deletion requests and verify the manual deletion runbook.' },
  ] },
  { title: 'Monetization', items: [
  ] },
  { title: 'Tools', items: [
    { mode: 'short-links', label: 'Short Links', description: 'Manage memorable creator and content links, activation and sharing.' },
    { mode: 'assistant', label: 'Administrator Assistant', description: 'Ask operational questions and confirm proposed catalog changes.' },
  ] },
];

export function adminDestination(mode) {
  return ADMIN_GROUPS.flatMap((group) => group.items)
    .find((item) => item.mode === mode || item.modes?.includes(mode));
}
