import assert from 'node:assert/strict';
import test from 'node:test';
import { creatorShowCards } from '../src/utils/creatorTitles.js';
import { seriesKeyFor } from '../src/utils/seriesCatalog.js';

const episode = (id, seriesTitle, episodeNumber) => ({ id, seriesTitle, episodeNumber, seasonNumber: 1, contentType: 'EPISODE', title: `E${episodeNumber}` });

test('each creator show gets one card, newest show first, starting at episode 1 and opening the show page', () => {
  const cards = creatorShowCards([
    episode('gso1', 'GREENSBORO', 1),
    episode('creator_episode_t1', 'Trudy', 1),
    episode('creator_episode_s2', 'Side Peace', 2),
    episode('creator_episode_s1', 'Side Peace', 1),
    episode('old1', 'Superman', 1),
    { id: 'creator_film', contentType: 'MOVIE', title: 'Film' },
  ]);
  assert.deepEqual(cards.map((card) => [card.title, card.id]), [['GREENSBORO', 'gso1'], ['Trudy', 'creator_episode_t1'], ['Side Peace', 'creator_episode_s1']]);
  assert.equal(cards[1].detailsPath, `/series/${seriesKeyFor('Trudy')}`);
});
