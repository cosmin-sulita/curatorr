import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRested, restedFrom, seenBefore, type PastViewer } from './again.ts';
import { agoLabel, eligibleMovies, rankMovies, seenReasons, shelfMovies, wizardOptions, type RankOptions } from './scoring.ts';
import { rankSimilar } from './similar.ts';
import { DAY, movieMaker } from './testing.ts';
import type { FeedbackEvent, FeedbackKind, MediaServer, Movie } from './types.ts';

const movie = movieMaker({ ratings: { rt: 80, imdb: 8 } });

// 9 pm in UTC, a week before Christmas.
const NOW = Date.parse('2026-12-18T21:00:00Z');

beforeEach(() => vi.stubEnv('TZ', 'UTC'));
afterEach(() => vi.unstubAllEnvs());

const did = (m: Movie, kind: FeedbackKind, daysAgo: number, extra: Partial<FeedbackEvent> = {}): FeedbackEvent => ({
  movieId: m.id,
  kind,
  createdAt: NOW - daysAgo * DAY,
  ...extra,
});
const watch = (m: Movie, daysAgo: number | null) => ({
  movieId: m.id,
  viewedAt: daysAgo == null ? null : NOW - daysAgo * DAY,
});
function viewer(name: string, watched: PastViewer['watched'], feedback: FeedbackEvent[] = []): PastViewer {
  const seen = new Set([...watched, ...feedback.filter((e) => e.kind === 'seen')].map((w) => w.movieId));
  return { profileId: name.length, name, watched, feedback, seen };
}

describe('seenBefore', () => {
  const heat = movie({ title: 'Heat' });
  const before = (viewers: PastViewer[], { server = 'plex' as MediaServer | null, now = NOW } = {}) =>
    seenBefore(viewers, [heat], { now, server }).get(heat.id);
  const rested = (viewers: PastViewer[], opts = {}) => before(viewers, opts)!.rested;

  it('lets a movie rest for ten months, by the evening', () => {
    expect(rested([viewer('Alex', [watch(heat, 299)])])).toBe(false);
    expect(rested([viewer('Alex', [watch(heat, 302)])])).toBe(true);
    // Nothing comes back halfway through an evening, but at 4 am.
    const alex = [viewer('Alex', [{ movieId: heat.id, viewedAt: Date.parse('2026-02-20T23:00:00Z') }])];
    const at = (now: string) => rested(alex, { now: Date.parse(now) });
    expect([at('2026-12-17T22:30:00Z'), at('2026-12-18T03:30:00Z')]).toEqual([false, false]);
    expect([at('2026-12-18T04:30:00Z'), at('2026-12-18T23:30:00Z')]).toEqual([true, true]);
  });

  it('says from which evening on, also across the nights the clocks change', () => {
    vi.stubEnv('TZ', 'America/New_York');
    for (const at of ['2026-01-10T03:59:59-05:00', '2026-01-10T04:00:00-05:00', '2026-05-15T21:00:00-04:00', '2026-05-15T03:30:00-04:00']) {
      const from = restedFrom(Date.parse(at));
      expect([isRested(Date.parse(at), from), isRested(Date.parse(at), from - 1)], at).toEqual([true, false]);
      expect(new Date(from).getHours(), at).toBe(4);
    }
  });

  it('brings back what was watched last December by this one', () => {
    const eve = [viewer('Alex', [{ movieId: heat.id, viewedAt: Date.parse('2025-12-31T22:00:00Z') }])];
    expect(rested(eve, { now: Date.parse('2026-12-01T18:00:00Z') })).toBe(true);
  });

  it('counts from the last time, whether the server or a "Seen it" says so', () => {
    expect(rested([viewer('Alex', [watch(heat, 900)], [did(heat, 'seen', 20)])])).toBe(false);
    expect(rested([viewer('Alex', [watch(heat, 20)], [did(heat, 'seen', 900)])])).toBe(false);
    expect(rested([viewer('Alex', [], [did(heat, 'seen', 400)])])).toBe(true);
    // Watched, but the server has no date for it.
    expect(rested([viewer('Alex', [watch(heat, null)])])).toBe(true);
  });

  it('takes one ticked in "Which have you seen?" as seen long ago, also once the server has its copy of that', () => {
    const ticked = did(heat, 'seen', 1, { longAgo: true, serverSynced: true });
    expect(before([viewer('Alex', [], [ticked])])).toMatchObject({ rested: true, at: null, favourite: true });
    expect(before([viewer('Alex', [watch(heat, 1)], [ticked])])).toMatchObject({ rested: true, at: null });
    // The server had it watched already, so that's a watch of its own.
    expect(rested([viewer('Alex', [watch(heat, 1)], [{ ...ticked, serverSynced: false }])])).toBe(false);
    // Watched, or marked "Seen it" on a pick, after that.
    expect(rested([viewer('Alex', [watch(heat, 0)], [did(heat, 'seen', 5, { longAgo: true, serverSynced: true })])])).toBe(false);
    expect(rested([viewer('Alex', [], [ticked, did(heat, 'seen', 0)])])).toBe(false);
  });

  it('goes by a movie started in Curatorr only without a media server, which would know if it was watched', () => {
    const alex = [viewer('Alex', [watch(heat, 900)], [did(heat, 'accepted', 2)])];
    expect([rested(alex), rested(alex, { server: null })]).toEqual([true, false]);
  });

  it('waits for the one who saw it last, and says who has seen it when not everyone has', () => {
    const [long, lately] = [viewer('Alex', [watch(heat, 700)]), viewer('Sam', [watch(heat, 100)])];
    const never = viewer('Kids', []);
    expect(before([long, lately])).toMatchObject({ by: null, people: 2, rested: false, favourite: true });
    expect(before([long, never])).toMatchObject({ by: ['Alex'], people: 2, rested: true, favourite: false });
    expect(before([never])).toBeUndefined();
  });

  it('knows the last watch only when it has a date for everyone who has seen it', () => {
    const [long, undated] = [viewer('Alex', [watch(heat, 700)]), viewer('Sam', [watch(heat, null)])];
    expect(before([long, viewer('Sam', [watch(heat, 400)])])!.at).toBe(NOW - 400 * DAY);
    expect(before([long, undated])!.at).toBeNull();
    // A "Seen it" says they had seen it by then, not that they watched it then, also once it reached the server.
    const marked = did(heat, 'seen', 400, { serverSynced: true });
    expect(before([viewer('Alex', [], [marked])])!.at).toBeNull();
    expect(before([viewer('Alex', [watch(heat, 400)], [marked])])).toMatchObject({ at: null, rested: true });
  });

  it("doesn't call a movie a favourite once someone found it only fine", () => {
    const [alex, sam] = [viewer('Alex', [watch(heat, 700)], [did(heat, 'loved', 699)]), viewer('Sam', [watch(heat, 700)])];
    expect(before([alex, sam])).toMatchObject({ lovedBy: ['Alex'], favourite: true });
    const fine = viewer('Sam', [watch(heat, 700)], [did(heat, 'fine', 699)]);
    expect(before([alex, fine])).toMatchObject({ lovedBy: ['Alex'], favourite: false });
  });
});

describe('the chips of a movie seen before', () => {
  const says = (over: Partial<Parameters<typeof seenReasons>[0]>, onlySeen = false) =>
    seenReasons(
      { by: null, people: 1, at: null, lovedBy: [], rested: true, favourite: true, ...over },
      NOW,
      onlySeen,
    ).map((r) => r.label);
  const at = NOW - 366 * DAY;

  it('says to one person that they loved it, and when they watched it', () => {
    expect(says({ at })).toEqual(['Watched a year ago']);
    expect(says({ at, lovedBy: ['Alex'] })).toEqual(['You loved this', 'Watched a year ago']);
    expect(says({})).toEqual(["You've seen this"]);
    expect(says({ lovedBy: ['Alex'] })).toEqual(['You loved this']);
  });

  it('names people when several are watching', () => {
    expect(says({ people: 2, by: ['Sam'], at, lovedBy: ['Sam'] })).toEqual(['Sam has seen this']);
    expect(says({ people: 3, by: ['Alex', 'Sam'] })).toEqual(['Alex and Sam have seen this']);
    expect(says({ people: 2, at, lovedBy: ['Sam'] })).toEqual(['Sam loved this', 'Last watched a year ago']);
    expect([says({ people: 2 }), says({ people: 3 })]).toEqual([["You've both seen this"], ["You've all seen this"]]);
  });

  it("doesn't say on Watch again that a movie was seen, since all of them were", () => {
    expect(says({}, true)).toEqual([]);
    expect(says({ at }, true)).toEqual(['Watched a year ago']);
  });

  it('gives a time in the unit people would use', () => {
    expect([0, 1, 29, 30, 45, 46, 305].map(agoLabel)).toEqual([
      'today',
      'yesterday',
      '29 days ago',
      'a month ago',
      'a month ago',
      '2 months ago',
      '10 months ago',
    ]);
    expect([340, 351, 366, 500, 560, 1500].map(agoLabel)).toEqual([
      '11 months ago',
      'a year ago',
      'a year ago',
      'a year ago',
      '2 years ago',
      '4 years ago',
    ]);
  });
});

describe('where movies come back', () => {
  const elf = movie({ title: 'Elf', keywords: ['christmas'] });
  const gremlins = movie({ title: 'Gremlins', keywords: ['christmas'] });
  const heat = movie({ title: 'Heat' });
  const jaws = movie({ title: 'Jaws' });
  const up = movie({ title: 'Up' });
  const library = [elf, gremlins, heat, jaws, up];
  const titles = (movies: Movie[]) => movies.map((m) => m.title).sort();

  /** What `viewers` pick from, as the server works it out for a library without limits. */
  function options(viewers: PastViewer[]): RankOptions & { eligible: Movie[] } {
    const seen = seenBefore(viewers, library, { now: NOW, server: 'plex' });
    const rested = (all: boolean) => new Set([...seen].flatMap(([id, b]) => (b.rested && !b.by === all ? [id] : [])));
    const offered = (movies: Movie[], back: Set<number>) =>
      eligibleMovies(movies, {
        watched: new Set(seen.keys()),
        feedback: viewers.flatMap((v) => v.feedback),
        allowedCerts: null,
        requireServer: null,
        includeWatched: false,
        back,
      });
    const again = offered(library.filter((m) => rested(true).has(m.id)), rested(true));
    return { now: NOW, seed: 'test', seen, again, eligible: offered(library, rested(false)) };
  }
  const shelf = (id: string, opts: ReturnType<typeof options>) => titles(shelfMovies(opts.eligible, id, NOW, opts));

  it('never brings back a movie marked Never, or one that was "Not for me"', () => {
    const marks = [did(elf, 'never', 500), did(heat, 'disliked', 699)];
    const alex = viewer('Alex', [watch(elf, 700), watch(heat, 700), watch(up, 700)], marks);
    const alone = options([alex]);
    expect([shelf('again', alone), shelf('christmas', alone)]).toEqual([['Up'], ['Gremlins']]);
    expect(titles(options([alex, viewer('Kids', [])]).eligible)).toEqual(['Gremlins', 'Jaws', 'Up']);
  });

  it("offers one person's old watches on the season's shortcut and Watch again, never in the usual picks", () => {
    const opts = options([viewer('Alex', [watch(elf, 360), watch(heat, 700), watch(jaws, 100)])]);
    expect(titles(rankMovies(opts.eligible, {}, [], opts).map((r) => r.movie))).toEqual(['Gremlins', 'Up']);
    expect(shelf('christmas', opts)).toEqual(['Elf', 'Gremlins']);
    expect(shelf('again', opts)).toEqual(['Elf', 'Heat']);
    expect(shelf('new', opts)).toEqual([]);
  });

  it('counts a movie once where watched movies may come up anyway', () => {
    const opts = options([viewer('Alex', [watch(elf, 360)])]);
    expect(titles(shelfMovies(library, 'christmas', NOW, opts))).toEqual(['Elf', 'Gremlins']);
  });

  it('leaves what someone found only fine to the season', () => {
    const opts = options([viewer('Alex', [watch(elf, 360), watch(heat, 700)], [did(elf, 'fine', 359)])]);
    expect(shelf('christmas', opts)).toEqual(['Elf', 'Gremlins']);
    expect(shelf('again', opts)).toEqual(['Heat']);
  });

  it('puts a movie only some have seen a little below one that is new to everyone, and says who has seen it', () => {
    const opts = options([viewer('Alex', [watch(heat, 700)]), viewer('Kids', [])]);
    const ranked = rankMovies(opts.eligible, {}, [], opts);
    expect(ranked.at(-1)!.movie).toBe(heat);
    expect(ranked.at(-1)!.parts!.seen).toBe(-10);
    expect(ranked.at(-1)!.reasons).toContainEqual({ kind: 'again', label: 'Alex has seen this' });
    expect(ranked.slice(0, -1).every((r) => r.parts!.seen === 0)).toBe(true);
    // It's new to one of them, so it isn't one to watch again.
    expect(shelf('again', opts)).toEqual([]);
    const alike = rankSimilar(opts.eligible, up, library, [], opts).find((r) => r.movie === heat)!;
    expect(alike.reasons).toContainEqual({ kind: 'again', label: 'Alex has seen this' });
  });

  it('costs nothing where the household wants watched movies to come up like any other', () => {
    const opts = options([viewer('Alex', [watch(heat, 700)]), viewer('Kids', [])]);
    const [heatNow] = rankMovies([heat], {}, [], { ...opts, includeWatched: true });
    expect(heatNow!.parts!.seen).toBe(0);
    expect(heatNow!.reasons).toContainEqual({ kind: 'again', label: 'Alex has seen this' });
  });

  it('leads Watch again with what they loved, also when others are rated higher', () => {
    const best = movie({ title: 'Best', ratings: { rt: 99, imdb: 9.2 } });
    const meh = movie({ title: 'Meh', ratings: { rt: 62, imdb: 6.4 } });
    const rank = (viewers: PastViewer[], feedback: FeedbackEvent[] = []) => {
      const seen = seenBefore(viewers, [best, meh], { now: NOW, server: 'plex' });
      return rankMovies([], { shelf: 'again' }, feedback, { now: NOW, seed: 'test', seen, again: [best, meh] });
    };
    const both = [watch(best, 700), watch(meh, 700)];
    expect(rank([viewer('Alex', both)]).map((r) => r.movie.title)).toEqual(['Best', 'Meh']);
    const loved = [viewer('Alex', both, [did(meh, 'loved', 699)])];
    expect(rank(loved).map((r) => r.movie.title)).toEqual(['Meh', 'Best']);
    expect(rank(loved)[0]!.reasons).toEqual([
      expect.objectContaining({ label: 'You loved this' }),
      expect.objectContaining({ label: 'Watched 2 years ago' }),
      ...rank(loved)[0]!.reasons.slice(2),
    ]);
    // With someone who didn't say they loved it, it gets half as much.
    const sam = viewer('Sam', both);
    expect([rank(loved)[0]!, rank([...loved, sam]).find((r) => r.movie === meh)!].map((r) => r.parts!.seen)).toEqual([40, 20]);
    // It makes way once it was passed over evening after evening.
    const evenings = [1, 2, 3, 4].map((n) => did(meh, 'shown', n));
    expect(rank(loved, evenings).map((r) => r.movie.title)).toEqual(['Best', 'Meh']);
  });

  it('gets a tile on the first question, after the others, once three movies are ready', () => {
    const image = () => 'picture';
    const tiles = (viewers: PastViewer[]) => {
      const opts = options(viewers);
      const res = wizardOptions(opts.eligible, 'genre', {}, { ...opts, image });
      return res.shelves!.map((s) => [s.id, s.count]);
    };
    expect(tiles([viewer('Alex', [watch(heat, 700), watch(jaws, 700)])])).toEqual([]);
    expect(tiles([viewer('Alex', [watch(heat, 700), watch(jaws, 700), watch(up, 400)])])).toEqual([['again', 3]]);
    // Also when there's nothing else left to watch.
    expect(tiles([viewer('Alex', library.map((m) => watch(m, 400)))])).toEqual([['again', 5]]);
  });
});
