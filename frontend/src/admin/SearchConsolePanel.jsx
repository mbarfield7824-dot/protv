import { useEffect, useState } from 'react';
import { api } from '../api';
import { fmt } from './executiveReports';

const when = (value) => (value ? new Date(value).toLocaleString('en-US', { timeZone: 'America/New_York' }) : 'never');
const percent = (value) => (typeof value === 'number' ? `${(value * 100).toFixed(1)}%` : 'Not available');

function Figure({ label, value, source }) {
  return (
    <div className="ea-metric">
      <span className="ea-metric-label">{label}</span>
      <strong className="ea-metric-value">{value}</strong>
      <span className="ea-metric-source">{source}</span>
    </div>
  );
}

function Bars({ title, days, field }) {
  const max = Math.max(1, ...days.map((d) => d[field]));
  const width = 720; const height = 120; const pad = 24;
  const slot = (width - pad) / Math.max(1, days.length);
  if (!days.length) return null;
  return (
    <figure className="ea-chart">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
        <line x1={pad} x2={width} y1={height - 16} y2={height - 16} className="ea-axis" />
        <text x={pad - 4} y={14} className="ea-tick" textAnchor="end">{fmt(max)}</text>
        {days.map((d, i) => {
          const h = ((height - 30) * d[field]) / max;
          return <rect key={d.date} x={pad + i * slot + 1} y={height - 16 - h} width={Math.max(1, slot - 2)} height={h} rx="2" className="ea-bar"><title>{`${d.date}: ${fmt(d[field])}`}</title></rect>;
        })}
        <text x={pad} y={height - 2} className="ea-tick">{days[0].date}</text>
        <text x={width} y={height - 2} className="ea-tick" textAnchor="end">{days[days.length - 1].date}</text>
      </svg>
    </figure>
  );
}

// Google Search, as Search Console reports it. Search impressions are appearances in Google results, not website
// visits or video views, so they are shown here on their own and never added to other figures.
export default function SearchConsolePanel() {
  const [state, setState] = useState(null);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const refresh = () => api.executiveRequest('search-console').then(setState).catch((e) => setError(e.message));
  useEffect(() => { refresh(); }, []);

  const act = async (label, path) => {
    setBusy(label); setError(''); setProblem(null);
    try {
      const result = await api.executiveRequest(path, { method: 'POST', body: {} });
      if (result.status !== 'measured') setProblem(result);
      await refresh();
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  };

  const performance = state?.performance;
  const indexing = state?.indexing;
  const history = state?.indexingHistory || [];
  const health = state?.health;
  return (
    <>
      <h3>Google Search (Search Console)</h3>
      <p className="ea-muted">From Google Search Console. Impressions are times a PROtv page appeared in Google results; clicks are visits from those results. They are not website visits or video views and are never combined with them.</p>
      <div className="ea-form">
        <button type="button" disabled={!!busy} onClick={() => act('sync', 'search-console/sync')}>{busy === 'sync' ? 'Syncing…' : 'Sync Search Console'}</button>
        <button type="button" disabled={!!busy} title="Asks Google's URL Inspection API about every page in the sitemap" onClick={() => act('inspect', 'search-console/inspect')}>{busy === 'inspect' ? 'Checking pages…' : 'Check page indexing'}</button>
      </div>
      {error && <p className="ea-error" role="alert">{error}</p>}
      {problem && (
        <div className="ea-notice" role="status">
          <p>{problem.reason}</p>
          {problem.setup && <ol>{problem.setup.map((step) => <li key={step}>{step}</li>)}</ol>}
          {state?.serviceAccount && <p>Service account: <code>{state.serviceAccount}</code></p>}
        </div>
      )}
      {!performance && !problem && <p className="ea-muted">Not synced yet. Select “Sync Search Console”.{state?.serviceAccount ? ` Service account: ${state.serviceAccount}` : ''}</p>}
      {performance && (
        <>
          <p className="ea-muted">Last successful sync: {when(performance.syncedAt)} · property {performance.property} · {performance.range.startDate} to {performance.range.endDate} (Search Console data arrives about two days late).</p>
          <div className="ea-grid">
            <Figure label="Google Search impressions (28 days)" value={fmt(performance.totals.impressions)} source="Search Console" />
            <Figure label="Clicks from Google Search" value={fmt(performance.totals.clicks)} source="Search Console" />
            <Figure label="Click-through rate" value={percent(performance.totals.ctr)} source="Search Console" />
            <Figure label="Average position" value={fmt(performance.totals.position, 1)} source="Search Console" />
          </div>
          <Bars title="Google Search impressions per day" days={performance.daily} field="impressions" />
          <table className="ea-table">
            <thead><tr><th>Top pages</th><th>Impressions</th><th>Clicks</th><th>Position</th></tr></thead>
            <tbody>{performance.topPages.map((row) => <tr key={row.page}><td>{row.page.replace('https://watchprotv.com', '') || '/'}</td><td>{fmt(row.impressions)}</td><td>{fmt(row.clicks)}</td><td>{fmt(row.position, 1)}</td></tr>)}</tbody>
          </table>
          <table className="ea-table">
            <thead><tr><th>Top searches</th><th>Impressions</th><th>Clicks</th><th>Position</th></tr></thead>
            <tbody>{performance.topQueries.map((row) => <tr key={row.query}><td>{row.query}</td><td>{fmt(row.impressions)}</td><td>{fmt(row.clicks)}</td><td>{fmt(row.position, 1)}</td></tr>)}</tbody>
          </table>
          <table className="ea-table">
            <thead><tr><th>Sitemap</th><th>Last read by Google</th><th>URLs submitted</th><th>Errors</th><th>Warnings</th></tr></thead>
            <tbody>{performance.sitemaps.map((row) => <tr key={row.path}><td>{row.path}</td><td>{when(row.lastDownloaded)}</td><td>{fmt(row.submitted)}</td><td>{fmt(row.errors)}</td><td>{fmt(row.warnings)}</td></tr>)}</tbody>
          </table>
        </>
      )}
      {indexing && (
        <>
          <p className="ea-muted">Page indexing checked {when(indexing.checkedAt)} for the {fmt(indexing.counts.inspected)} pages in watchprotv.com/sitemap.xml ({indexing.source}).</p>
          <div className="ea-grid">
            <Figure label="Sitemap pages indexed" value={fmt(indexing.counts.indexed)} source="URL Inspection API" />
            <Figure label="Sitemap pages not indexed" value={fmt(indexing.counts.notIndexed)} source="URL Inspection API" />
            {indexing.counts.failed > 0 && <Figure label="Could not be checked" value={fmt(indexing.counts.failed)} source="URL Inspection API" />}
          </div>
          {history.length > 1 && <Bars title="Sitemap pages indexed, by check date" days={history} field="indexed" />}
          {Object.keys(indexing.reasons || {}).length > 0 && (
            <table className="ea-table">
              <thead><tr><th>Why pages are not indexed (Google)</th><th>Pages</th></tr></thead>
              <tbody>{Object.entries(indexing.reasons).map(([reason, count]) => <tr key={reason}><td>{reason}</td><td>{fmt(count)}</td></tr>)}</tbody>
            </table>
          )}
          <details>
            <summary>Every sitemap page</summary>
            <table className="ea-table">
              <thead><tr><th>Page</th><th>Google</th><th>Last crawled</th></tr></thead>
              <tbody>{indexing.pages.map((row) => <tr key={row.url}><td>{row.url.replace('https://watchprotv.com', '') || '/'}</td><td>{row.coverageState || row.verdict}</td><td>{when(row.lastCrawlTime)}</td></tr>)}</tbody>
            </table>
          </details>
        </>
      )}
      <h4>Search health check (daily, automatic)</h4>
      {!health?.checkedAt && <p className="ea-muted">Not run yet. It runs every day at 7:30 AM Eastern with the Search Console sync.</p>}
      {health?.checkedAt && (
        <>
          <p className="ea-muted">Last checked {when(health.checkedAt)}: the sitemap, robots.txt, every sitemap page (status, noindex, title, description, canonical, heading), internal links and a missing-page test, read the way Google reads them.</p>
          {health.alerts?.length > 0
            ? <div className="ea-notice" role="status"><ul>{health.alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul></div>
            : <p className="ea-muted">No alerts.</p>}
          <div className="ea-grid">
            <Figure label="Sitemap pages" value={fmt(health.counts?.sitemapPages)} source="Health check" />
            <Figure label="Pages with no problems" value={fmt(health.counts?.healthyPages)} source="Health check" />
            <Figure label="Broken internal links" value={fmt(health.counts?.brokenLinks)} source="Health check" />
            <Figure label="Problems found" value={fmt(health.counts?.issues)} source="Health check" />
          </div>
          {health.searchChanges?.status === 'measured' && (
            <p className="ea-muted">Google Search, last 7 reported days ({health.searchChanges.current.from} to {health.searchChanges.current.to}): {fmt(health.searchChanges.current.impressions)} impressions, {fmt(health.searchChanges.current.clicks)} clicks; the 7 days before: {fmt(health.searchChanges.previous.impressions)} impressions, {fmt(health.searchChanges.previous.clicks)} clicks.</p>
          )}
          {health.issues?.length > 0 && (
            <table className="ea-table">
              <thead><tr><th>Address</th><th>Problem</th></tr></thead>
              <tbody>{health.issues.map((row) => <tr key={`${row.url} ${row.problem}`}><td>{row.url.replace(/https:\/\/watchprotv\.com/g, '') || '/'}</td><td>{row.problem}</td></tr>)}</tbody>
            </table>
          )}
          {health.history?.length > 1 && <Bars title="Search health problems, by check date" days={health.history} field="issues" />}
        </>
      )}
    </>
  );
}
