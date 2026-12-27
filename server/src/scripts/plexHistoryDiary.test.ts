import type { DiaryEntry } from '@curatorr/shared';
import { describe, expect, it } from 'vitest';
import { toPlexItem, type PlexPlay } from '../integrations/plex.ts';
import { storedMovieMaker } from '../testing.ts';
import { identifier, missingFrom } from './plexHistoryDiary.ts';

const HOUR = 60 * 60 * 1000;
const EVENING = new Date(2026, 5, 10, 21).getTime();

const play = (title: string, releaseYear: number | null, fields: Partial<PlexPlay> = {}): PlexPlay => ({
  id: title,
  type: 'movie',
  ratingKey: null,
  sectionKey: '1',
  title,
  releaseYear,
  accountId: 1,
  at: EVENING,
  ...fields,
});

const movie = storedMovieMaker();
const heat = movie({ title: 'Heat', year: 1995, tmdbId: 949 });
const amelie = movie({ title: 'Amélie', year: 2001, tmdbId: 194 });
const items = [
  toPlexItem({ ratingKey: '1', title: 'Heat', year: 1995, Guid: [{ id: 'tmdb://949' }] }),
  toPlexItem({ ratingKey: '2', title: 'Alien', year: 1979, Guid: [{ id: 'tmdb://348' }] }),
];
const identify = identifier(items, [heat, amelie]);

describe('which movie a play was', () => {
  it("goes by Plex's item, whatever the play calls it", () => {
    expect(identify(play('Heat (Director’s cut)', null, { ratingKey: '1' }))).toMatchObject({ where: 'library', movie: heat });
  });

  it('goes by title and year for an item that has another number now, or left Plex', () => {
    expect(identify(play('Heat', 1995, { ratingKey: '77' }))).toMatchObject({ where: 'library', entry: { tmdbId: 949 } });
    expect(identify(play('Amelie', 2002))).toMatchObject({ where: 'library', entry: { tmdbId: 194 } });
    // Another movie of the same name.
    expect(identify(play('Heat', 1986)).where).toBe('gone');
    expect(identify(play('Heat', null)).where).toBe('gone');
  });

  it('knows a movie Plex still has after it left Radarr', () => {
    expect(identify(play('Alien', 1979, { ratingKey: '2' }))).toMatchObject({ where: 'plex', entry: { tmdbId: 348 } });
  });

  it('counts a movie nobody has any more as one movie, however often it was played', () => {
    const [first, second, other] = [play('Gone Girl', 2014), play('Gone Girl', 2014), play('Gone', 2012)].map(identify);
    expect(first!.entry.tmdbId).toBeLessThan(0);
    expect(second!.entry.tmdbId).toBe(first!.entry.tmdbId);
    expect(other!.entry.tmdbId).not.toBe(first!.entry.tmdbId);
  });
});

describe('what the diary would gain', () => {
  const entry = (tmdbId: number, title: string, at: number): DiaryEntry => ({
    tmdbId,
    at,
    movie: { title, year: null, runtime: null, certification: null, genres: [], moods: [], posterUrl: null },
  });
  const gained = (diary: DiaryEntry[], ...plays: PlexPlay[]) =>
    missingFrom(diary, plays.map(identify)).map((p) => `${p.entry.movie.title} ${(p.entry.at - EVENING) / HOUR}`);

  it('is an earlier viewing, not the one it has', () => {
    const diary = [entry(949, 'Heat', EVENING + 3 * HOUR)];
    expect(gained(diary, play('Heat', 1995), play('Heat', 1995, { at: EVENING - 480 * HOUR }))).toEqual(['Heat -480']);
  });

  it('is one viewing for a movie played twice the same evening', () => {
    expect(gained([], play('Heat', 1995), play('Heat', 1995, { at: EVENING - 2 * HOUR }))).toEqual(['Heat 0']);
  });

  it("isn't a movie that has left since the diary wrote it down", () => {
    expect(gained([entry(210577, 'Gone Girl', EVENING)], play('Gone Girl', 2014))).toEqual([]);
  });
});
