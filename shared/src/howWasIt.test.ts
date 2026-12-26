import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toAsk, viewings, type Viewer } from './howWasIt.ts';
import { DAY, movieMaker } from './testing.ts';
import type { FeedbackEvent, FeedbackKind, MediaServer, Movie } from './types.ts';

const movie = movieMaker({ runtime: 120 });

// 9 pm in UTC, so the 4 am turnover is well away from every time below unless a test says otherwise.
const NOW = Date.parse('2026-10-08T21:00:00Z');
const HOUR = DAY / 24;

beforeEach(() => vi.stubEnv('TZ', 'UTC'));
afterEach(() => vi.unstubAllEnvs());

const did = (m: Movie, kind: FeedbackKind, ago: number, extra: Partial<FeedbackEvent> = {}): FeedbackEvent => ({
  movieId: m.id,
  kind,
  createdAt: NOW - ago,
  ...extra,
});
const watch = (m: Movie, ago: number) => ({ movieId: m.id, viewedAt: NOW - ago });
const viewer = (profileId: number, watched: Viewer['watched'], feedback: FeedbackEvent[] = []): Viewer => ({
  profileId,
  watched,
  feedback,
});
/** Whom it asks about what, and how many evenings ago that was. */
const asked = (viewers: Viewer[], movies: Movie[], server: MediaServer | null = 'plex', now = NOW) =>
  toAsk(viewers, movies, { now, server }).map((q) => [q.profileId, q.movie.title, q.daysAgo]);

describe('toAsk', () => {
  const heat = movie({ title: 'Heat' });
  const up = movie({ title: 'Up' });
  const coco = movie({ title: 'Coco' });
  const jaws = movie({ title: 'Jaws' });
  const library = [heat, up, coco, jaws];

  it('asks about the last three movies watched in the last two weeks, the latest first', () => {
    const watched = [watch(heat, 3 * DAY), watch(jaws, DAY), watch(up, 13 * DAY), watch(coco, 5 * DAY)];
    expect(asked([viewer(1, watched)], library)).toEqual([[1, 'Jaws', 1], [1, 'Heat', 3], [1, 'Coco', 5]]);
    expect(asked([viewer(1, [watch(up, 13 * DAY), watch(coco, 14 * DAY)])], library)).toEqual([[1, 'Up', 13]]);
  });

  it("doesn't move on to older movies once those are answered, so it never turns into a survey", () => {
    const watched = [watch(jaws, DAY), watch(heat, 3 * DAY), watch(coco, 5 * DAY), watch(up, 6 * DAY)];
    const replies = [did(jaws, 'loved', HOUR), did(heat, 'disliked', HOUR), did(coco, 'dismissed', HOUR)];
    expect(asked([viewer(1, watched, replies)], library)).toEqual([]);
    expect(asked([viewer(1, watched, replies.slice(1))], library)).toEqual([[1, 'Jaws', 1]]);
  });

  it('counts a movie that ended after midnight as watched the evening before', () => {
    const ended = Date.parse('2026-10-08T00:40:00Z');
    const at = (now: string) =>
      asked([viewer(1, [{ movieId: heat.id, viewedAt: ended }])], library, 'plex', Date.parse(now));
    expect(at('2026-10-08T01:40:00Z')).toEqual([[1, 'Heat', 0]]);
    expect(at('2026-10-08T10:00:00Z')).toEqual([[1, 'Heat', 1]]);
  });

  it('leaves out movies with a Never, and those that only have a "Seen it"', () => {
    const feedback = [did(heat, 'never', HOUR), did(up, 'seen', HOUR), did(coco, 'seen', HOUR, { serverSynced: true })];
    // Coco's watch is the mark's own copy on the media server.
    expect(asked([viewer(1, [watch(heat, DAY), watch(coco, HOUR)], feedback)], library)).toEqual([]);
  });

  it('leaves out movies they may not all see, or that left the library', () => {
    expect(asked([viewer(1, [watch(heat, DAY), watch(up, DAY)])], [up])).toEqual([[1, 'Up', 1]]);
  });

  it("asks about a movie they watched along on someone else's account, once it's marked for them", () => {
    const started = did(heat, 'accepted', 27 * HOUR);
    expect(asked([viewer(2, [], [started])], library)).toEqual([]);
    // Nor for a "Seen it" from before, which says nothing of last night.
    expect(asked([viewer(2, [], [did(heat, 'seen', 28 * HOUR), started])], library)).toEqual([]);
    // Nor for a tick in "Which have you seen?", which doesn't say it was last night.
    expect(asked([viewer(2, [], [started, did(heat, 'seen', HOUR, { longAgo: true })])], library)).toEqual([]);
    // Marked "Seen it" two hours later, and Plex says so with that date.
    const marked = [started, did(heat, 'seen', 25 * HOUR, { serverSynced: true })];
    expect(asked([viewer(2, [watch(heat, 25 * HOUR)], marked)], library)).toEqual([[2, 'Heat', 1]]);
  });

  it("doesn't count a play they gave up on a month before saying they've seen it", () => {
    expect(asked([viewer(1, [], [did(heat, 'accepted', 30 * DAY), did(heat, 'seen', HOUR)])], library)).toEqual([]);
  });

  it('asks without a media server once a movie they said they were watching should be over', () => {
    const at = (ago: number, ...more: FeedbackEvent[]) =>
      asked([viewer(1, [], [did(heat, 'accepted', ago), ...more])], library, null);
    expect(at(1.9 * HOUR)).toEqual([]);
    expect(at(2 * HOUR)).toEqual([[1, 'Heat', 0]]);
    // "Seen it" right after starting, to keep it out of the picks, doesn't mean it's over.
    expect(at(HOUR, did(heat, 'seen', HOUR - 5000))).toEqual([]);
    // A movie Radarr has no length for counts as an hour and a half.
    const short = movie({ title: 'Short', runtime: null });
    const ask = (ago: number) => asked([viewer(1, [], [did(short, 'accepted', ago)])], [short], null);
    expect([ask(1.4 * HOUR), ask(1.5 * HOUR)]).toEqual([[], [[1, 'Short', 0]]]);
  });

  it('asks each of a group in turn, only about movies they all watched lately', () => {
    const alex = viewer(1, [watch(heat, DAY), watch(up, 2 * DAY), watch(jaws, 3 * DAY)]);
    const sam = viewer(2, [watch(heat, DAY), watch(jaws, 5 * DAY), watch(coco, HOUR)]);
    expect(asked([alex, sam], library)).toEqual([[1, 'Heat', 1], [2, 'Heat', 1], [1, 'Jaws', 3], [2, 'Jaws', 5]]);
    expect(asked([sam, alex], library)[0]).toEqual([2, 'Heat', 1]);
    // Whoever has said already isn't asked again.
    const answered = { ...alex, feedback: [did(heat, 'fine', HOUR), did(jaws, 'dismissed', HOUR)] };
    expect(asked([answered, sam], library)).toEqual([[2, 'Heat', 1], [2, 'Jaws', 5]]);
  });
});

describe('viewings', () => {
  const heat = movie({ title: 'Heat' });
  const up = movie({ title: 'Up' });
  const known = (v: Viewer, server: MediaServer | null) =>
    viewings(v, new Map([heat, up].map((m) => [m.id, m])), NOW, server).map((w) => [w.movieId, (NOW - w.at) / HOUR, w.onServer]);

  it("are the media server's, without its copies of marks, and every movie started and finished without one", () => {
    const watched = [watch(heat, 5 * HOUR), watch(up, 30 * HOUR), { movieId: up.id, viewedAt: null }];
    const feedback = [did(up, 'seen', 30 * HOUR, { serverSynced: true })];
    expect(known(viewer(1, watched, feedback), 'plex')).toEqual([[heat.id, 5, true]]);
    const started = [90 * 24, 60 * 24, 1].map((hours) => did(heat, 'accepted', hours * HOUR));
    // The one an hour ago isn't over.
    expect(known(viewer(1, [], started), null)).toEqual([[heat.id, 2160, false], [heat.id, 1440, false]]);
    expect(known(viewer(1, [], started), 'plex')).toEqual([]);
  });

  it('take a "Seen it" for the last one started before it, with when it was marked', () => {
    const started = [100, 80, 50, 20].map((hours) => did(heat, 'accepted', hours * HOUR));
    const marks = [did(heat, 'seen', 78 * HOUR), did(heat, 'seen', 77 * HOUR), did(up, 'seen', 45 * HOUR), did(heat, 'seen', 18 * HOUR)];
    const v = viewer(1, [], [...started, ...marks]);
    expect(known(v, 'jellyfin')).toEqual([[heat.id, 80, false], [heat.id, 20, false]]);
    const found = viewings(v, new Map([[heat.id, heat]]), NOW, 'jellyfin');
    expect(found.map((w) => (NOW - w.markedAt!) / HOUR)).toEqual([78, 18]);
  });
});
