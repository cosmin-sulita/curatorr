import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FeedbackKind } from '@curatorr/shared';
import { transaction } from '../db.ts';
import type { ProfileRow, Store } from '../store.ts';
import { silentLog, storedMovieMaker, tempStore } from '../testing.ts';
import { overall, pruneFeedback, saveFeedback, takeOffWatchlist, undoFeedback } from './marks.ts';

const movie = storedMovieMaker();

describe('marks, without a media server', () => {
  let store: Store;
  let close: () => void;
  let a: ProfileRow;
  let b: ProfileRow;
  const up = movie({ title: 'Up' });

  beforeEach(() => {
    ({ store, close } = tempStore('marks'));
    store.replaceMovies([up], Date.now());
    a = store.profileRow(store.createLocalProfile('A', { admin: true }))!;
    b = store.profileRow(store.createLocalProfile('B'))!;
  });

  afterEach(() => close());

  /** Undoes one of A's rows, or with `all` restores the movie. */
  const undo = (id: number, opts?: { all: boolean }) =>
    undoFeedback(store, a, store.feedbackEntryOf([a.id], id)!, silentLog, opts);

  it('saves a row for each person at one moment, in their order, and tells nothing of a server for a skip', async () => {
    const res = await saveFeedback(store, [a, b], up, 'skipped', silentLog, 1_000);
    expect(res.server).toBeUndefined();
    expect(res.ids).toHaveLength(2);
    expect(store.feedback(a.id)).toEqual([expect.objectContaining({ movieId: up.id, kind: 'skipped', createdAt: 1_000 })]);
    expect(store.feedback(b.id)).toEqual([expect.objectContaining({ movieId: up.id, kind: 'skipped', createdAt: 1_000 })]);
  });

  it('says the server was skipped for a mark it would hear of', async () => {
    expect((await saveFeedback(store, [a], up, 'seen', silentLog)).server).toBe('skipped');
  });

  it("undoes a pick's event row by row, and a mark with those of its kind from the same evening", async () => {
    const [skip] = (await saveFeedback(store, [a], up, 'skipped', silentLog)).ids;
    await saveFeedback(store, [a], up, 'skipped', silentLog);
    expect(await undo(skip!)).toBeUndefined();
    expect(store.feedback(a.id).filter((e) => e.kind === 'skipped')).toHaveLength(1);

    const [never] = (await saveFeedback(store, [a], up, 'never', silentLog)).ids;
    await saveFeedback(store, [a], up, 'never', silentLog);
    expect(await undo(never!)).toBe('skipped');
    expect(store.feedback(a.id).filter((e) => e.kind === 'never')).toEqual([]);
  });

  it('leaves a mark from an evening before when undoing another, and restores a movie from all of them', async () => {
    const longAgo = Date.now() - 400 * 24 * 60 * 60 * 1000;
    const [first] = (await saveFeedback(store, [a], up, 'seen', silentLog, longAgo)).ids;
    const markedAgain = async () => (await saveFeedback(store, [a], up, 'seen', silentLog)).ids[0]!;
    await undo(await markedAgain());
    expect(store.feedback(a.id).map((e) => e.createdAt)).toEqual([longAgo]);
    await undo(await markedAgain(), { all: true });
    expect(store.feedback(a.id)).toEqual([]);
    expect(store.feedbackEntryOf([a.id], first!)).toBeUndefined();
  });

  it('undoes a "Seen it" without unticking the movie in "Which have you seen?" the same evening, and the other way', async () => {
    const tick = async () => (await saveFeedback(store, [a], up, 'seen', silentLog, Date.now(), { longAgo: true })).ids[0]!;
    const mark = async () => (await saveFeedback(store, [a], up, 'seen', silentLog)).ids[0]!;
    const left = () => store.feedback(a.id).map((e) => Boolean(e.longAgo));
    await tick();
    await undo(await mark());
    expect(left()).toEqual([true]);
    await mark();
    await undo(await tick());
    expect(left()).toEqual([false]);
    // Unticking takes back everything that says they've seen it.
    await undo(await tick(), { all: true });
    expect(left()).toEqual([]);
  });

  it('keeps one answer to "How was it?" for each person, the last, with the date of the first', async () => {
    const reply = async (kind: FeedbackKind, at: number) =>
      (await saveFeedback(store, [a], up, kind, silentLog, at)).ids[0]!;
    const id = await reply('fine', 1_000);
    await saveFeedback(store, [b], up, 'loved', silentLog, 1_500);
    expect(await reply('dismissed', 2_000)).toBe(id);
    expect(await reply('disliked', 3_000)).toBe(id);
    const said = (row: ProfileRow) => store.feedback(row.id).map((e) => [e.kind, e.createdAt]);
    expect([said(a), said(b)]).toEqual([[['disliked', 1_000]], [['loved', 1_500]]]);

    // Undo takes it back whole, and leaves the marks.
    await saveFeedback(store, [a], up, 'seen', silentLog, 4_000);
    expect(await undo(id)).toBeUndefined();
    expect([said(a), said(b)]).toEqual([[['seen', 4_000]], [['loved', 1_500]]]);
  });

  it("tells the media server nothing of how a movie was", async () => {
    expect((await saveFeedback(store, [a], up, 'loved', silentLog)).server).toBeUndefined();
  });

  it("takes a movie off the watchlist, but leaves the server's own entry while marks don't update the server", async () => {
    store.update('app', { syncToServer: false });
    await saveFeedback(store, [a], up, 'later', silentLog);
    store.addToWatchlist(a.id, up.id);
    expect(await takeOffWatchlist(store, a, up, silentLog)).toBe('skipped');
    expect(store.feedback(a.id).filter((e) => e.kind === 'later')).toEqual([]);
    expect(store.watchlistIds(a.id).has(up.id)).toBe(true);
  });

  it('tells the worst of several servers’ answers', () => {
    expect(overall(['skipped', 'synced', 'failed'])).toBe('failed');
    expect(overall(['already', 'synced'])).toBe('synced');
    expect(overall(['skipped', 'already'])).toBe('already');
    expect(overall([])).toBe('skipped');
  });

  it('rolls back an outer transaction when an inner one fails', () => {
    expect(() =>
      transaction(store.db, () => {
        store.addFeedback(a.id, up.id, 'never');
        transaction(store.db, () => {
          store.addFeedback(b.id, up.id, 'never');
          throw new Error('nope');
        });
      }),
    ).toThrow('nope');
    expect([...store.feedback(a.id), ...store.feedback(b.id)]).toEqual([]);
  });

  it("forgets shown picks and skips after 90 days, and keeps plays, marks and answers for taste", async () => {
    const day = 24 * 60 * 60 * 1000;
    const now = 200 * day;
    for (const kind of ['shown', 'skipped', 'accepted', 'seen', 'loved'] as const) {
      store.addFeedback(a.id, up.id, kind, now - 91 * day);
      store.addFeedback(a.id, up.id, kind, now - 89 * day);
    }
    pruneFeedback(store, now);
    const left = store.feedback(a.id).map((e) => `${e.kind} ${(now - e.createdAt) / day}`);
    expect(left.sort()).toEqual([
      'accepted 89', 'accepted 91', 'loved 89', 'loved 91', 'seen 89', 'seen 91', 'shown 89', 'skipped 89',
    ]);
  });
});
