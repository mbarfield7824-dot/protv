// Advertiser-ready PDF reports for Executive Analytics. Only measured figures are printed as numbers; anything a
// source could not measure is printed as "Not available". Internal-only figures (unique-browser upper bounds,
// excluded traffic) are left out of advertiser reports.

const PAGE = { width: 612, height: 792, margin: 54 };
const BRAND = { r: 0.10, g: 0.32, b: 0.85 };

// Standard PDF fonts cover Windows-1252 only; titles with other characters are transliterated.
export function pdfText(value) {
  return String(value ?? '')
    .normalize('NFKD').replace(new RegExp('[\u0300-\u036f]', 'g'), '')
    .replace(new RegExp('\u00A0', 'g'), ' ').replace(new RegExp('[^\x20-\x7E\xA1-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]', 'g'), '');
}

export const fmt = (value, digits = 0) => (typeof value === 'number' && Number.isFinite(value)
  ? value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 }) : 'Not available');
export const usd = (cents) => (typeof cents === 'number' ? `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'Not available');

async function createWriter(title, subtitle) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(pdfText(title));
  doc.setProducer('PROtv Executive Analytics');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page;
  let y;
  const ink = rgb(0.1, 0.1, 0.1);
  const muted = rgb(0.4, 0.4, 0.4);
  const brand = rgb(BRAND.r, BRAND.g, BRAND.b);
  const width = PAGE.width - PAGE.margin * 2;

  function newPage() {
    page = doc.addPage([PAGE.width, PAGE.height]);
    y = PAGE.height - PAGE.margin;
    page.drawText('PROtv', { x: PAGE.margin, y, size: 20, font: bold, color: brand });
    page.drawText(pdfText(title), { x: PAGE.margin + 74, y: y + 3, size: 13, font: bold, color: ink });
    y -= 18;
    page.drawText(pdfText(subtitle), { x: PAGE.margin, y, size: 9, font, color: muted });
    y -= 10;
    page.drawLine({ start: { x: PAGE.margin, y }, end: { x: PAGE.width - PAGE.margin, y }, thickness: 1, color: brand });
    y -= 18;
  }
  function ensure(space) { if (y - space < PAGE.margin + 20) newPage(); }
  function wrap(text, size, f = font, max = width) {
    const words = pdfText(text).split(/\s+/);
    const lines = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (f.widthOfTextAtSize(next, size) > max && line) { lines.push(line); line = word; } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  }
  const api = {
    heading(text) { ensure(40); y -= 6; page.drawText(pdfText(text), { x: PAGE.margin, y, size: 12, font: bold, color: brand }); y -= 16; },
    paragraph(text, size = 9, color = muted) {
      for (const line of wrap(text, size)) { ensure(14); page.drawText(line, { x: PAGE.margin, y, size, font, color }); y -= size + 3; }
      y -= 4;
    },
    // rows: [label, value, source]
    table(rows, widths = [0.42, 0.22, 0.36]) {
      const cols = widths.map((w) => w * width);
      for (const [index, row] of rows.entries()) {
        const cells = row.map((cell, i) => wrap(cell, 9, index === 0 ? bold : font, cols[i] - 6));
        const height = Math.max(...cells.map((c) => c.length)) * 12 + 4;
        ensure(height + 2);
        if (index === 0) page.drawRectangle({ x: PAGE.margin, y: y - height + 10, width, height, color: rgb(0.93, 0.95, 1) });
        let x = PAGE.margin;
        cells.forEach((lines, i) => {
          lines.forEach((line, j) => page.drawText(line, { x: x + 3, y: y - j * 12, size: 9, font: index === 0 || i === 1 ? bold : font, color: index === 0 ? brand : ink }));
          x += cols[i];
        });
        y -= height;
        page.drawLine({ start: { x: PAGE.margin, y: y + 8 }, end: { x: PAGE.margin + width, y: y + 8 }, thickness: 0.4, color: rgb(0.85, 0.85, 0.85) });
      }
      y -= 8;
    },
    async save() {
      const pages = doc.getPages();
      pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}  |  Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by PROtv Executive Analytics`, { x: PAGE.margin, y: PAGE.margin - 20, size: 7, font, color: muted }));
      return doc.save();
    },
  };
  newPage();
  return api;
}

export function downloadPdf(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const valueOf = (section, field, digits = 0) => (section?.status === 'measured' ? fmt(section[field], digits) : 'Not available');
const sourceOf = (section) => (section?.status === 'measured' ? [section.source, section.coverage].filter(Boolean).join(' - ') : (section?.reason || 'Not measured'));

export async function audienceReportPdf(summary) {
  const { range, period } = summary;
  const w = await createWriter('Audience & Advertising Report', `Reporting period ${range.from} to ${range.to} (${period}). All figures verified from source systems; audiences from different platforms are not combined.`);
  const { website, live, accounts } = summary.audience;
  w.heading('Audience');
  w.table([
    ['Measure', 'Value', 'Source'],
    ['Website video views (public pages, staff and tests excluded)', valueOf(website, 'productionViews'), sourceOf(website)],
    ['Website viewing hours', valueOf(website, 'productionHours', 1), sourceOf(website)],
    ['  of which PROtv LIVE (views / hours)', website?.status === 'measured' ? `${fmt(website.liveViews)} / ${fmt(website.liveHours, 1)}` : 'Not available', sourceOf(website)],
    ['  of which on demand (views / hours)', website?.status === 'measured' ? `${fmt(website.onDemandViews)} / ${fmt(website.onDemandHours, 1)}` : 'Not available', sourceOf(website)],
    ['Registered viewer accounts (end of period)', valueOf(accounts, 'viewerAccountsTotal'), sourceOf(accounts)],
    ['New viewer accounts in period', valueOf(accounts, 'newViewerAccounts'), sourceOf(accounts)],
    ['PROtv LIVE tune-ins (website)', valueOf(live, 'tuneIns'), sourceOf(live)],
  ]);
  const external = summary.platforms.external || [];
  if (external.length) {
    w.heading('Connected TV and mobile apps (as reported by each platform)');
    w.table([['Platform and measure', 'Value', 'Period and source'],
      ...external.map((e) => [`${e.platform}: ${e.metric}`, `${fmt(e.value, 2)}${e.unit ? ` ${e.unit}` : ''}`, `${e.periodStart} to ${e.periodEnd} - ${e.source}`])]);
  }
  w.heading('Commercial delivery');
  const sched = summary.commercials.scheduled;
  const ver = summary.commercials.verifiedWeb;
  w.table([
    ['Measure', 'Value', 'Definition'],
    ['Scheduled spot placements aired on PROtv LIVE', valueOf(sched, 'placementsAired'), 'Placements in approved breaks whose air time has passed (scheduled, not verified)'],
    ['Verified spot starts (website players)', valueOf(ver, 'starts'), 'Reported by players; a floor until TV and mobile apps report'],
    ['Verified spot completions (website players)', valueOf(ver, 'completes'), 'Reported by players'],
    ['Spot playback in TV and mobile apps', 'Not available', 'Apps do not report commercial playback yet'],
  ]);
  const ads = summary.advertising.thirdParty;
  w.heading('Advertising');
  w.table([
    ['Measure', 'Value', 'Source'],
    ['Display ad impressions served (valid)', ads?.status === 'measured' ? fmt(ads.display.served) : 'Not available', sourceOf(ads)],
    ['Video ad impressions served (valid)', ads?.status === 'measured' ? fmt(ads.video.served) : 'Not available', sourceOf(ads)],
  ]);
  w.paragraph('Definitions: a video view is one playback of a title in a website player. Viewing hours are actual playing time. Staff, administrator, preview, development and test sessions are excluded. PROtv collects no age, gender or other demographic information and makes no demographic claims. Audience figures from different platforms are reported separately because one person may use several devices.');
  return w.save();
}

export async function proofOfPlayPdf(proof) {
  const w = await createWriter('Sponsor Proof of Play', `${proof.advertiser || 'Sponsor'} - ${proof.from} to ${proof.to}`);
  w.heading('Spots');
  w.table([['Spot', 'Length', 'Flight'], ...proof.creatives.map((c) => [c.title, `${Math.round(c.durationSeconds)} s`, `${c.flightStart || 'open'} to ${c.flightEnd || 'open'}`])]);
  w.heading(`Scheduled placements: ${proof.scheduled.aired} aired, ${proof.scheduled.upcoming} upcoming`);
  w.paragraph(proof.definitions.scheduled);
  const fmtTime = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'medium' });
  w.table([['Air time (Eastern)', 'Spot', 'Status'], ...proof.scheduled.placements.map((p) => [fmtTime(p.scheduledAt), p.spot, p.status])], [0.36, 0.34, 0.30]);
  w.heading('Verified playback (reported by players)');
  w.paragraph(proof.definitions.verified);
  w.table([['Spot', 'Starts / completions', 'Mux web views'], ...proof.verified.map((v) => [v.spot, `${v.starts} / ${v.completes}`, v.muxWebViews === null ? 'Not available' : String(v.muxWebViews)])]);
  return w.save();
}
