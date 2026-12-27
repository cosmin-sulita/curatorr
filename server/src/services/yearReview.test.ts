import { afterEach, describe, expect, it } from 'vitest';
import type { Store, StoredMovie } from '../store.ts';
import { storedMovieMaker, tempStore } from '../testing.ts';
import { diaryMovie } from './diary.ts';
import { offersYearReview, yearReviewFor } from './yearReview.ts';

const HOUR = 60 * 60 * 1000;
/** Nine in the evening, local time. */
const at = (year: number, month: number, day: number) => new Date(year, month - 1, day, 21).getTime();
const NOW = at(2026, 12, 27);
const movie = storedMovieMaker();
const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

const write = (store: Store, id: number, m: StoredMovie, when: number) =>
  store.addToDiary(id, { tmdbId: m.tmdbId!, at: when, movie: diaryMovie(m) }, true);

/** Alex and Sam, and Kids who may see G and PG, with six movies Alex watched on the first days of May 2026. */
function home() {
  const { store, close } = tempStore('year-review', { demo: false });
  closers.push(close);
  const ratings = ['PG', 'G', 'PG', 'R', 'PG', 'PG'];
  const movies = ratings.map((certification, i) =>
    movie({ title: `M${i + 1}`, tmdbId: 101 + i, certification, moods: { light: 1 }, posterUrl: `/m${i + 1}.jpg` }),
  );
  store.replaceMovies(movies, NOW);
  const row = (name: string, opts = {}) => store.profileRow(store.createLocalProfile(name, opts))!;
  const [alex, sam, kids] = [row('Alex', { admin: true }), row('Sam'), row('Kids', { restriction: 'older_kid' })];
  const may = (id: number, days: number[]) => days.forEach((d) => write(store, id, movies[d - 1]!, at(2026, 5, d)));
  may(alex.id, [1, 2, 3, 4, 5, 6]);
  const titles = (id: number) =>
    yearReviewFor(store, store.profileRow(id)!, undefined, NOW).review?.months.flatMap((m) => m.movies.map((x) => x.title));
  return { store, movies, alex, sam, kids, may, titles };
}

describe('the year in review', () => {
  it('is of the latest year with enough movies, or of the one asked for', () => {
    const { store, movies, alex, sam } = home();
    for (const m of movies.slice(1)) write(store, alex.id, m, at(2025, 2, 1 + m.id));
    const years = [{ year: 2026, movies: 6 }, { year: 2025, movies: 5 }];
    const review = (year?: number) => {
      const res = yearReviewFor(store, alex, year, NOW);
      expect(res.years).toEqual(years);
      return res.review && [res.review.year, res.review.movies, res.review.soFar];
    };
    expect(review()).toEqual([2026, 6, true]);
    expect(review(2025)).toEqual([2025, 5, false]);
    expect(review(2024)).toBeNull();
    expect(yearReviewFor(store, sam, undefined, NOW)).toEqual({ years: [], review: null });
  });

  it('brings everyone’s diary up to date first, so it knows who was watching the last movie too', () => {
    const { store, movies, alex, sam } = home();
    for (const p of [alex, sam]) store.addFeedback(p.id, movies[0]!.id, 'accepted', NOW - 5 * HOUR);
    const { review } = yearReviewFor(store, alex, 2026, NOW);
    expect(review!.months.map((m) => m.month)).toEqual([4, 11]);
    expect(review!.together).toEqual([
      { profile: { id: sam.id, name: 'Sam', avatarUrl: null }, movies: 1, posters: ['/m1.jpg'] },
    ]);
  });

  it("names whoever watched along, except someone hidden from Who's watching, and nothing they watched alone", () => {
    const { store, movies, alex, sam, kids, may } = home();
    may(sam.id, [1, 2]);
    may(kids.id, [3]);
    write(store, sam.id, movie({ title: 'Secret', tmdbId: 777, posterUrl: '/secret.jpg' }), at(2026, 5, 4));
    write(store, sam.id, movies[4]!, at(2026, 6, 5));
    const answer = () => yearReviewFor(store, alex, 2026, NOW);
    expect(answer().review!.together.map((t) => [t.profile.name, t.movies, t.posters])).toEqual([
      ['Sam', 2, ['/m2.jpg', '/m1.jpg']],
      ['Kids', 1, ['/m3.jpg']],
    ]);
    expect(JSON.stringify(answer())).not.toMatch(/secret/i);
    store.setProfileHidden(kids.id, true);
    expect(answer().review!.together.map((t) => t.profile.name)).toEqual(['Sam']);
  });

  it("leaves out what a profile's limits keep from it, also of movies that left", () => {
    const { store, movies, kids, may, titles } = home();
    may(kids.id, [1, 2, 3, 4, 5, 6]);
    expect(titles(kids.id)).toEqual(['M1', 'M2', 'M3', 'M5', 'M6']);
    // Nor its poster among those watched with Alex.
    expect(yearReviewFor(store, kids, 2026, NOW).review!.together.map((t) => [t.profile.name, t.movies, t.posters])).toEqual([
      ['Alex', 5, ['/m6.jpg', '/m5.jpg', '/m3.jpg']],
    ]);
    store.replaceMovies(movies.slice(0, 2), NOW);
    expect(titles(kids.id)).toEqual(['M1', 'M2', 'M3', 'M5', 'M6']);
    // Its certification changed since they watched it.
    store.replaceMovies([movies[0]!, { ...movies[1]!, certification: 'R' }], NOW);
    expect(titles(kids.id)).toBeUndefined();
  });

  it("shows someone without limits all they watched, also a movie the media server doesn't have right now", () => {
    const { store, sam, may, titles } = home();
    store.update('plex', { adminToken: 'token', machineId: 'machine', serverUrl: 'http://127.0.0.1:9' });
    store.replaceServerState(sam.id, { watched: [], available: [{ tmdbId: 101, imdbId: null }] }, NOW);
    may(sam.id, [1, 2, 3, 4, 5]);
    expect(titles(sam.id)).toHaveLength(5);
  });

  it('goes by the moods movies have now, and by those a movie that left had', () => {
    const { store, movies, alex } = home();
    const moods = () => yearReviewFor(store, alex, 2026, NOW).review!.moods.map((m) => [m.id, m.movies]);
    expect(moods()).toEqual([['light', 6]]);
    store.replaceMovies(movies.slice(0, 2).map((m) => ({ ...m, moods: { dark: 1 } })), NOW);
    expect(moods()).toEqual([['light', 4], ['dark', 2]]);
  });

  it('shows what they loved, in the library or gone, and not what others did', () => {
    const { store, movies, alex, sam } = home();
    store.saveReply(alex.id, movies[4]!.id, 'loved');
    store.saveReply(alex.id, movies[0]!.id, 'loved');
    store.saveReply(alex.id, movies[1]!.id, 'fine');
    store.saveReply(sam.id, movies[2]!.id, 'loved');
    const loved = () => yearReviewFor(store, alex, 2026, NOW).review!.loved.map((m) => m.title);
    expect(loved()).toEqual(['M1', 'M5']);
    store.replaceMovies(movies.slice(0, 4), NOW);
    expect(loved()).toEqual(['M1', 'M5']);
  });

  it("shows Radarr's own picture of a movie while it has the movie", () => {
    const { store, movies, alex } = home();
    const own = movies.map((m) => ({ ...m, posterUrl: `/api/image/${m.id}/poster` }));
    store.replaceMovies(own, NOW);
    const posters = () =>
      yearReviewFor(store, alex, 2026, NOW).review!.months.flatMap((m) => m.movies.map((x) => x.posterUrl)).slice(0, 2);
    expect(posters()).toEqual([own[0]!.posterUrl, own[1]!.posterUrl]);
    store.replaceMovies(own.slice(1), NOW);
    expect(posters()[1]).toBe(own[1]!.posterUrl);
    expect(posters()[0]).not.toBe(own[0]!.posterUrl);
  });

  it('says since when there is a diary', () => {
    const { store, alex } = home();
    const since = () => yearReviewFor(store, store.profileRow(alex.id)!, 2026, NOW).review!.diarySince;
    expect(since()).toBe(NOW);
    const older = home();
    older.store.startDiary(older.alex.id, at(2025, 12, 31));
    expect(yearReviewFor(older.store, older.alex, 2026, NOW).review!.diarySince).toBeNull();
  });
});

describe('the card at New Year', () => {
  it('comes to someone with enough movies in the year, picking alone, until they open it or close it', () => {
    const { store, alex, sam } = home();
    const offered = (names: string[], now = NOW) =>
      offersYearReview(store, names.map((n) => store.profileRows().find((p) => p.name === n)!), now);
    expect(offered(['Alex'])).toBe(2026);
    expect(offered(['Alex'], at(2027, 1, 31))).toBe(2026);
    expect(offered(['Alex'], at(2027, 2, 1))).toBeUndefined();
    expect(offered(['Alex'], at(2026, 12, 25))).toBeUndefined();
    expect(offered(['Sam'])).toBeUndefined();
    expect(offered(['Alex', 'Sam'])).toBeUndefined();
    // Last year's, opened in Settings, says nothing of this year's.
    store.setYearSeen(alex.id, 2025);
    expect(offered(['Alex'])).toBe(2026);
    store.setYearSeen(alex.id, 2026);
    store.setYearSeen(alex.id, 2025);
    store.setYearSeen(sam.id, 2025);
    expect(offered(['Alex'])).toBeUndefined();
    // In January they may have opened the new year already, whose first card leads to this one.
    store.setYearSeen(alex.id, 2027);
    expect(offered(['Alex'], at(2027, 1, 20))).toBeUndefined();
  });
});
