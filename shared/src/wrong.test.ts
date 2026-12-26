import { describe, expect, it } from 'vitest';
import { fitsLimits, isHeavy, isSurprise, rankMovies } from './scoring.ts';
import { sagaState } from './sagas.ts';
import { movieMaker } from './testing.ts';
import type { Criteria, Movie, PickLimits } from './types.ts';
import { wrongReasons } from './wrong.ts';

const movie = movieMaker({ runtime: 100, year: 2024 });
const NOW = Date.parse('2026-10-08T20:00:00Z');
const long = (...minutes: (number | null)[]) => minutes.map((runtime) => movie({ runtime }));
const from = (...years: (number | null)[]) => years.map((year) => movie({ year }));
/** What saying each reason would set, when `left` picks would be left. */
const wrong = (passed: Movie[], c: Criteria = {}, left: (limits: PickLimits) => number = () => 9) =>
  Object.fromEntries(wrongReasons(passed, c, left).map((r) => [r.id, r.limits]));

describe('wrongReasons', () => {
  it('has nothing to say of short, light and recent picks', () => {
    expect(wrong([])).toEqual({});
    expect(wrong([movie({ year: 2024, moods: { light: 3 } })], {}, ({ from }) => (from ? 0 : 9))).toEqual({});
  });

  it('takes the mildest length that leaves out half of them, or else any', () => {
    expect(wrong(long(150, 140, 100)).long).toEqual({ under: 'standard' });
    expect(wrong(long(150, 120, 110)).long).toEqual({ under: 'quick' });
    expect(wrong(long(150, 100, 95)).long).toEqual({ under: 'standard' });
    expect(wrong(long(135, 105)).long).toEqual({ under: 'quick' });
    expect(wrong(long(105, 90, null)).long).toBeUndefined();
  });

  it('goes by decade for the year', () => {
    expect(wrong(from(1994, 1999, 1972)).old).toEqual({ from: 2000 });
    expect(wrong(from(1994, 1972)).old).toEqual({ from: 1980 });
    expect(wrong(from(1994, 2012, 2013, 2014)).old).toEqual({ from: 2020 });
    expect(wrong(from(2000)).old).toEqual({ from: 2010 });
    expect(wrong(from(null)).old).toBeUndefined();
  });

  it('says too heavy once one of them was, unless they asked for something dark', () => {
    const passed = [movie({ moods: { dark: 2 } }), movie(), movie()];
    expect(wrong(passed).heavy).toEqual({ heavy: 'no' });
    expect(wrong(passed, { mood: 'edge' }).heavy).toEqual({ heavy: 'no' });
    expect(wrong(passed, { mood: 'dark' }).heavy).toBeUndefined();
    expect(wrong([movie()]).heavy).toBeUndefined();
  });

  it("doesn't say a saga's start is too long", () => {
    expect(wrong(long(150), { time: 'saga' })).not.toHaveProperty('long');
    expect(wrong(from(1972), { time: 'saga' }).old).toEqual({ from: 1980 });
  });

  it('only offers what leaves three others, and a milder limit when the first leaves too few', () => {
    expect(wrong(long(150), {}, () => 3).long).toEqual({ under: 'standard' });
    expect(wrong(long(150), {}, () => 2)).toEqual({});
    // Half of them are from after 2020, where next to nothing is left.
    const passed = from(1994, 2021, 2022);
    expect(wrong(passed, {}, (l) => (l.from! > 2000 ? 1 : 5)).old).toEqual({ from: 2000 });
  });

  it('keeps the order: long, heavy, old', () => {
    const passed = [movie({ runtime: 150, year: 1972, moods: { dark: 3 } })];
    expect(wrongReasons(passed, {}, () => 9).map((r) => r.id)).toEqual(['long', 'heavy', 'old']);
  });
});

describe('fitsLimits', () => {
  it('counts Dark & Heavy as heavy, and Moving unless it has a lighter side', () => {
    const heavy = (moods: Record<string, number>) => isHeavy(movie({ moods }));
    expect([heavy({ dark: 2 }), heavy({ dark: 2, light: 2 }), heavy({ moving: 2 })]).toEqual([true, true, true]);
    expect([heavy({}), heavy({ edge: 4 })]).toEqual([false, false]);
    expect([heavy({ moving: 4, light: 2 }), heavy({ moving: 4, 'feel-good': 2 })]).toEqual([false, false]);
  });

  it('gives an unknown length or year the benefit of the doubt', () => {
    const unknown = movie({ runtime: null, year: null });
    expect(fitsLimits(unknown, { under: 'quick', heavy: 'no', from: 2020 })).toBe(true);
    const old = movie({ year: 1999 });
    expect([2000, 1999, null].map((from) => fitsLimits(old, { from }))).toEqual([false, true, true]);
  });
});

describe('picks after saying what was wrong', () => {
  const opts = { now: NOW, seed: 'test' };
  const titles = (movies: Movie[], c: Criteria) => rankMovies(movies, c, [], opts).map((r) => r.movie.title).sort();

  it('leave it out, also of the close matches', () => {
    const library = [
      movie({ title: 'Exact', themes: { heist: 6 } }),
      movie({ title: 'Exact, long', themes: { heist: 6 }, runtime: 160 }),
      movie({ title: 'Close' }),
      movie({ title: 'Close, long', runtime: 140 }),
      movie({ title: 'Close, dark', moods: { dark: 4 } }),
      movie({ title: 'Close, old', year: 1980 }),
    ];
    const c = { genre: 'Action', theme: 'heist' };
    expect(titles(library, c)).toHaveLength(6);
    expect(titles(library, { ...c, under: 'standard', heavy: 'no', from: 2000 })).toEqual(['Close', 'Exact']);
  });

  it('say how short they are', () => {
    const [pick] = rankMovies([movie({ runtime: 95 })], { under: 'quick' }, [], opts);
    expect(pick!.reasons.map((r) => r.label)).toContain('Only 1h 35m');
  });

  it("bring in a saga's first part only when that fits too, and its sequel does", () => {
    const saga = (part: number) => ({ id: 7, title: 'Saga', part, parts: 2 });
    const picks = (first: Partial<Movie>, second: Partial<Movie>) => {
      const one = movie({ title: 'One', saga: saga(1), ...first } as Movie);
      const two = movie({ title: 'Two', saga: saga(2), themes: { heist: 6 }, ...second } as Movie);
      const sagas = sagaState([one, two], new Set());
      return rankMovies([one], { theme: 'heist', under: 'quick' }, [], { ...opts, sagas })
        .filter((r) => r.tier === 0)
        .map((r) => r.movie.title);
    };
    expect(picks({}, {})).toEqual(['One']);
    expect(picks({ runtime: 150 }, {})).toEqual([]);
    expect(picks({}, { runtime: 150 })).toEqual([]);
  });

  it('are still a draw after "Surprise me"', () => {
    expect(isSurprise({ under: 'quick', heavy: 'no', from: 2000 })).toBe(true);
  });
});
