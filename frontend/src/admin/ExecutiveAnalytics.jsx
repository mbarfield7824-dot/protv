import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { audienceReportPdf, downloadPdf, fmt, proofOfPlayPdf, usd } from './executiveReports';
import SearchConsolePanel from './SearchConsolePanel';
import '../styles/ExecutiveAnalytics.css';

const PERIODS = [['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['ytd', 'Year to date'], ['lifetime', 'Lifetime']];
const PLATFORMS = ['roku', 'google-play', 'apple', 'amazon-fire-tv', 'samsung', 'website', 'other'];

function Metric({ label, section, field, digits = 0, value, hint }) {
  const ok = section?.status === 'measured';
  const shown = value !== undefined ? value : ok ? fmt(section[field], digits) : null;
  return (
    <div className={`ea-metric${ok ? '' : ' ea-unavailable'}`}>
      <span className="ea-metric-label">{label}</span>
      <strong className="ea-metric-value">{ok && shown !== null ? shown : 'Not available'}</strong>
      <span className="ea-metric-source">{ok ? [section.source, section.coverage].filter(Boolean).join(' · ') : (section?.reason || 'Not measured')}</span>
      {hint && <span className="ea-metric-hint">{hint}</span>}
    </div>
  );
}

// One series, no dual axes. Days without a snapshot are drawn as gaps, never as zero.
function DailyBars({ title, days, field, unit }) {
  const values = days.map((d) => d[field]);
  const max = Math.max(1, ...values.filter((v) => typeof v === 'number'));
  const width = 720; const height = 140; const pad = 24;
  const slot = (width - pad) / Math.max(1, days.length);
  return (
    <figure className="ea-chart">
      <figcaption>{title}</figcaption>
      {days.length === 0 ? <p className="ea-muted">No daily snapshots in this period yet.</p> : (
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
          <line x1={pad} x2={width} y1={height - 16} y2={height - 16} className="ea-axis" />
          <text x={pad - 4} y={14} className="ea-tick" textAnchor="end">{fmt(max, 1)}</text>
          {days.map((d, i) => {
            const v = d[field];
            const x = pad + i * slot + 1;
            if (typeof v !== 'number') return <rect key={d.date} x={x} y={10} width={Math.max(1, slot - 2)} height={height - 26} className="ea-gap"><title>{`${d.date}: not measured`}</title></rect>;
            const h = ((height - 30) * v) / max;
            return <rect key={d.date} x={x} y={height - 16 - h} width={Math.max(1, slot - 2)} height={h} rx="2" className="ea-bar"><title>{`${d.date}: ${fmt(v, 2)} ${unit}`}</title></rect>;
          })}
          <text x={pad} y={height - 2} className="ea-tick">{days[0].date}</text>
          <text x={width} y={height - 2} className="ea-tick" textAnchor="end">{days[days.length - 1].date}</text>
        </svg>
      )}
    </figure>
  );
}

function Rows({ section, columns, empty = 'No rows.' }) {
  if (section?.status !== 'measured') return <p className="ea-muted">Not available — {section?.reason || 'not measured'}</p>;
  if (!section.rows?.length) return <p className="ea-muted">{empty}</p>;
  return (
    <table className="ea-table">
      <thead><tr>{columns.map(([, label]) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{section.rows.map((row, i) => <tr key={i}>{columns.map(([key, label, digits]) => <td key={label}>{typeof row[key] === 'number' ? fmt(row[key], digits || 0) : (row[key] || '—')}</td>)}</tr>)}</tbody>
    </table>
  );
}

export default function ExecutiveAnalytics() {
  const [period, setPeriod] = useState('30d');
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [external, setExternal] = useState({ platform: 'roku', metric: '', value: '', unit: '', periodStart: '', periodEnd: '', source: '', note: '' });
  const [booking, setBooking] = useState({ advertiser: '', description: '', amount: '', bookedOn: '', flightStart: '', flightEnd: '', status: 'booked' });
  const [proofQuery, setProofQuery] = useState({ advertiser: '', from: '', to: '' });
  const [proof, setProof] = useState(null);
  const [staff, setStaff] = useState({ emails: '', uids: '' });

  const load = useCallback(async (p = period) => {
    setBusy('load'); setError('');
    try { setSummary(await api.executiveRequest(`summary?period=${p}`)); } catch (e) { setError(e.message); } finally { setBusy(''); }
  }, [period]);

  useEffect(() => {
    let current = true;
    api.executiveRequest(`summary?period=${period}`)
      .then((result) => { if (current) { setSummary(result); setError(''); } })
      .catch((e) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [period]);
  useEffect(() => {
    api.executiveRequest('staff').then((s) => setStaff({ emails: s.emails.join('\n'), uids: s.uids.join('\n') })).catch(() => {});
  }, []);

  const run = async (label, action, done) => {
    setBusy(label); setError(''); setNotice('');
    try { const result = await action(); if (done) setNotice(done(result)); } catch (e) { setError(e.message); } finally { setBusy(''); }
  };

  const a = summary?.audience; const c = summary?.commercials; const adv = summary?.advertising;
  return (
    <section className="ea-root">
      <header className="ea-header">
        <div>
          <h2>Executive Analytics</h2>
          <p className="ea-muted">Audience, engagement, platforms, content, commercial delivery and revenue — each figure labelled with its source. “Not available” means the source did not measure it; it is never shown as zero. Audiences from different platforms are not added together.</p>
        </div>
        <div className="ea-actions">
          <div className="ea-periods" role="tablist">
            {PERIODS.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={period === key} className={period === key ? 'active' : ''} onClick={() => setPeriod(key)}>{label}</button>)}
          </div>
          <button type="button" onClick={() => load()} disabled={!!busy}>Refresh</button>
          <button type="button" disabled={!summary || !!busy} onClick={() => run('csv', () => api.downloadExecutiveCsv(`summary?period=${period}&format=csv`, `protv-executive-${period}.csv`))}>Summary CSV</button>
          <button type="button" disabled={!summary || !!busy} onClick={() => run('daily', () => api.downloadExecutiveCsv(`summary?period=${period}&format=daily-csv`, `protv-executive-daily-${period}.csv`))}>Daily CSV</button>
          <button type="button" disabled={!summary || !!busy} onClick={() => run('pdf', async () => downloadPdf(await audienceReportPdf(summary), `PROtv-Audience-Report-${summary.range.from}-${summary.range.to}.pdf`))}>Advertiser PDF</button>
          <button type="button" disabled={!!busy} onClick={() => run('snap', () => api.executiveRequest('snapshots', { method: 'POST', body: { days: 7 } }), (r) => `Snapshots updated through ${r.end}.`).then(() => load())}>Update snapshots</button>
          <button type="button" disabled={!!busy} title="Fills any missing day of the last 95 days; days already measured are kept" onClick={() => run('backfill', () => api.executiveRequest('snapshots', { method: 'POST', body: { days: 95 } }), (r) => `History backfilled through ${r.end}.`).then(() => load())}>Backfill 95 days</button>
        </div>
      </header>
      {error && <p className="ea-error" role="alert">{error}</p>}
      {notice && <p className="ea-notice" role="status">{notice}</p>}
      {busy === 'load' && !summary && <p className="ea-muted">Loading…</p>}
      {summary && (
        <>
          <p className="ea-muted">Period {summary.range.from} to {summary.range.to} (Eastern). Daily snapshots: {summary.daily.length}.</p>

          <h3>Measurement coverage by platform</h3>
          <table className="ea-table">
            <thead><tr><th>Platform</th><th>Mux Data</th><th>On-demand (first-party)</th><th>PROtv LIVE</th><th>Commercials</th><th>LIVE tune-ins this period</th></tr></thead>
            <tbody>{(summary.coverage || []).map((c) => <tr key={c.platform}><td>{c.label}</td><td>{c.mux ? 'Yes' : 'No'}</td><td>{c.onDemand}</td><td>{c.live ? 'Yes' : 'No'}</td><td>{c.spots ? 'Yes' : 'No'}</td><td>{fmt(c.liveEventsInPeriod)}</td></tr>)}</tbody>
          </table>

          <h3>Audience</h3>
          <div className="ea-grid">
            <Metric label="Website video views" section={a.website} field="productionViews" hint="Public pages; staff, preview, development and test sessions excluded" />
            <Metric label="Website viewing hours" section={a.website} field="productionHours" digits={1} />
            <Metric label="On-demand views / hours" section={a.website} value={a.website?.status === 'measured' ? `${fmt(a.website.onDemandViews)} / ${fmt(a.website.onDemandHours, 1)}` : undefined} />
            <Metric label="PROtv LIVE views / hours (website)" section={a.website} value={a.website?.status === 'measured' ? `${fmt(a.website.liveViews)} / ${fmt(a.website.liveHours, 1)}` : undefined} />
            <Metric label="Unique website browsers" section={a.websiteUniqueViewers} field="value" hint="Anonymous browsers, not people. Internal only." />
            <Metric label="PROtv LIVE tune-ins (website)" section={a.live} field="tuneIns" />
            <Metric label="On-demand play starts (first-party)" section={a.onDemand} field="playStarts" />
            <Metric label="On-demand qualified views (first-party)" section={a.onDemand} field="qualifiedViews" hint="30 seconds or more" />
            <Metric label="On-demand watch hours (apps)" section={a.onDemand} field="watchHours" digits={1} hint="From app heartbeats; website watch time comes from Mux" />
            <Metric label="On-demand completions (apps)" section={a.onDemand} field="completes" />
            <Metric label="Registered viewer accounts" section={a.accounts} field="viewerAccountsTotal" />
            <Metric label="New viewer accounts" section={a.accounts} field="newViewerAccounts" />
            <Metric label="Viewer accounts signed in" section={a.accounts} field="viewerAccountsSignedIn" hint="Weak activity signal" />
          </div>
          <div className="ea-charts">
            <DailyBars title="Website video views per day" days={summary.daily} field="websiteViews" unit="views" />
            <DailyBars title="Website viewing hours per day" days={summary.daily} field="websiteHours" unit="hours" />
            <DailyBars title="New viewer accounts per day" days={summary.daily} field="newViewerAccounts" unit="accounts" />
          </div>

          <h4>PROtv LIVE by platform</h4>
          <Rows section={a.liveByPlatform} columns={[['platform', 'Platform'], ['tuneIns', 'Tune-ins'], ['videoStarts', 'Program starts'], ['watchMinutes', 'Minutes', 1], ['spotStarts', 'Spot starts'], ['spotCompletes', 'Spot completions']]} empty="No platform-attributed LIVE viewing yet (platform reporting began Dec 7, 2026)." />

          <h3>Platform performance</h3>
          <p className="ea-muted">Each platform counts in its own way. Figures are shown per platform and never summed.</p>
          <table className="ea-table">
            <thead><tr><th>Platform</th><th>Measure</th><th>Value</th><th>Period</th><th>Source</th><th /></tr></thead>
            <tbody>
              <tr><td>Website</td><td>Video views (Mux)</td><td>{a.website?.status === 'measured' ? fmt(a.website.productionViews) : 'Not available'}</td><td>{summary.range.from} – {summary.range.to}</td><td>Mux Data</td><td /></tr>
              {summary.platforms.external.map((e) => (
                <tr key={e.id}><td>{e.platform}</td><td>{e.metric}</td><td>{fmt(e.value, 2)} {e.unit}</td><td>{e.periodStart} – {e.periodEnd}</td><td>{e.source}{e.note ? ` (${e.note})` : ''}</td>
                  <td><button type="button" className="ea-link" onClick={() => run('ext-del', () => api.executiveRequest(`external/${e.id}`, { method: 'DELETE' }), () => 'Removed.').then(() => load())}>Remove</button></td></tr>
              ))}
            </tbody>
          </table>
          <form className="ea-form" onSubmit={(ev) => { ev.preventDefault(); run('ext', () => api.executiveRequest('external', { method: 'POST', body: { ...external, value: Number(external.value) } }), () => 'Platform figure recorded.').then(() => load()); }}>
            <strong>Record a figure from a store dashboard</strong>
            <select value={external.platform} onChange={(ev) => setExternal({ ...external, platform: ev.target.value })}>{PLATFORMS.map((p) => <option key={p}>{p}</option>)}</select>
            <input placeholder="Measure (e.g. installs)" value={external.metric} onChange={(ev) => setExternal({ ...external, metric: ev.target.value })} required />
            <input placeholder="Value" inputMode="decimal" value={external.value} onChange={(ev) => setExternal({ ...external, value: ev.target.value })} required />
            <input placeholder="Unit" value={external.unit} onChange={(ev) => setExternal({ ...external, unit: ev.target.value })} />
            <input type="date" aria-label="Period start" value={external.periodStart} onChange={(ev) => setExternal({ ...external, periodStart: ev.target.value })} required />
            <input type="date" aria-label="Period end" value={external.periodEnd} onChange={(ev) => setExternal({ ...external, periodEnd: ev.target.value })} required />
            <input placeholder="Source dashboard" value={external.source} onChange={(ev) => setExternal({ ...external, source: ev.target.value })} required />
            <input placeholder="Note" value={external.note} onChange={(ev) => setExternal({ ...external, note: ev.target.value })} />
            <button type="submit" disabled={!!busy}>Save figure</button>
          </form>
          <div className="ea-columns">
            <div><h4>Devices (website)</h4><Rows section={summary.platforms.devices} columns={[['value', 'Device'], ['views', 'Views'], ['hours', 'Hours', 1]]} /></div>
            <div><h4>Countries (website)</h4><Rows section={summary.platforms.countries} columns={[['value', 'Country'], ['views', 'Views'], ['hours', 'Hours', 1]]} /></div>
            <div><h4>US states (website, approximate)</h4><Rows section={summary.platforms.regions} columns={[['value', 'State'], ['views', 'Views'], ['hours', 'Hours', 1]]} /></div>
          </div>

          <h3>Content performance</h3>
          <div className="ea-columns">
            <div><h4>Top titles by website views (period)</h4><Rows section={summary.content.topTitlesWebsite} columns={[['value', 'Title'], ['views', 'Views'], ['hours', 'Hours', 1]]} /></div>
            <div><h4>Qualified website views (lifetime, signed-in)</h4><Rows section={summary.content.websiteQualifiedViewsLifetime} columns={[['title', 'Title'], ['qualifiedViews', 'Views'], ['playStarts', 'Starts']]} /></div>
          </div>

          <h3>Commercial delivery</h3>
          <div className="ea-grid">
            <Metric label="Scheduled placements aired" section={c.scheduled} field="placementsAired" hint="Scheduled in approved breaks — not verified playback" />
            <Metric label="Scheduled placements upcoming" section={c.scheduled} field="placementsUpcoming" />
            <Metric label="Verified spot starts (website)" section={c.verifiedWeb} field="starts" />
            <Metric label="Verified spot completions (website)" section={c.verifiedWeb} field="completes" />
            <Metric label="Spot views in Mux (website)" section={c.muxSpotViews} field="views" />
            <Metric label="Spot playback in TV and mobile apps" section={c.appsReporting} />
          </div>
          {c.scheduled?.status === 'measured' && <p className="ea-muted">Aired placements by spot type: {Object.entries(c.scheduled.airedByType).map(([k, v]) => `${k} ${v}`).join(' · ') || 'none'}</p>}

          <h3>Advertising and revenue</h3>
          <div className="ea-grid">
            <Metric label="Display impressions served (valid)" section={adv.thirdParty} value={adv.thirdParty?.status === 'measured' ? fmt(adv.thirdParty.display.served) : undefined} />
            <Metric label="Video ad impressions served (valid)" section={adv.thirdParty} value={adv.thirdParty?.status === 'measured' ? fmt(adv.thirdParty.video.served) : undefined} />
            <Metric label="Sponsorship booked (period)" section={adv.sponsorshipRevenue} value={usd(adv.sponsorshipRevenue.bookedCents)} hint={adv.sponsorshipRevenue.note} />
            <Metric label="Sponsorship paid (period)" section={adv.sponsorshipRevenue} value={usd(adv.sponsorshipRevenue.paidCents)} />
            <Metric label="Ad provider revenue (lifetime)" section={adv.providerRevenueLifetime} value={adv.providerRevenueLifetime?.status === 'measured' ? usd(adv.providerRevenueLifetime.grossRevenueCents) : undefined} />
          </div>
          <form className="ea-form" onSubmit={(ev) => { ev.preventDefault(); run('book', () => api.executiveRequest('sponsorships', { method: 'POST', body: { ...booking, amountCents: Math.round(Number(booking.amount) * 100) } }), () => 'Sponsorship saved.').then(() => load()); }}>
            <strong>Record a sponsorship booking</strong>
            <input placeholder="Advertiser" value={booking.advertiser} onChange={(ev) => setBooking({ ...booking, advertiser: ev.target.value })} required />
            <input placeholder="Description" value={booking.description} onChange={(ev) => setBooking({ ...booking, description: ev.target.value })} />
            <input placeholder="Amount (USD)" inputMode="decimal" value={booking.amount} onChange={(ev) => setBooking({ ...booking, amount: ev.target.value })} required />
            <label>Booked <input type="date" value={booking.bookedOn} onChange={(ev) => setBooking({ ...booking, bookedOn: ev.target.value })} required /></label>
            <label>Flight <input type="date" value={booking.flightStart} onChange={(ev) => setBooking({ ...booking, flightStart: ev.target.value })} required /></label>
            <label>to <input type="date" value={booking.flightEnd} onChange={(ev) => setBooking({ ...booking, flightEnd: ev.target.value })} required /></label>
            <select value={booking.status} onChange={(ev) => setBooking({ ...booking, status: ev.target.value })}>{['booked', 'invoiced', 'paid', 'cancelled'].map((s) => <option key={s}>{s}</option>)}</select>
            <button type="submit" disabled={!!busy}>Save booking</button>
          </form>
        </>
      )}

      <h3>Sponsor proof of play</h3>
      <form className="ea-form" onSubmit={(ev) => { ev.preventDefault(); const q = new URLSearchParams(proofQuery); run('proof', async () => setProof(await api.executiveRequest(`proof-of-play?${q}`))); }}>
        <input placeholder="Advertiser (as entered on the spot)" value={proofQuery.advertiser} onChange={(ev) => setProofQuery({ ...proofQuery, advertiser: ev.target.value })} required />
        <label>From <input type="date" value={proofQuery.from} onChange={(ev) => setProofQuery({ ...proofQuery, from: ev.target.value })} required /></label>
        <label>To <input type="date" value={proofQuery.to} onChange={(ev) => setProofQuery({ ...proofQuery, to: ev.target.value })} required /></label>
        <button type="submit" disabled={!!busy}>Build report</button>
        {proof && <button type="button" onClick={() => run('proof-csv', () => api.downloadExecutiveCsv(`proof-of-play?${new URLSearchParams({ ...proofQuery, format: 'csv' })}`, `proof-of-play-${proofQuery.from}-${proofQuery.to}.csv`))}>CSV</button>}
        {proof && <button type="button" onClick={() => run('proof-pdf', async () => downloadPdf(await proofOfPlayPdf(proof), `PROtv-Proof-of-Play-${proof.from}-${proof.to}.pdf`))}>PDF</button>}
      </form>
      {proof && (
        <div className="ea-proof">
          <p><strong>{proof.scheduled.aired}</strong> placements aired as scheduled, <strong>{proof.scheduled.upcoming}</strong> upcoming. Verified (website players): {proof.verified.map((v) => `${v.spot}: ${v.starts} starts / ${v.completes} completions`).join('; ')}.</p>
          <p className="ea-muted">{proof.definitions.scheduled} {proof.definitions.verified}</p>
          <table className="ea-table"><thead><tr><th>Air time (Eastern)</th><th>Spot</th><th>Length</th><th>Status</th></tr></thead>
            <tbody>{proof.scheduled.placements.slice(0, 200).map((p, i) => <tr key={i}><td>{new Date(p.scheduledAt).toLocaleString('en-US', { timeZone: 'America/New_York' })}</td><td>{p.spot}</td><td>{p.durationSeconds} s</td><td>{p.status}</td></tr>)}</tbody></table>
        </div>
      )}

      <SearchConsolePanel />

      <h3>Staff and test accounts</h3>
      <p className="ea-muted">The PROtv domain, the owner’s addresses and Administrator accounts are excluded automatically. Add other staff or test accounts here (one per line). Kept private to Administrators.</p>
      <form className="ea-form ea-staff" onSubmit={(ev) => { ev.preventDefault(); run('staff', () => api.executiveRequest('staff', { method: 'PUT', body: { emails: staff.emails.split(/\s+/).filter(Boolean), uids: staff.uids.split(/\s+/).filter(Boolean) } }), () => 'Staff list saved.'); }}>
        <textarea rows="4" placeholder="Email addresses" value={staff.emails} onChange={(ev) => setStaff({ ...staff, emails: ev.target.value })} />
        <textarea rows="4" placeholder="Account UIDs" value={staff.uids} onChange={(ev) => setStaff({ ...staff, uids: ev.target.value })} />
        <button type="submit" disabled={!!busy}>Save staff list</button>
      </form>
    </section>
  );
}
