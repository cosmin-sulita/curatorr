import type { YearMovie, YearReview } from '@curatorr/shared';
import { describe, expect, it } from 'vitest';
import {
  bestPosters,
  busiestMonths,
  cardGlow,
  cardPosters,
  cardTitle,
  lastPosters,
  timesOver,
  watchTime,
  yearCards,
  yearFacts,
  yearFrom,
  yearHint,
  yearUrl,
} from './year';

const movie = (tmdbId: number, posterUrl: string | null = `/${tmdbId}.jpg`): YearMovie => ({
  tmdbId,
  title: `Movie ${tmdbId}`,
  year: 2000,
  posterUrl,
});

/** A year with as many movies in each month as `counts` says. */
const review = (counts: Record<number, number>, over: Partial<YearReview> = {}): YearReview => {
  const months = Object.entries(counts).map(([month, n]) => ({
    month: Number(month),
    movies: Array.from({ length: n }, (_, i) => movie(Number(month) * 100 + i)),
  }));
  const movies = months.reduce((sum, m) => sum + m.movies.length, 0);
  return {
    year: 2026,
    soFar: false,
    movies,
    minutes: movies * 120,
    most: null,
    moods: [],
    together: [],
    loved: [],
    months,
    diarySince: null,
    ...over,
  };
};
const sam = { profile: { id: 2, name: 'Sam', avatarUrl: null }, movies: 2, posters: ['/301.jpg', '/300.jpg'] };
const kids = { profile: { id: 3, name: 'Kids', avatarUrl: null }, movies: 1, posters: ['/301.jpg'] };

describe('the year in review, in words', () => {
  it('has an address', () => {
    expect(yearFrom(yearUrl(2026))).toBe(2026);
    expect(['/year', '/year/', '/year/26', '/year/20261', '/year/2026/x', '/pick'].map(yearFrom)).toEqual(Array(6).fill(null));
  });

  it('leaves out the cards with nothing to say', () => {
    expect(yearCards(review({ 3: 5 }))).toEqual(['opening', 'total', 'all', 'ticket']);
    const full = review(
      { 3: 5, 4: 1 },
      {
        moods: [{ id: 'dark', movies: 3, posters: [] }],
        together: [sam],
        loved: [movie(1)],
      },
    );
    expect(yearCards(full)).toEqual(['opening', 'total', 'months', 'moods', 'together', 'loved', 'all', 'ticket']);
    // What a screen reader hears as each comes.
    expect(yearCards(full).map((c) => cardTitle(c, full))).toEqual([
      'Your 2026',
      'You watched 6 movies',
      'April was your big month',
      'Your top mood was Dark & Heavy',
      'You watched with Sam',
      'You loved',
      'Everything you watched',
      'Your 2026 in short',
    ]);
    expect(cardTitle('opening', { ...full, soFar: true })).toBe('Your 2026 so far');
  });

  it('prints the year in short on the ticket, without the lines that have nothing to say', () => {
    const lines = (r: YearReview) => yearFacts(r).map((f) => `${f.label}: ${f.value}`);
    // One month is no big one, when it's all there was.
    expect(lines(review({ 3: 5 }))).toEqual(['Movies: 5', 'Time: 10 hours']);
    const full = review(
      { 3: 5, 4: 1 },
      { moods: [{ id: 'dark', movies: 3, posters: [] }], together: [sam, kids], loved: [movie(1), movie(2)] },
    );
    expect(lines(full)).toEqual([
      'Movies: 6',
      'Time: 12 hours',
      'Big month: April',
      'Top mood: Dark & Heavy',
      'Watched with: Sam and Kids',
      'Loved: 2 movies',
    ]);
    // The only one they loved is named.
    expect(lines(review({ 3: 5 }, { loved: [movie(1)] })).at(-1)).toBe('Loved: Movie 1');
    expect(lines(review({ 0: 3, 5: 1, 11: 3 }))).toContain('Big months: January and December');
    expect(lines(review({ 0: 2, 5: 2, 11: 2 })).join()).not.toContain('Big');
  });

  it('says how long the movies took, in whole hours', () => {
    expect([20, 60, 90, 600, 24 * 60, 25 * 60, 50 * 60].map(watchTime)).toEqual([
      '1 hour',
      '1 hour',
      '2 hours',
      '10 hours',
      '1 day',
      '1 day and 1 hour',
      '2 days and 2 hours',
    ]);
    expect([2, 3].map(timesOver)).toEqual(['twice', '3 times']);
  });

  it('names the busiest month, or two of them', () => {
    expect(busiestMonths(review({ 0: 1, 10: 4 }))).toMatchObject({ most: 4, title: 'November was your big month', line: '4 movies' });
    expect(busiestMonths(review({ 0: 1, 10: 4 })).counts).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0]);
    expect(busiestMonths(review({ 0: 3, 5: 1, 11: 3 }))).toMatchObject({
      title: 'January and December were your big months',
      line: '3 movies each',
    });
    expect(busiestMonths(review({ 0: 2, 5: 2, 11: 2 }))).toMatchObject({ title: 'Month by month', line: '2 movies each' });
    // Its last six movies are shown.
    const busy = busiestMonths(review({ 0: 1, 10: 8 }));
    expect([busy.month, busy.movies.map((m) => m.tmdbId)]).toEqual([10, [1002, 1003, 1004, 1005, 1006, 1007]]);
  });

  it("says in Settings which year there's a review of, or how to get one", () => {
    expect(yearHint({ years: [], review: null })).toBe("Comes once you've watched 5 movies in a year");
    const years = [{ year: 2026, movies: 17 }, { year: 2025, movies: 5 }];
    expect(yearHint({ years, review: review({ 3: 17 }, { soFar: true }) })).toBe('2026 so far: 17 movies');
    expect(yearHint({ years, review: review({ 3: 17 }) })).toBe('2026: 17 movies');
  });

  it('shows the last posters first, each once, and none that are missing', () => {
    const r = review({}, { months: [{ month: 0, movies: [movie(1), movie(2)] }, { month: 1, movies: [movie(3, null), movie(4), movie(1)] }] });
    expect(lastPosters(r)).toEqual(['/1.jpg', '/4.jpg', '/2.jpg']);
    expect(lastPosters(null)).toEqual([]);
    // The first question's card starts with those they loved, the last one first.
    expect(bestPosters({ ...r, loved: [movie(2), movie(4)] })).toEqual(['/4.jpg', '/2.jpg', '/1.jpg']);
    expect(bestPosters(null)).toEqual([]);
  });

  it('knows the posters of each card, to load them before it comes, and which one lights it', () => {
    const r = review(
      { 3: 2, 4: 1 },
      {
        most: { movie: movie(301), times: 2 },
        moods: [{ id: 'dark', movies: 2, posters: ['/400.jpg', '/300.jpg'] }],
        together: [sam, kids],
        loved: [movie(300), movie(5, null), movie(301)],
      },
    );
    expect(Object.fromEntries(yearCards(r).map((c) => [c, cardPosters(c, r)]))).toEqual({
      opening: ['/400.jpg', '/301.jpg', '/300.jpg'],
      total: ['/301.jpg'],
      months: ['/300.jpg', '/301.jpg'],
      moods: ['/400.jpg', '/300.jpg'],
      together: ['/301.jpg', '/300.jpg'],
      loved: ['/300.jpg', '/301.jpg'],
      all: ['/300.jpg', '/301.jpg', '/400.jpg'],
      // The loved ones first, the latest of them leading.
      ticket: ['/301.jpg', '/300.jpg', '/400.jpg'],
    });
    expect(yearCards(r).map((c) => cardGlow(c, r))).toEqual([
      null, '/301.jpg', '/300.jpg', '/400.jpg', '/301.jpg', '/300.jpg', null, null,
    ]);
    // Without a movie watched twice, the year's last one lights the total.
    expect(cardGlow('total', { ...r, most: null })).toBe('/400.jpg');
    expect(cardGlow('total', review({}))).toBeNull();
  });
});
