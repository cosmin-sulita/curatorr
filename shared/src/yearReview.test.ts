import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { yearReview, yearsWatched, yearToOffer, type DiaryEntry } from './yearReview.ts';

beforeEach(() => vi.stubEnv('TZ', 'UTC'));
afterEach(() => vi.unstubAllEnvs());

const NOW = Date.parse('2026-12-27T21:00:00Z');
/** Someone watched a movie, numbered from 1 or by its title. */
const watched = (at: string, id: number, movie: Partial<DiaryEntry['movie']> = {}): DiaryEntry => ({
  tmdbId: id,
  at: Date.parse(at.length > 10 ? `${at}:00Z` : `${at}T21:00:00Z`),
  movie: {
    title: `Movie ${id}`,
    year: 2000,
    runtime: 100,
    certification: 'PG',
    genres: [],
    moods: [],
    posterUrl: `poster-${id}`,
    ...movie,
  },
});
const days = (month: string, ...ids: number[]) => ids.map((id) => watched(`${month}-${String(id).padStart(2, '0')}`, id));
const reviewOf = (year: number, diary: DiaryEntry[], opts: Partial<Parameters<typeof yearReview>[2]> = {}) =>
  yearReview(year, diary, { others: [], loved: new Set(), diarySince: null, now: NOW, ...opts });
const ids = (movies: { tmdbId: number }[]) => movies.map((m) => m.tmdbId);

describe('yearsWatched', () => {
  it('lists the years with at least five movies, the latest first', () => {
    const diary = [...days('2024-03', 1, 2, 3, 4), ...days('2025-06', 1, 2, 3, 4, 5), ...days('2026-01', 1, 2, 3, 4, 5, 6)];
    expect(yearsWatched(diary, NOW)).toEqual([{ year: 2026, movies: 6 }, { year: 2025, movies: 5 }]);
    // Five times the same movie is one.
    expect(yearsWatched([1, 2, 3, 4, 5].map((d) => watched(`2026-01-0${d}`, 7)), NOW)).toEqual([]);
  });

  it('goes by the evening, which ends at 4 am on New Year’s Day too', () => {
    const last = (at: string) => yearsWatched([...days('2025-06', 1, 2, 3, 4), watched(at, 5)], NOW).map((y) => y.year);
    expect(last('2026-01-01T03:59')).toEqual([2025]);
    expect(last('2026-01-01T04:00')).toEqual([]);
  });

  it('leaves out evenings on which more was ticked than anyone can watch, and years to come', () => {
    const evening = (count: number) => Array.from({ length: count }, (_, i) => watched('2026-05-01', i + 1));
    expect(yearsWatched(evening(6), NOW)).toEqual([{ year: 2026, movies: 6 }]);
    expect(yearsWatched(evening(7), NOW)).toEqual([]);
    expect(yearsWatched([...evening(7), ...days('2026-08', 1, 2, 3, 4, 5)], NOW)).toEqual([{ year: 2026, movies: 5 }]);
    expect(yearsWatched(days('2031-08', 1, 2, 3, 4, 5), NOW)).toEqual([]);
  });
});

describe('yearReview', () => {
  it('counts each movie once, but all the time spent, and names the one watched most often', () => {
    const diary = [
      ...days('2026-02', 1, 2, 3),
      watched('2026-03-01', 4, { runtime: 160 }),
      watched('2026-04-01', 5, { runtime: null }),
      watched('2026-08-01', 2),
      watched('2026-09-01', 1),
      watched('2026-10-01', 2),
      watched('2025-10-01', 9),
    ];
    // An hour and a half for the one nobody knows the length of.
    expect(reviewOf(2026, diary)).toMatchObject({
      movies: 5,
      minutes: 3 * 100 + 160 + 90 + 3 * 100,
      most: { movie: { tmdbId: 2, title: 'Movie 2', year: 2000, posterUrl: 'poster-2' }, times: 3 },
    });
    expect(reviewOf(2026, days('2026-02', 1, 2, 3, 4, 5)).most).toBeNull();
    // Of two watched twice, the last one watched.
    const twice = [...days('2026-02', 1, 2), ...days('2026-03', 1, 2)];
    expect(reviewOf(2026, twice.reverse()).most?.movie.tmdbId).toBe(2);
    expect(reviewOf(2026, [...twice, watched('2026-03-04', 1)]).most).toMatchObject({ movie: { tmdbId: 1 }, times: 3 });
  });

  it('lists the months from the first one on, each movie once a month, in order', () => {
    const diary = [...days('2026-11', 8, 3), ...days('2026-02', 5), watched('2026-11-20', 3), watched('2026-12-01T03:00', 6)];
    expect(reviewOf(2026, diary).months.map((m) => [m.month, ids(m.movies)])).toEqual([[1, [5]], [10, [3, 8, 6]]]);
  });

  it('knows whether the year is over, by the evening', () => {
    const over = (now: string) => reviewOf(2026, days('2026-02', 1), { now: Date.parse(now) }).soFar;
    expect([over('2026-12-31T21:00:00Z'), over('2027-01-01T03:59:00Z'), over('2027-01-01T04:00:00Z')]).toEqual([true, true, false]);
  });

  it('takes the three moods most of the movies had, not one that only one had', () => {
    const moods = [['light', 'feel-good'], ['light', 'dark'], ['light', 'edge', 'dark'], ['edge', 'dark'], ['edge', 'feel-good'], ['epic'], ['light', 'edge']];
    const diary = moods.map((m, i) => watched(`2026-02-0${i + 1}`, i + 1, { moods: m }));
    expect(reviewOf(2026, diary).moods).toEqual([
      // The last ones first, and none under two moods while there are others.
      { id: 'light', movies: 4, posters: ['poster-7', 'poster-3', 'poster-2'] },
      { id: 'edge', movies: 4, posters: ['poster-5', 'poster-4', 'poster-7'] },
      { id: 'dark', movies: 3, posters: ['poster-4', 'poster-3', 'poster-2'] },
    ]);
    const few = [['light'], ['light'], ['dark']].map((m, i) => watched(`2026-02-0${i + 1}`, i + 1, { moods: m }));
    expect(reviewOf(2026, few).moods.map((m) => m.id)).toEqual(['light']);
    expect(reviewOf(2026, days('2026-02', 1, 2, 3)).moods).toEqual([]);
  });

  it('names who watched the same movies the same evenings, the most first', () => {
    const mine = [...days('2026-02', 1, 2, 3), watched('2026-05-01', 1)];
    const others = (...diaries: [string, DiaryEntry[]][]) =>
      diaries.map(([name, diary], i) => ({ profile: { id: i + 1, name, avatarUrl: null }, diary }));
    const together = (...diaries: [string, DiaryEntry[]][]) =>
      reviewOf(2026, mine, { others: others(...diaries) }).together.map((t) => [t.profile.name, t.movies]);
    expect(
      together(
        // Started three hours before it ended, and the same movie again in May: still one movie.
        ['Sam', [watched('2026-02-01T18:00', 1), watched('2026-05-01', 1)]],
        // Another evening, and another movie the same evening.
        ['Kim', [watched('2026-02-02', 1), watched('2026-02-03', 9)]],
        ['Lee', days('2026-02', 2, 3)],
      ),
    ).toEqual([['Lee', 2], ['Sam', 1]]);
    // Nobody watched along with someone who ticked the whole shelf that evening.
    expect(together(['Sam', Array.from({ length: 8 }, (_, i) => watched('2026-02-01', i + 1))])).toEqual([]);
  });

  it('shows the last posters watched together, never of what the other watched alone', () => {
    const mine = [...days('2026-02', 1, 2, 3, 4), watched('2026-03-01', 5, { posterUrl: null })];
    const sam = { profile: { id: 1, name: 'Sam', avatarUrl: null }, diary: [...mine, watched('2026-04-01', 9)] };
    expect(reviewOf(2026, mine, { others: [sam] }).together).toEqual([
      { profile: sam.profile, movies: 5, posters: ['poster-4', 'poster-3', 'poster-2'] },
    ]);
  });

  it('shows the ones they loved, and when the diary began if the year had begun by then', () => {
    const diary = days('2026-02', 1, 2, 3);
    expect(ids(reviewOf(2026, diary, { loved: new Set([3, 1, 9]) }).loved)).toEqual([1, 3]);
    const since = (at: string) => reviewOf(2026, diary, { diarySince: Date.parse(at) }).diarySince;
    expect(since('2026-01-01T12:00:00Z')).toBe(Date.parse('2026-01-01T12:00:00Z'));
    expect(since('2027-03-01T12:00:00Z')).not.toBeNull();
    expect(since('2025-12-31T12:00:00Z')).toBeNull();
  });
});

describe('yearToOffer', () => {
  it('offers the year from 26 December, and through January the one before', () => {
    const at = (date: string) => yearToOffer(Date.parse(`${date}:00Z`));
    expect(at('2026-12-26T03:59')).toBeNull();
    expect(at('2026-12-26T04:00')).toBe(2026);
    expect(at('2027-01-01T01:00')).toBe(2026);
    expect(at('2027-01-31T21:00')).toBe(2026);
    expect(at('2027-02-01T03:59')).toBe(2026);
    expect(at('2027-02-01T04:00')).toBeNull();
    expect(at('2026-11-28T21:00')).toBeNull();
  });
});
