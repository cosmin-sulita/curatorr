import { afterEach, describe, expect, it } from 'vitest';
import type { StoredMovie } from '../store.ts';
import { silentLog, storedMovieMaker, tempStore } from '../testing.ts';
import { diaryMovie, keepDiaries, keepDiary, takeBack, watchedAlong } from './diary.ts';
import { saveFeedback, undoFeedback } from './marks.ts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** An evening, so nothing below is near the 4 am turnover. */
const NOW = new Date(2026, 9, 20, 21).getTime();
const movie = storedMovieMaker({ plexRatingKey: '1' });
const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

/** Alex, whose history was read, with or without a media server, and four movies. */
function home({ plex = true } = {}) {
  const { store, close } = tempStore('diary', { demo: false });
  closers.push(close);
  const [heat, up, coco, jaws] = ['Heat', 'Up', 'Coco', 'Jaws'].map((title, i) => movie({ title, tmdbId: 900 + i })) as [
    StoredMovie, StoredMovie, StoredMovie, StoredMovie,
  ];
  store.replaceMovies([heat, up, coco, jaws], NOW);
  if (plex) store.update('plex', { adminToken: 'token', machineId: 'machine', serverUrl: 'http://127.0.0.1:9' });
  const alex = store.createLocalProfile('Alex');
  /** What the media server says was watched, and how many hours ago. */
  const history = (...watched: [StoredMovie, number][]) =>
    store.replaceWatched(alex, watched.map(([m, ago]) => ({ movieId: m.id, viewedAt: NOW - ago * HOUR })), NOW);
  const keep = (opts: Parameters<typeof keepDiary>[2] = {}) => keepDiary(store, { id: alex }, { now: NOW, ...opts });
  /** Each viewing in the diary, as its movie and hours ago, the last one first. */
  const diary = (id = alex) =>
    store.diary(id).sort((a, b) => b.at - a.at).map((e) => [e.movie.title, (NOW - e.at) / HOUR]);
  return { store, alex, heat, up, coco, jaws, history, keep, diary };
}

describe('the diary', () => {
  it('keeps what the media server shows once, however often it is read', () => {
    const { store, alex, heat, up, history, keep, diary } = home();
    history([heat, 5], [up, 400 * 24]);
    keep();
    keep();
    expect(diary()).toEqual([['Heat', 5], ['Up', 9600]]);
    expect(store.diaryDates(alex).map((e) => e.onServer)).toEqual([true, true]);
  });

  it('keeps every time a movie was watched, while the media server only knows the last', () => {
    const { heat, history, keep, diary } = home();
    history([heat, 50 * 24]);
    keep();
    history([heat, 2]);
    keep();
    expect(diary()).toEqual([['Heat', 2], ['Heat', 1200]]);
    // Read again, or told apart by a few hours, it's the same viewing.
    history([heat, 13]);
    keep();
    expect(diary()).toHaveLength(2);
  });

  it('begins with the first read of the history, and keeps that date', () => {
    const { store, alex, keep } = home();
    const since = () => store.profileRow(alex)!.diary_since;
    keep();
    expect(since()).toBeNull();
    store.replaceWatched(alex, [], NOW);
    keep();
    keep({ now: NOW + DAY });
    expect(since()).toBe(NOW);
    // Without a media server there's none to read.
    const alone = home({ plex: false });
    alone.keep();
    expect(alone.store.profileRow(alone.alex)!.diary_since).toBe(NOW);
  });

  it('keeps a movie that leaves the library, as it was, and its number when Radarr is rebuilt', () => {
    const { store, heat, up, history, keep, diary } = home();
    store.replaceMovies(
      [{ ...heat, runtime: 170, certification: 'R', moods: { edge: 0.8, dark: 0 }, posterUrl: 'https://image.tmdb.org/heat' }, up],
      NOW,
    );
    history([heat, 5], [up, 30]);
    keep();
    // Up is number 1 now, and Heat is gone.
    store.replaceMovies([{ ...up, id: heat.id }], NOW);
    keep();
    expect(diary()).toEqual([['Heat', 5], ['Up', 30]]);
    expect(store.diary(1).find((e) => e.tmdbId === 900)!.movie).toEqual({
      title: 'Heat', year: 2000, runtime: 170, certification: 'R', genres: ['Action'], moods: ['edge'],
      posterUrl: 'https://image.tmdb.org/heat',
    });
  });

  it("doesn't keep the address of a picture that only Radarr has, which another movie may get", () => {
    expect(diaryMovie(movie({ posterUrl: '/api/image/7/poster' })).posterUrl).toBeNull();
    expect(diaryMovie(movie({ posterUrl: '/api/demo/art/7/poster.svg' })).posterUrl).toBe('/api/demo/art/7/poster.svg');
  });

  it('lets go of a movie marked unwatched on the media server within two weeks, not later', () => {
    const { heat, up, coco, history, keep, diary } = home();
    history([heat, 13 * 24], [up, 14 * 24], [coco, 5]);
    keep();
    // Gone from the history without the server saying so: its file is being replaced, say.
    history();
    keep();
    expect(diary()).toHaveLength(3);
    keep({ unwatched: [heat.id, up.id] });
    expect(diary()).toEqual([['Coco', 5], ['Up', 336]]);
  });

  it('leaves out "Seen it" marks, their copy on the media server, and ticks', async () => {
    const { store, alex, heat, up, coco, history, keep, diary } = home();
    store.addFeedback(alex, heat.id, 'seen', NOW - HOUR);
    store.addFeedback(alex, up.id, 'seen', NOW - HOUR, true);
    store.setFeedbackSynced(store.addFeedback(alex, coco.id, 'seen', NOW - 3 * HOUR));
    history([coco, 3]);
    keep();
    expect(diary()).toEqual([]);
  });

  it("takes a mark's copy out again when it was read before Curatorr knew the server had taken the mark", () => {
    const { store, alex, heat, history, keep, diary } = home();
    const mark = store.addFeedback(alex, heat.id, 'seen', NOW - HOUR);
    history([heat, 1]);
    keep();
    expect(diary()).toHaveLength(1);
    store.setFeedbackSynced(mark);
    keep();
    expect(diary()).toEqual([]);
  });

  it('knows a movie started in Curatorr by the "Seen it" that followed, within two days', () => {
    const { store, alex, heat, up, coco, keep, diary } = home();
    for (const m of [heat, up, coco]) store.addFeedback(alex, m.id, 'accepted', NOW - 80 * HOUR);
    store.addFeedback(alex, heat.id, 'seen', NOW - 78 * HOUR);
    // They gave up on it, and saw it later or years ago.
    store.addFeedback(alex, up.id, 'seen', NOW - 20 * HOUR);
    keep();
    expect(diary()).toEqual([['Heat', 80]]);
  });

  it('counts every movie started in Curatorr without a media server, once it should be over', () => {
    const { store, alex, heat, keep, diary } = home({ plex: false });
    for (const ago of [60 * 24, 49, 48, 1]) store.addFeedback(alex, heat.id, 'accepted', NOW - ago * HOUR);
    keep();
    // Tapped twice the same evening, it's one viewing.
    expect(diary()).toEqual([['Heat', 49], ['Heat', 1440]]);
    keepDiaries(store, NOW + 2 * HOUR);
    expect(diary()).toHaveLength(3);
  });

  it("keeps the diary of someone hidden from Who's watching too, for when they're back", () => {
    const { store, alex, heat, diary } = home({ plex: false });
    store.setProfileHidden(alex, true);
    store.addFeedback(alex, heat.id, 'accepted', NOW - 5 * HOUR);
    keepDiaries(store, NOW);
    expect(diary()).toEqual([['Heat', 5]]);
  });

  it('writes down who watched along once, and takes that back within two weeks', () => {
    const { store, alex, heat, history, keep, diary } = home();
    watchedAlong(store, alex, heat, NOW - 20 * DAY);
    watchedAlong(store, alex, heat, NOW - 5 * HOUR);
    watchedAlong(store, alex, heat, NOW - 4 * HOUR);
    expect(diary()).toEqual([['Heat', 5], ['Heat', 480]]);
    // Their own account doesn't show it, which says nothing.
    keep({ unwatched: [heat.id] });
    expect(diary()).toHaveLength(2);
    takeBack(store, alex, heat.tmdbId, NOW);
    expect(diary()).toEqual([['Heat', 480]]);
    // What the media server shows stays.
    history([heat, 5]);
    keep();
    takeBack(store, alex, heat.tmdbId, NOW);
    expect(diary()).toHaveLength(2);
  });

  it('follows Undo, of a movie they said they were watching and of the "Seen it" after it', async () => {
    const now = Date.now();
    const back = async (h: ReturnType<typeof home>, id: number, opts = {}) => {
      const row = h.store.profileRow(h.alex)!;
      await undoFeedback(h.store, row, h.store.feedbackEntryOf([h.alex], id)!, silentLog, opts);
    };
    const alone = home({ plex: false });
    const watching = alone.store.addFeedback(alone.alex, alone.up.id, 'accepted', now - 5 * HOUR);
    alone.store.addFeedback(alone.alex, alone.heat.id, 'accepted', now - 5 * HOUR);
    alone.keep({ now });
    expect(alone.store.diary(alone.alex)).toHaveLength(2);
    await back(alone, watching);
    alone.keep({ now });
    expect(alone.store.diary(alone.alex).map((e) => e.movie.title)).toEqual(['Heat']);

    const h = home();
    h.store.addFeedback(h.alex, h.heat.id, 'accepted', now - 5 * HOUR);
    const seen = h.store.addFeedback(h.alex, h.heat.id, 'seen', now - 3 * HOUR);
    const tick = h.store.addFeedback(h.alex, h.heat.id, 'seen', now - 2 * HOUR, true);
    h.keep({ now });
    // A tick in "Which have you seen?" has nothing to do with it, nor has another mark.
    await back(h, tick);
    await back(h, h.store.addFeedback(h.alex, h.heat.id, 'later', now));
    expect(h.store.diary(h.alex)).toHaveLength(1);
    await back(h, seen, { all: true });
    h.keep({ now });
    expect(h.store.diary(h.alex)).toEqual([]);
  });

  it("stays when the media server doesn't answer an Undo", async () => {
    const h = home();
    const now = Date.now();
    h.store.addFeedback(h.alex, h.heat.id, 'accepted', now - 5 * HOUR);
    h.store.setProfileTokens(h.alex, 'alex-user', 'alex-token');
    const row = h.store.profileRow(h.alex)!;
    const seen = h.store.addFeedback(h.alex, h.heat.id, 'seen', now - 3 * HOUR);
    h.store.setFeedbackSynced(seen);
    h.keep({ now });
    expect(await undoFeedback(h.store, row, h.store.feedbackEntryOf([h.alex], seen)!, silentLog)).toBe('failed');
    expect(h.store.diary(h.alex)).toHaveLength(1);
  });

  it('goes to whoever connects a media server, and away with its profile', async () => {
    const { store, alex, heat, history, keep, diary } = home({ plex: false });
    await saveFeedback(store, [store.profileRow(alex)!], heat, 'accepted', silentLog, NOW - 5 * HOUR);
    history([heat, 30 * 24]);
    keep();
    const owner = store.upsertPlexProfile({
      plexUserId: 1, name: 'Owner', avatarUrl: null, isAdmin: true, restrictionProfile: null, pinProtected: false,
    });
    store.handOverLocalProfile(owner);
    expect(diary(owner)).toEqual([['Heat', 5], ['Heat', 720]]);
    store.keepOnlyProfiles('jellyfin_user_id', []);
    expect(store.diary(owner)).toEqual([]);
  });
});
