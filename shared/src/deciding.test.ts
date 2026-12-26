import { describe, expect, it } from 'vitest';
import { allThrough, closestMovies, everyonesPick } from './deciding.ts';

/** Someone's swipes, written as the ids they like and those they don't. */
const swipes = (likes: number[], passes: number[] = []) =>
  new Map([...likes.map((id) => [id, true] as const), ...passes.map((id) => [id, false] as const)]);

const MOVIES = [10, 20, 30];

describe('everyonesPick', () => {
  it('is the movie everyone likes', () => {
    expect(everyonesPick(MOVIES, [swipes([20], [10]), swipes([10, 20])])).toBe(20);
    expect(everyonesPick(MOVIES, [swipes([20], [10]), swipes([10, 20]), swipes([20])])).toBe(20);
  });

  it('is none while someone passed on it, or has yet to swipe it', () => {
    expect(everyonesPick(MOVIES, [swipes([10]), swipes([], [10])])).toBeNull();
    expect(everyonesPick(MOVIES, [swipes([10]), swipes([])])).toBeNull();
    expect(everyonesPick(MOVIES, [])).toBeNull();
  });

  it('is the better ranked one of two', () => {
    expect(everyonesPick(MOVIES, [swipes([30, 20]), swipes([30, 20])])).toBe(20);
  });
});

describe('allThrough', () => {
  it('waits for everyone to swipe every movie, whatever they said', () => {
    const done = swipes([10], [20, 30]);
    expect(allThrough(MOVIES, [done, swipes([20, 30], [10])])).toBe(true);
    expect(allThrough(MOVIES, [done, swipes([], [10, 20])])).toBe(false);
  });

  it("doesn't mind swipes from the movies before", () => {
    expect(allThrough(MOVIES, [swipes([1, 2, 3], [10, 20, 30])])).toBe(true);
    expect(allThrough(MOVIES, [swipes([1, 2, 3])])).toBe(false);
  });
});

describe('closestMovies', () => {
  it('puts the most liked first, then as they rank, and says who liked each', () => {
    const people = [
      { id: 1, swipes: swipes([10, 30], [20]) },
      { id: 2, swipes: swipes([20, 30], [10]) },
      { id: 3, swipes: swipes([], [10, 20, 30]) },
    ];
    expect(closestMovies(MOVIES, people)).toEqual([
      { movieId: 30, likedBy: [1, 2] },
      { movieId: 10, likedBy: [1] },
      { movieId: 20, likedBy: [2] },
    ]);
  });

  it('leaves out what nobody liked', () => {
    expect(closestMovies(MOVIES, [{ id: 1, swipes: swipes([20], [10]) }])).toEqual([{ movieId: 20, likedBy: [1] }]);
    expect(closestMovies(MOVIES, [{ id: 1, swipes: swipes([], MOVIES) }])).toEqual([]);
  });
});
