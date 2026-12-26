import {
  DAY,
  dayStart,
  placeOf,
  rankMovies,
  whyOut,
  type FeedbackKind,
  type WhyAnswer,
  type WhyLower,
  type WhyReason,
} from '@curatorr/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileRow, Store, StoredMovie } from '../store.ts';
import { storedMovieMaker, tempApp, tempStore as makeStore } from '../testing.ts';
import { picking, profileData, recommendFor, type ProfileData } from './recommend.ts';
import { whyFor, whyInput, whySearch } from './why.ts';

const movie = storedMovieMaker({ ratings: { rt: 70, imdb: 7 } });

const cleanups: (() => void)[] = [];
// 9 pm in UTC, a week before Christmas.
const NOW = Date.parse('2026-12-18T21:00:00Z');
beforeEach(() => {
  vi.stubEnv('TZ', 'UTC');
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function tempStore(): Store {
  const { store, close } = makeStore('why');
  cleanups.push(close);
  return store;
}

/** A library of `movies` and some others, with Alex, Sam, and Kids, who may only see G and PG. */
function household(movies: StoredMovie[], others = 4) {
  const store = tempStore();
  store.replaceMovies([...movies, ...Array.from({ length: others }, () => movie())], NOW);
  const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
  const sam = store.profileRow(store.createLocalProfile('Sam'))!;
  const kids = store.profileRow(store.createLocalProfile('Kids', { restriction: 'older_kid' }))!;
  const mark = (row: ProfileRow, m: StoredMovie, kind: FeedbackKind, daysAgo = 0) =>
    store.addFeedback(row.id, m.id, kind, NOW - daysAgo * DAY);
  /** The answer for these people picking together, or one of them alone. */
  const why = (m: StoredMovie, ...rows: ProfileRow[]): WhyAnswer => whyFor(store, rows, m.id, true).answers[0]!;
  return { store, alex, sam, kids, mark, why };
}

describe('what keeps a movie out', () => {
  it('says nothing when it can come up, and gives every reason when several keep it out', () => {
    const alien = movie({ title: 'Alien', genres: ['Horror', 'Science Fiction'] });
    const { store, alex, mark, why } = household([alien]);
    expect(why(alien, alex)).toMatchObject({ people: [{ id: alex.id, name: 'Alex' }], reasons: [], place: { of: 5 } });
    mark(alex, alien, 'never', 3);
    mark(alex, alien, 'seen', 1);
    store.setRuledOut(alex.id, 'Horror', true);
    const { reasons, place } = why(alien, alex);
    expect(place).toBeNull();
    expect(reasons).toEqual([
      { kind: 'never', who: [alex.id], at: NOW - 3 * DAY },
      // Not when it comes back: "Never" and the genre would still keep it out.
      { kind: 'seen', people: [{ id: alex.id, watched: false, at: null, marked: NOW - DAY }], shortcut: true, from: null, on: null },
      { kind: 'genre', who: [alex.id], genre: 'Horror' },
    ]);
  });

  it('names whoever in a group it goes for', () => {
    const alien = movie({ title: 'Alien', genres: ['Horror', 'War'] });
    const { store, alex, sam, mark, why } = household([alien]);
    mark(alex, alien, 'never', 3);
    mark(sam, alien, 'never', 2);
    store.setRuledOut(sam.id, 'Horror', true);
    store.setRuledOut(sam.id, 'War', true);
    expect(why(alien, alex, sam).reasons).toEqual([
      { kind: 'never', who: [alex.id, sam.id], at: NOW - 2 * DAY },
      { kind: 'genre', who: [sam.id], genre: 'Horror' },
      { kind: 'genre', who: [sam.id], genre: 'War' },
    ]);
  });

  it("says when a movie watched lately can come back, unless it wouldn't", () => {
    const heat = movie({ title: 'Heat' });
    const { store, alex, mark, why } = household([heat]);
    const seen = () => why(heat, alex).reasons.find((r) => r.kind === 'seen')!;
    mark(alex, heat, 'seen', 10);
    const { from, on } = seen();
    // The first evening it's offered on, and not the one before.
    expect(from).toBe(dayStart(NOW + 291 * DAY));
    expect(on).toBeNull();
    vi.setSystemTime(from! - 1);
    expect(seen().from).toBe(from);
    vi.setSystemTime(from!);
    expect(seen().from).toBeNull();
    vi.setSystemTime(NOW);
    // One that was only fine never comes back on Watch again.
    const fine = mark(alex, heat, 'fine', 9);
    expect(seen().from).toBeNull();
    store.deleteFeedback(alex.id, fine);
    expect(seen().from).toBe(from);
    store.update('app', { watchAgain: false });
    expect(seen().from).toBeNull();
  });

  it('says when one comes back to the usual picks, where those have watched movies', () => {
    const heat = movie({ title: 'Heat' });
    const { store, alex, mark, why } = household([heat]);
    store.replaceWatched(alex.id, [{ movieId: heat.id, viewedAt: NOW - 10 * DAY }], NOW);
    // Neither "Offer movies to watch again" nor having found it only fine matters there.
    store.update('app', { includeWatched: true, watchAgain: false });
    mark(alex, heat, 'fine', 10);
    const from = dayStart(NOW + 291 * DAY);
    const out = { kind: 'seen', people: [{ id: alex.id, watched: true, at: NOW - 10 * DAY, marked: null }], shortcut: false, from, on: null };
    expect(why(heat, alex).reasons).toEqual([out]);
    vi.setSystemTime(from - 1);
    expect(why(heat, alex).reasons).toEqual([out]);
    vi.setSystemTime(from);
    expect(why(heat, alex)).toMatchObject({ reasons: [], place: { of: 5 } });
    // A "Seen it" keeps it out of those for good.
    vi.setSystemTime(NOW);
    mark(alex, heat, 'seen', 5);
    expect(why(heat, alex).reasons).toMatchObject([{ kind: 'seen', shortcut: true, from: null }]);
  });

  it("says which shortcut offers one that's back, once that has a tile", () => {
    const [heat, elf, up, coco] = [
      movie({ title: 'Heat' }),
      movie({ title: 'Elf', keywords: ['christmas'] }),
      movie({ title: 'Up' }),
      movie({ title: 'Coco' }),
    ];
    const xmas = [1, 2, 3].map(() => movie({ keywords: ['christmas'] }));
    const { alex, mark, why } = household([heat, elf, up, coco, ...xmas]);
    const on = (m: StoredMovie) => why(m, alex).reasons.flatMap((r) => (r.kind === 'seen' ? [r.on] : []));
    for (const m of [heat, elf]) mark(alex, m, 'seen', 400);
    // Two aren't enough for Watch again.
    expect([on(heat), on(elf)]).toEqual([[null], ['christmas']]);
    mark(alex, up, 'seen', 400);
    expect([on(heat), on(elf), on(up)]).toEqual([['again'], ['again'], ['again']]);
    mark(alex, elf, 'fine', 400);
    mark(alex, coco, 'seen', 400);
    expect([on(heat), on(elf), on(coco)]).toEqual([['again'], ['christmas'], ['again']]);
  });

  it('only counts who saw it lately for a group with someone it is new to', () => {
    const heat = movie({ title: 'Heat' });
    const { store, alex, sam, kids, mark, why } = household([heat]);
    mark(alex, heat, 'seen', 500);
    mark(sam, heat, 'seen', 20);
    const seen = (...rows: ProfileRow[]) => {
      const reason = why(heat, ...rows).reasons.find((r) => r.kind === 'seen');
      return reason?.kind === 'seen' ? { who: reason.people.map((p) => p.id), shortcut: reason.shortcut, from: reason.from } : null;
    };
    const back = dayStart(NOW + 281 * DAY);
    expect(seen(alex, sam)).toEqual({ who: [alex.id, sam.id], shortcut: true, from: back });
    const nora = store.profileRow(store.createLocalProfile('Nora'))!;
    expect(seen(alex, sam, nora)).toEqual({ who: [sam.id], shortcut: false, from: back });
    expect(seen(alex, nora)).toBeNull();
    // Kids' limits keep it out as well, whenever Sam's rest is over.
    expect(seen(sam, kids)).toEqual({ who: [sam.id], shortcut: false, from: null });
    vi.setSystemTime(back);
    expect(why(heat, alex, sam, nora).place).not.toBeNull();
  });

  it('says a movie ticked in "Which have you seen?" can come up on Watch again now', () => {
    const films = ['Heat', 'Up', 'Coco'].map((title) => movie({ title }));
    const { store, alex, why } = household([...films, movie({ title: 'Elf' })]);
    for (const m of films) store.addFeedback(alex.id, m.id, 'seen', NOW - DAY, true);
    expect(why(films[0]!, alex).reasons).toMatchObject([{ kind: 'seen', shortcut: true, from: null, on: 'again' }]);
  });

  it('tells a watch from a mark, and from the server\'s copy of one', () => {
    const [heat, up, coco] = [movie({ title: 'Heat' }), movie({ title: 'Up' }), movie({ title: 'Coco' })];
    const { store, alex, mark, why } = household([heat, up, coco]);
    const byMark = store.addFeedback(alex.id, up.id, 'seen', NOW - 5 * DAY);
    store.setFeedbackSynced(byMark);
    store.replaceWatched(
      alex.id,
      [
        { movieId: heat.id, viewedAt: NOW - 40 * DAY },
        { movieId: up.id, viewedAt: NOW - 5 * DAY + 1000 },
        { movieId: coco.id, viewedAt: null },
      ],
      NOW,
    );
    mark(alex, heat, 'seen', 2);
    const people = (m: StoredMovie) => why(m, alex).reasons.flatMap((r) => (r.kind === 'seen' ? r.people : []));
    expect(people(heat)).toEqual([{ id: alex.id, watched: true, at: NOW - 40 * DAY, marked: NOW - 2 * DAY }]);
    expect(people(up)).toEqual([{ id: alex.id, watched: false, at: null, marked: NOW - 5 * DAY }]);
    expect(people(coco)).toEqual([{ id: alex.id, watched: true, at: null, marked: null }]);
    // While watched movies may come up, both keep it out for ten months, and then only the "Seen it" does.
    store.update('app', { includeWatched: true });
    expect(people(heat)).toEqual([{ id: alex.id, watched: true, at: NOW - 40 * DAY, marked: NOW - 2 * DAY }]);
    expect(people(coco)).toEqual([]);
    vi.setSystemTime(NOW + 310 * DAY);
    expect(people(heat)).toEqual([{ id: alex.id, watched: false, at: null, marked: NOW - 2 * DAY }]);
  });

  it('counts an answer to "How was it?" as a watch without a media server', () => {
    const heat = movie({ title: 'Heat' });
    const { alex, mark, why } = household([heat]);
    mark(alex, heat, 'accepted', 3);
    expect(why(heat, alex).reasons).toEqual([]);
    mark(alex, heat, 'disliked', 2);
    expect(why(heat, alex).reasons).toMatchObject([
      { kind: 'disliked', at: NOW - 2 * DAY },
      { kind: 'seen', people: [{ watched: true, at: NOW - 3 * DAY, marked: null }] },
    ]);
  });

  it('names the part that comes first', () => {
    const part = (n: number) => movie({ title: `Part ${n}`, saga: { id: 3, title: 'Saga', part: n, parts: 3 } });
    const [one, two, three] = [part(1), part(2), part(3)];
    const { alex, mark, why } = household([one, two, three]);
    expect(why(three, alex).reasons).toMatchObject([{ kind: 'saga', first: { id: one.id, title: 'Part 1' } }]);
    mark(alex, one, 'seen', 1);
    expect(why(three, alex).reasons).toMatchObject([{ kind: 'saga', first: { id: two.id } }]);
    expect(why(two, alex).reasons).toEqual([]);
  });

  it("tells a movie the media server doesn't have from one someone can't open there", () => {
    const has = (title: string, extra = {}) => movie({ title, plexRatingKey: title, ...extra });
    const [heat, up, missing] = [has('Heat', { certification: 'R' }), has('Up', { certification: 'PG' }), movie({ title: 'Missing' })];
    const store = tempStore();
    store.replaceMovies([heat, up, missing], NOW);
    store.update('plex', { machineId: 'm' });
    const user = (id: number, name: string, restrictionProfile: 'older_kid' | null) =>
      store.profileRow(
        store.upsertPlexProfile({ plexUserId: id, name, avatarUrl: null, isAdmin: id === 1, restrictionProfile, pinProtected: false }),
      )!;
    const [owner, kid] = [user(1, 'Owner', null), user(2, 'Kid', 'older_kid')];
    vi.spyOn(store, 'mediaServer').mockReturnValue('plex');
    const reasons = (m: StoredMovie, ...rows: ProfileRow[]) => whyFor(store, rows, m.id, true).answers[0]!.reasons;
    expect(reasons(missing, owner)).toEqual([{ kind: 'server' }]);
    // Just that for the kid too, who couldn't open it whatever their limits are.
    expect(reasons(missing, kid)).toEqual([{ kind: 'server' }]);
    expect(reasons(heat, owner, kid)).toEqual([{ kind: 'limits', who: [kid.id], limit: 'rating' }]);
    // Once Plex has told what they can open, its list decides.
    store.replaceServerState(kid.id, { watched: [], watchlist: [], available: [{ tmdbId: heat.tmdbId, imdbId: null }] }, NOW);
    const read = store.profileRow(kid.id)!;
    expect(reasons(heat, owner, read)).toEqual([]);
    expect(reasons(up, owner, read)).toEqual([{ kind: 'limits', who: [kid.id], limit: 'library' }]);
  });

  it("says when Curatorr hasn't read what someone can open yet", () => {
    const heat = movie({ title: 'Heat', jellyfinId: 'heat' });
    const store = tempStore();
    store.replaceMovies([heat], NOW);
    vi.spyOn(store, 'mediaServer').mockReturnValue('jellyfin');
    const id = store.upsertJellyfinProfile({
      jellyfinUserId: 'a', name: 'Alex', avatarUrl: null, isAdmin: true, restrictionProfile: null,
    });
    const reasons = () => whyFor(store, [store.profileRow(id)!], heat.id, true).answers[0]!.reasons;
    expect(reasons()).toEqual([{ kind: 'limits', who: [id], limit: 'unread' }]);
    store.replaceServerState(id, { watched: [], watchlist: [], available: [] }, NOW);
    expect(reasons()).toEqual([{ kind: 'limits', who: [id], limit: 'library' }]);
  });
});

describe('where a movie ranks when nothing keeps it out', () => {
  const lower = (answer: WhyAnswer, kind: WhyLower['kind']) => answer.place!.lower.find((l) => l.kind === kind);

  it('gives its place, and the genre where it does best', () => {
    const war = [20, 30, 40, 75].map((rt) => movie({ genres: ['War'], ratings: { rt } }));
    const top = [1, 2, 3, 4].map((n) => movie({ genres: ['Drama'], ratings: { rt: 60 + 10 * n } }));
    // First of the Westerns, but one isn't enough for a tile.
    const rare = movie({ genres: ['War', 'Drama', 'Western'], ratings: { rt: 60 } });
    const { alex, why } = household([...war, ...top, rare], 0);
    expect(why(rare, alex).place).toMatchObject({ at: 6, of: 9, best: { genre: 'War', at: 2, of: 5 } });
    // Nowhere better than first already.
    expect(why(top[3]!, alex).place).toMatchObject({ at: 1, best: null });
  });

  it('names no genre whose picks would not show it either', () => {
    const drama = Array.from({ length: 12 }, () => movie({ genres: ['Drama'], ratings: { rt: 90 } }));
    const last = movie({ genres: ['Drama'], ratings: { rt: 20 } });
    const comedy = [1, 2, 3].map(() => movie({ genres: ['Comedy'], ratings: { rt: 60 } }));
    const { store, alex, why } = household([...drama, ...comedy, last], 0);
    expect(why(last, alex).place).toMatchObject({ at: 16, best: null });
    store.addFeedback(alex.id, drama[0]!.id, 'never');
    expect(why(last, alex).place).toMatchObject({ at: 15, best: { genre: 'Drama', at: 12, of: 12 } });
  });

  it('names what they did that holds it down, and until when', () => {
    const heat = movie({ title: 'Heat', ratings: { rt: 95, imdb: 9 } });
    const { alex, sam, mark, why } = household([heat]);
    expect(why(heat, alex).place).toMatchObject({ at: 1, lower: [] });
    mark(alex, heat, 'skipped', 40);
    mark(alex, heat, 'skipped', 5);
    for (const days of [5, 6, 7]) mark(alex, heat, 'shown', days);
    expect(lower(why(heat, alex), 'skipped')).toEqual({
      kind: 'skipped', at: NOW - 5 * DAY, times: 2, until: NOW + 23 * DAY, tonight: false,
    });
    expect(lower(why(heat, alex), 'shown')).toEqual({ kind: 'shown', evenings: 3 });
    mark(alex, heat, 'skipped');
    expect(lower(why(heat, alex), 'skipped')).toMatchObject({ times: 3, tonight: true });
    expect(why(heat, alex).place!.at).toBe(5);
    expect(why(heat, sam).place!.lower).toEqual([]);
  });

  it('says who has seen it before, for the others', () => {
    const heat = movie({ title: 'Heat' });
    const { alex, sam, mark, why } = household([heat]);
    mark(sam, heat, 'seen', 400);
    expect(lower(why(heat, alex, sam), 'seen')).toEqual({ kind: 'seen', who: [sam.id] });
    expect(lower(why(heat, alex), 'seen')).toBeUndefined();
  });

  it('names ratings below most others, and a score that is missing', () => {
    const rated = (rt: number | null, imdb: number | null, tmdb: number | null = null) => movie({ ratings: { rt, imdb, tmdb } });
    const [low, unknown, tmdb] = [rated(40, 5), rated(null, null), rated(30, null, 6)];
    const good = [1, 2, 3, 4].map(() => rated(90, 8));
    const { alex, why } = household([low, unknown, tmdb, ...good], 0);
    // As good as most.
    expect(lower(why(good[0]!, alex), 'ratings')).toBeUndefined();
    expect(lower(why(low, alex), 'ratings')).toEqual({ kind: 'ratings', critics: 40, audience: { site: 'IMDb', score: 5 } });
    expect(lower(why(unknown, alex), 'ratings')).toEqual({ kind: 'ratings', critics: null, audience: null });
    expect(lower(why(tmdb, alex), 'ratings')).toMatchObject({ audience: { site: 'TMDB', score: 6 } });
  });

  it("says when it's little like what they watch", () => {
    const like = (n: number, keywords: string[]) => Array.from({ length: n }, () => movie({ keywords, genres: ['Drama'] }));
    const watched = like(12, ['heist', 'los angeles', 'detective']);
    const similar = like(8, ['heist', 'los angeles', 'detective']);
    const other = movie({ keywords: ['wizard', 'dragon', 'quest'], genres: ['Fantasy'] });
    const { store, alex, sam, why } = household([...watched, ...similar, other], 0);
    store.replaceWatched(alex.id, watched.map((m, i) => ({ movieId: m.id, viewedAt: NOW - (i + 1) * DAY })), NOW);
    expect(lower(why(other, alex), 'taste')).toEqual({ kind: 'taste' });
    expect(lower(why(similar[0]!, alex), 'taste')).toBeUndefined();
    expect(lower(why(other, sam), 'taste')).toBeUndefined();
  });
});

describe('who may ask about what', () => {
  it("finds what everyone picking may see, and every movie for an administrator", () => {
    const [jaws, jarhead, hidden] = [
      movie({ title: 'Jaws', certification: 'PG' }),
      movie({ title: 'Jarhead', certification: 'R', ratings: { rt: 60, imdb: 7 } }),
      movie({ title: 'Other' }),
    ];
    const { store, alex, kids, mark } = household([jaws, jarhead, hidden]);
    const found = (rows: ProfileRow[], admin = false) => whySearch(store, rows, ' JA', admin).map((m) => m.title);
    expect(found([alex])).toEqual(['Jaws', 'Jarhead']);
    expect(found([kids])).toEqual(['Jaws']);
    expect(found([alex, kids])).toEqual(['Jaws']);
    expect(found([alex, kids], true)).toEqual(['Jaws', 'Jarhead']);
    expect([whySearch(store, [alex]), whySearch(store, [alex], '  ')]).toEqual([[], []]);
    // Also what they marked Never: that's what the question is about.
    mark(alex, jaws, 'never');
    expect(found([alex])).toEqual(['Jaws', 'Jarhead']);
    // The same answer as for a movie that isn't there.
    expect(() => whyFor(store, [kids], jarhead.id)).toThrow('Movie not found');
    expect(() => whyFor(store, [kids], 99_999)).toThrow('Movie not found');
    expect(() => whyFor(store, [kids], jaws.id)).not.toThrow();
  });

  it("finds a movie the media server doesn't have, except for someone with parental limits", () => {
    const [here, missing] = [movie({ title: 'Here', jellyfinId: 'x' }), movie({ title: 'Heretic', certification: 'R' })];
    const store = tempStore();
    store.replaceMovies([here, missing], NOW);
    vi.spyOn(store, 'mediaServer').mockReturnValue('jellyfin');
    const user = (name: string, restrictionProfile: 'teen' | null) => {
      const id = store.upsertJellyfinProfile({ jellyfinUserId: name, name, avatarUrl: null, isAdmin: false, restrictionProfile });
      store.replaceServerState(id, { watched: [], watchlist: [], available: [{ tmdbId: here.tmdbId, imdbId: null }] }, NOW);
      return store.profileRow(id)!;
    };
    const [sam, teen] = [user('Sam', null), user('Teen', 'teen')];
    const found = (...rows: ProfileRow[]) => whySearch(store, rows, 'here').map((m) => m.title);
    expect(found(sam)).toEqual(['Here', 'Heretic']);
    expect(found(teen)).toEqual(['Here']);
    expect(found(sam, teen)).toEqual(['Here']);
    expect(whyFor(store, [sam], missing.id).answers[0]!.reasons).toEqual([{ kind: 'server' }]);
  });

  it("gives an administrator everyone's answer, each on their own and without hidden profiles", () => {
    const heat = movie({ title: 'Heat', certification: 'R' });
    const { store, alex, sam, kids, mark } = household([heat]);
    mark(sam, heat, 'never');
    const names = (rows: ProfileRow[], admin: boolean) =>
      whyFor(store, rows, heat.id, admin).answers.map((a) => a.people.map((p) => p.name).join('+'));
    expect(names([alex], false)).toEqual(['Alex']);
    expect(names([alex, sam], false)).toEqual(['Alex+Sam']);
    expect(names([alex], true)).toEqual(['Alex', 'Kids', 'Sam']);
    expect(names([alex, sam], true)).toEqual(['Alex+Sam', 'Alex', 'Kids', 'Sam']);
    const kinds = whyFor(store, [alex], heat.id, true).answers.map((a) => a.reasons.map((r) => r.kind));
    expect(kinds).toEqual([[], ['limits'], ['never']]);
    store.setProfileHidden(kids.id, true);
    expect(names([alex], true)).toEqual(['Alex', 'Sam']);
  });
});

describe('the answer and the picks', () => {
  it('agree about every movie, for everyone, whatever the settings', async () => {
    await using demo = await tempApp('why');
    const { store } = demo.ctx;
    const [alex, kids, sam] = store.profileRows();
    const library = store.movies();
    // Marks of every kind and age on a good part of the library, the same on each run.
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const kinds: FeedbackKind[] = ['never', 'seen', 'seen', 'seen', 'disliked', 'fine', 'loved', 'skipped', 'shown', 'later', 'accepted'];
    for (const row of [alex!, sam!, kids!]) {
      for (const m of library) {
        if (random() > 0.45) continue;
        const kind = kinds[Math.floor(random() * kinds.length)]!;
        // Only recent passes still count.
        const days = random() * (kind === 'skipped' || kind === 'shown' ? 20 : 700);
        store.addFeedback(row.id, m.id, kind, NOW - days * DAY);
      }
    }
    store.setRuledOut(alex!.id, 'Horror', true);
    store.setRuledOut(sam!.id, 'War', true);

    const seen = new Set<WhyReason['kind']>();
    const named = new Set<WhyLower['kind']>();
    let compared = 0;
    const onPlex = library.map((m) => ({ ...m, plexRatingKey: m.id % 9 ? String(m.id) : null }));
    const half = new Set(library.filter((m) => m.id % 2).map((m) => m.id));
    const setups: Partial<ProfileData>[] = [
      {},
      { includeWatched: true },
      { watchAgain: false },
      { watchAgain: false, includeWatched: true },
      { server: 'plex', movies: onPlex },
      // Matching isn't working, so nothing is left out for it.
      { server: 'plex' },
      { server: 'plex', movies: onPlex, includeWatched: true, available: half },
    ];
    for (const setup of setups) {
      for (const rows of [[alex!], [sam!], [kids!], [alex!, sam!], [sam!, alex!, kids!]]) {
        const group = rows.map((row) => ({ ...profileData(store, row), ...setup }));
        const prepared = { group, picking: picking(group, NOW, { taste: true }) };
        const { eligible, ctx, opts } = prepared.picking;
        const input = whyInput(rows, prepared);
        const offered = new Set(eligible.map((m) => m.id));
        const ranked = rankMovies(eligible, {}, ctx.feedback, opts).map((r) => r.movie.id);
        for (const m of group[0]!.movies) {
          const reasons = whyOut(m, input);
          const label = `${m.title} for ${rows.map((r) => r.name).join('+')} with ${Object.keys(setup).join()}`;
          expect(reasons.length === 0, label).toBe(offered.has(m.id));
          for (const r of reasons) {
            seen.add(r.kind);
            // Someone always goes with it, among those picking.
            const who = 'who' in r ? r.who : r.kind === 'seen' ? r.people.map((p) => p.id) : [rows[0]!.id];
            expect(who.length, label).toBeGreaterThan(0);
            expect(rows.map((row) => row.id)).toEqual(expect.arrayContaining(who));
          }
          compared++;
        }
        for (const [i, id] of ranked.entries()) {
          expect(placeOf(eligible.find((m) => m.id === id)!, input)).toMatchObject({ at: i + 1, of: eligible.length });
        }
        // What it says lowers a movie is what took points off it. Taste is named from as many points as its chip needs.
        for (const { movie: m, parts } of rankMovies(eligible, {}, ctx.feedback, { ...opts, limit: Infinity })) {
          if (m.id % 3) continue;
          const kinds = placeOf(m, input)!.lower.map((l) => l.kind).filter((k) => k !== 'ratings');
          const { skip, shown, seen: before, taste } = parts!;
          const lowering = { skipped: skip < 0, shown: shown < 0, seen: before < 0, taste: taste <= -4 };
          expect(kinds, m.title).toEqual(Object.entries(lowering).flatMap(([kind, on]) => (on ? [kind] : [])));
          for (const kind of kinds) named.add(kind);
        }
      }
    }
    expect(compared).toBe(library.length * setups.length * 5);
    expect([...named].sort()).toEqual(['seen', 'shown', 'skipped', 'taste']);
    expect([...seen].sort()).toEqual(['disliked', 'genre', 'limits', 'never', 'saga', 'seen', 'server']);

    // The genre it does best in is where its picks have it.
    let checked = 0;
    for (const m of library.slice(0, 40)) {
      const best = whyFor(store, [sam!], m.id, true).answers[0]!.place?.best;
      if (!best || best.at > 12) continue;
      const { picks, total } = await recommendFor(store, [sam!], { genre: best.genre });
      expect([picks[best.at - 1]!.movie.id, best.of > 12 || total === best.of]).toEqual([m.id, true]);
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
  });
});
