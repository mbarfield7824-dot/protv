// Soft 404 fix (2026-12-17): when a page carries its own data, the series and Music pages show their content even if
// the catalog request fails (as it did for Google's renderer), and never say "not found" or "unavailable".
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { createServer } from 'vite';
import reactPlugin from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initialData } from '../src/utils/initialData.js';

const dom = new JSDOM('<!doctype html><head></head><body><div id="root"></div>', { url: 'http://localhost/series/fixture-show' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.location = dom.window.location;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.scrollTo = () => {};

let vite, createRoot, root, SeriesDetail, Music, AuthContext, api;
const auth = { user: null, isFavorite: () => false, toggleFavorite() {}, openAuthModal() {} };
const show = {
  key: 'fixture-show', slug: 'fixture-show', title: 'Fixture show', description: 'A woman torn between two brothers.',
  seasons: [1], seasonCount: 1, episodeCount: 2, trailerAvailable: false,
  episodes: [1, 2].map((n) => ({ id: `episode-${n}`, title: `Episode ${n}`, episodeTitle: `Chapter ${n}`, seasonNumber: 1,
    episodeNumber: n, watchAvailable: true, contentType: 'EPISODE', description: `Episode ${n} synopsis` })),
};
const song = { id: 'song', title: 'Alaska to New York', contentType: 'MUSIC', musicFormat: 'music_video', description: 'A music video.', watchAvailable: true };
const blocked = async () => { throw new Error('Failed to fetch'); };

before(async () => {
  ({ createRoot } = await import('react-dom/client'));
  vite = await createServer({
    configFile: false, envFile: false,
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    plugins: [reactPlugin()],
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
  });
  ({ default: SeriesDetail } = await vite.ssrLoadModule('/src/pages/SeriesDetail.jsx'));
  ({ default: Music } = await vite.ssrLoadModule('/src/pages/Music.jsx'));
  ({ AuthContext } = await vite.ssrLoadModule('/src/context/authState.js'));
  ({ api } = await vite.ssrLoadModule('/src/api.js'));
});

after(async () => {
  await act(async () => root?.unmount());
  await vite?.close();
  dom.window.close();
});

function embed(data) {
  document.getElementById('protv-initial-data')?.remove();
  if (!data) return;
  const script = document.createElement('script');
  script.type = 'application/json';
  script.id = 'protv-initial-data';
  script.textContent = JSON.stringify(data);
  document.head.append(script);
}

async function mount(Component, entry) {
  await act(async () => root?.unmount());
  dom.reconfigure({ url: `http://localhost${entry}` });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  await act(async () => {
    root.render(React.createElement(MemoryRouter, { initialEntries: [entry] },
      React.createElement(AuthContext.Provider, { value: auth },
        React.createElement(Routes, null,
          React.createElement(Route, { path: '/series/:seriesKey', element: React.createElement(Component) }),
          React.createElement(Route, { path: '/music', element: React.createElement(Component) })))));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

const text = () => document.body.textContent;

test('embedded data is read only on the address it was made for', () => {
  embed({ path: '/series/fixture-show', seriesDetails: { items: [show] } });
  dom.reconfigure({ url: 'http://localhost/series/fixture-show' });
  assert.equal(initialData('seriesDetails').items[0].title, 'Fixture show');
  dom.reconfigure({ url: 'http://localhost/series/another-show' });
  assert.equal(initialData('seriesDetails'), null);
  embed(null);
});

test('a series page with embedded data shows the series and its episodes even when the catalog request fails', async () => {
  embed({ path: '/series/fixture-show', seriesDetails: { items: [show] } });
  api.getSeriesDetails = blocked;
  await mount(SeriesDetail, '/series/fixture-show');
  assert.equal(document.querySelector('h1').textContent, 'Fixture show');
  assert.match(text(), /Chapter 2/);
  assert.doesNotMatch(text(), /not found|no longer available|could not load|Loading series/i);
  assert.equal(document.querySelector('[role="alert"]'), null, 'a failed background load shows no error banner');
  assert.doesNotMatch(text(), /Failed to fetch|unavailable/i);
});

test('without embedded data a failed request says it could not load, never that the series is gone', async () => {
  embed(null);
  api.getSeriesDetails = blocked;
  await mount(SeriesDetail, '/series/fixture-show');
  assert.match(text(), /could not load right now/);
  assert.doesNotMatch(text(), /no longer available|Series not found/);
  api.getSeriesDetails = async () => [];
  await mount(SeriesDetail, '/series/fixture-show');
  assert.match(text(), /Series not found/, 'a series that truly is not there still says so');
});

test('the Music page shows its embedded titles at once and keeps them when the quiet refresh fails', async () => {
  embed({ path: '/music', music: { items: [song] } });
  api.getMusicCatalog = blocked;
  await mount(Music, '/music');
  assert.match(text(), /Alaska to New York/);
  assert.doesNotMatch(text(), /unavailable/i);
  embed(null);
});
