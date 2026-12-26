import { createServer, type RequestListener } from 'node:http';
import { tasteEvents, type Criteria, type RestrictionProfile, type TasteProfile } from '@curatorr/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProfileRow, Store, StoredMovie } from '../store.ts';
import { listen, storedMovieMaker, tempStore as makeStore } from '../testing.ts';
import { ensurePlexIds } from './plexLibrary.ts';
import {
  genresFor,
  likeSeeds,
  optionsFor,
  pickingFor,
  profileData,
  recommendFor,
  similarFor,
  wrongFor,
} from './recommend.ts';

const movie = storedMovieMaker({ ratings: { rt: 70 } });

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

function tempStore(): Store {
  const { store, close } = makeStore('recommend');
  cleanups.push(close);
  return store;
}

describe('picks for a restricted profile', () => {
  it("offers a sequel it may watch when an earlier part isn't allowed", async () => {
    const store = tempStore();
    const dieHard = (part: number, title: string, certification: string) =>
      movie({ title, certification, saga: { id: 1, title: 'Die Hard', part, parts: 5 } });
    store.replaceMovies(
      [dieHard(1, 'Die Hard', 'R'), dieHard(4, 'Live Free or Die Hard', 'PG-13'), movie(), movie(), movie()],
      Date.now(),
    );
    const teen = store.profileRow(store.createLocalProfile('Teen', { restriction: 'teen' }))!;
    const titles = (await recommendFor(store, [teen], {})).picks.map((p) => p.movie.title);
    expect(titles).toContain('Live Free or Die Hard');
    expect(titles).not.toContain('Die Hard');
  });
});

describe('a saga with a part marked Never', () => {
  /** A saga of `n` parts, and enough other movies to fill the picks. */
  function saga(n: number) {
    const store = tempStore();
    const parts = Array.from({ length: n }, (_, i) =>
      movie({ title: `Part ${i + 1}`, saga: { id: 7, title: 'Saga', part: i + 1, parts: n } }),
    );
    store.replaceMovies([...parts, movie({ title: 'Other' })], Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const watch = (...seen: StoredMovie[]) =>
      store.replaceWatched(alex.id, seen.map((m) => ({ movieId: m.id, viewedAt: Date.now() - 86_400_000 })), Date.now());
    return { store, parts, alex, watch };
  }
  const reasonsOf = (res: { picks: { movie: { title: string }; reasons: { label: string }[] }[] }, title: string) =>
    res.picks.find((p) => p.movie.title === title)?.reasons.map((r) => r.label);

  it('goes on to the part after it', async () => {
    const { store, parts, alex, watch } = saga(5);
    watch(parts[0]!, parts[1]!);
    store.addFeedback(alex.id, parts[2]!.id, 'never');
    const res = await recommendFor(store, [alex], {});
    expect(reasonsOf(res, 'Part 4')).toContain('Next in Saga');
    expect(res.picks.map((p) => p.movie.title)).not.toContain('Part 3');
  });

  it('starts the saga at the next part when the first is marked Never', async () => {
    const { store, parts, alex } = saga(3);
    store.addFeedback(alex.id, parts[0]!.id, 'never');
    const titles = (await recommendFor(store, [alex], {})).picks.map((p) => p.movie.title);
    expect(titles).toContain('Part 2');
    expect(titles).not.toContain('Part 1');
    expect(titles).not.toContain('Part 3');
  });

  it('still holds the next part back for an unwatched part without a mark', async () => {
    const { store, parts, alex, watch } = saga(3);
    watch(parts[0]!);
    const titles = (await recommendFor(store, [alex], {})).picks.map((p) => p.movie.title);
    expect(titles).toContain('Part 2');
    expect(titles).not.toContain('Part 3');
  });
});

describe('a Jellyfin profile limited to some libraries', () => {
  /** A kid with no parental rating, limited to the libraries Jellyfin lets them open. */
  function jellyfinKid(store: Store, restrictionProfile: RestrictionProfile = null) {
    store.set('jellyfin', {
      url: 'http://127.0.0.1:9',
      publicUrl: null,
      serverId: 'server',
      serverName: 'Home',
      deviceId: 'device',
      token: 'token',
      ownerId: 'a'.repeat(32),
      ownerName: 'Boss',
      libraryIds: [],
    });
    return store.upsertJellyfinProfile({ jellyfinUserId: 'c'.repeat(32), name: 'Kid', avatarUrl: null, isAdmin: false, restrictionProfile });
  }
  const canOpen = (store: Store, kid: number, movies: StoredMovie[]) =>
    store.replaceServerState(
      kid,
      { watched: [], watchlist: [], available: movies.map(({ tmdbId, imdbId }) => ({ tmdbId, imdbId })) },
      Date.now(),
    );
  const titles = (picks: { picks: { movie: { title: string } }[] }) => picks.picks.map((p) => p.movie.title).sort();

  it("offers nothing until Curatorr has read what the kid may open", async () => {
    const store = tempStore();
    const cartoon = movie({ title: 'Cartoon', jellyfinId: 'jf-cartoon' });
    store.replaceMovies([cartoon, movie({ title: 'Grown-up', jellyfinId: 'jf-grown-up' })], Date.now());
    const kid = jellyfinKid(store);
    expect((await recommendFor(store, [store.profileRow(kid)!], {})).picks).toEqual([]);
    expect(likeSeeds(store, [store.profileRow(kid)!], 'o')).toEqual([]);

    canOpen(store, kid, [cartoon]);
    expect(titles(await recommendFor(store, [store.profileRow(kid)!], {}))).toEqual(['Cartoon']);
  });

  it("keeps to the kid's libraries even when no movie matched Jellyfin", async () => {
    const store = tempStore();
    const cartoon = movie({ title: 'Cartoon' });
    store.replaceMovies([cartoon, movie({ title: 'Grown-up' })], Date.now());
    const kid = jellyfinKid(store);
    canOpen(store, kid, [cartoon]);
    expect(titles(await recommendFor(store, [store.profileRow(kid)!], {}))).toEqual(['Cartoon']);
  });

  it("goes by Jellyfin's limit, not by Curatorr's table of ratings, once it's read", async () => {
    const store = tempStore();
    const cartoon = movie({ title: 'Cartoon', certification: 'Tous publics', jellyfinId: 'jf-cartoon' });
    store.replaceMovies([cartoon, movie({ title: 'Grown-up', certification: 'G', jellyfinId: 'jf-grown-up' })], Date.now());
    const kid = jellyfinKid(store, 'little_kid');
    canOpen(store, kid, [cartoon]);
    expect(titles(await recommendFor(store, [store.profileRow(kid)!], {}))).toEqual(['Cartoon']);
    // Another limit in Jellyfin: nothing until what it allows is read.
    jellyfinKid(store, 'teen');
    expect(titles(await recommendFor(store, [store.profileRow(kid)!], {}))).toEqual([]);
  });

  it("won't start \"Something like…\" from a movie in a library the kid can't open", async () => {
    const store = tempStore();
    const cartoon = movie({ title: 'Cartoon', jellyfinId: 'jf-cartoon' });
    const grownUp = movie({ title: 'Grown-up', jellyfinId: 'jf-grown-up' });
    store.replaceMovies([cartoon, grownUp], Date.now());
    const kid = jellyfinKid(store);
    canOpen(store, kid, [cartoon]);
    await expect(similarFor(store, [store.profileRow(kid)!], grownUp.id)).rejects.toThrow('Movie not found');
    expect(likeSeeds(store, [store.profileRow(kid)!], 'o').map((s) => s.title)).toEqual(['Cartoon']);
  });
});

describe('Surprise me', () => {
  it('deals the ten best picks in a drawn order, while answers keep the ranking', async () => {
    const store = tempStore();
    // Critics and audiences both five points apart, more than the daily jitter can reorder, listed best first.
    const movies = Array.from({ length: 15 }, (_, i) =>
      movie({ ratings: { rt: 99 - i * 5, imdb: 7.95 - i / 4, tmdb: null, metacritic: null } }),
    );
    store.replaceMovies(movies, Date.now());
    const row = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const ids = async (c: Criteria) => (await recommendFor(store, [row], c)).picks.map((p) => p.movie.id);
    const best = movies.map((m) => m.id);

    const surprise = await ids({ genre: null, theme: null, mood: null, time: null });
    // Drawn in rank order only once in 10! draws.
    expect(surprise.slice(0, 10)).not.toEqual(best.slice(0, 10));
    expect(surprise.slice(0, 10).sort((a, b) => a - b)).toEqual(best.slice(0, 10));
    expect(surprise.slice(10)).toEqual(best.slice(10, 12));
    expect(await ids({ genre: 'Action' })).toEqual(best.slice(0, 12));
  });
});

describe('Just arrived', () => {
  it('picks from what arrived lately, best first rather than shuffled', async () => {
    const store = tempStore();
    const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    // Twelve new arrivals, critics and audiences both five points apart (more than the daily jitter can
    // reorder), listed best first, and an older movie rated above them all.
    const fresh = Array.from({ length: 12 }, (_, i) =>
      movie({ arrivedAt: ago(10), ratings: { rt: 98 - i * 5, imdb: 7.9 - i / 4, tmdb: null, metacritic: null } }),
    );
    const old = movie({ arrivedAt: ago(90), ratings: { rt: 100, imdb: 8, tmdb: null, metacritic: null } });
    store.replaceMovies([...fresh, old], Date.now());
    const row = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const { picks } = await recommendFor(store, [row], { shelf: 'new' });
    expect(picks.map((p) => p.movie.id)).toEqual(fresh.map((m) => m.id));
  });
});

describe('taste', () => {
  it('counts a "Seen it" as Seen it once the media server shows it watched', () => {
    const store = tempStore();
    const film = movie();
    store.replaceMovies([film], Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const at = Date.now();
    store.setFeedbackSynced(store.addFeedback(alex.id, film.id, 'seen', at));
    // The next sync reads the mark back from Plex, which dated the watch the same second.
    store.replaceWatched(alex.id, [{ movieId: film.id, viewedAt: at - 1000 }], at);
    const d = profileData(store, alex);
    expect(tasteEvents(d.watched, d.feedback)).toEqual([{ movieId: film.id, at, weight: 0.3 }]);
  });
});

describe('what they said of a movie ("How was it?")', () => {
  const DAY = 86_400_000;
  const titles = (res: { picks: { movie: { title: string } }[] }) => res.picks.map((p) => p.movie.title).sort();
  /** A saga of three parts and another movie, on Plex or without a media server, and Alex and Sam. */
  function home({ plex = false } = {}) {
    const store = tempStore();
    if (plex) store.update('plex', { adminToken: 'token', machineId: 'machine', serverUrl: 'http://127.0.0.1:9' });
    const named = (title: string, extra: Partial<StoredMovie> = {}) =>
      movie({ title, plexRatingKey: plex ? title : null, plexSlug: '', plexGuid: '', ...extra });
    const part = (n: number) => named(`Part ${n}`, { saga: { id: 5, title: 'Saga', part: n, parts: 3 } });
    const [one, two, three, other] = [part(1), part(2), part(3), named('Other', { certification: 'R' })];
    store.replaceMovies([one, two, three, other], Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const sam = store.profileRow(store.createLocalProfile('Sam'))!;
    const offered = async (...rows: ProfileRow[]) => titles(await recommendFor(store, rows, {}));
    return { store, one, two, three, other, alex, sam, offered };
  }

  it('says they watched it when there is no media server to ask', async () => {
    const { store, one, other, alex, offered } = home();
    expect(await offered(alex)).toEqual(['Other', 'Part 1']);
    store.addFeedback(alex.id, one.id, 'fine');
    // Out, like a watched movie, and the saga goes on.
    expect(await offered(alex)).toEqual(['Other', 'Part 2']);
    // Closing the question says nothing of the movie.
    store.addFeedback(alex.id, other.id, 'dismissed');
    expect(await offered(alex)).toEqual(['Other', 'Part 2']);
  });

  it('goes by the media server when there is one, except for a movie that was not for them', async () => {
    const { store, one, other, alex, offered } = home({ plex: true });
    // Marked unwatched in Plex since, to see it again.
    store.addFeedback(alex.id, one.id, 'loved');
    expect(await offered(alex)).toEqual(['Other', 'Part 1']);
    store.addFeedback(alex.id, other.id, 'disliked');
    expect(await offered(alex)).toEqual(['Part 1']);
  });

  it("never offers a movie that wasn't for one of them again, also when watched movies may come up", async () => {
    const { store, one, other, alex, sam, offered } = home();
    store.update('app', { includeWatched: true });
    const longAgo = Date.now() - 400 * DAY;
    store.addFeedback(alex.id, one.id, 'loved', longAgo);
    store.addFeedback(sam.id, other.id, 'disliked', longAgo);
    expect(await offered(alex)).toEqual(['Other', 'Part 1', 'Part 2']);
    expect(await offered(alex, sam)).not.toContain('Other');
  });

  it("doesn't push the next part of a saga after one that wasn't for them", async () => {
    const { store, one, alex, sam } = home();
    const chips = async (...rows: ProfileRow[]) =>
      (await recommendFor(store, rows, {})).picks.find((p) => p.movie.title === 'Part 2')!.reasons.map((r) => r.label);
    for (const row of [alex, sam]) store.addFeedback(row.id, one.id, 'fine');
    expect(await chips(alex)).toContain('Next in Saga');
    store.saveReply(alex.id, one.id, 'disliked');
    expect(await chips(alex)).not.toContain('Next in Saga');
    expect(await chips(sam, alex)).not.toContain('Next in Saga');
    expect(await chips(sam)).toContain('Next in Saga');
  });

  it('decides which movies "Something like…" starts from', () => {
    const { store, one, two, other, alex, sam } = home();
    store.addFeedback(alex.id, one.id, 'loved');
    store.addFeedback(alex.id, two.id, 'seen', Date.now() - DAY);
    store.addFeedback(sam.id, other.id, 'disliked');
    const seeds = (rows: ProfileRow[], q = '') => likeSeeds(store, rows, q).map((s) => s.title);
    expect(seeds([alex])).toEqual(['Part 1', 'Part 2']);
    expect(seeds([alex, sam])).toEqual(['Part 1', 'Part 2']);
    // Still there for whoever looks for it.
    expect(seeds([alex, sam], 'oth')).toEqual(['Other']);
    // Dated by the watch where there is one, not by when they said how it was.
    store.replaceWatched(alex.id, [{ movieId: one.id, viewedAt: Date.now() - 2 * DAY }], Date.now());
    expect(seeds([alex])).toEqual(['Part 2', 'Part 1']);
  });

  it('starts "Something like…" from what they ticked in "Which have you seen?" only after the rest', () => {
    const { store, one, two, other, alex } = home({ plex: true });
    store.addFeedback(alex.id, one.id, 'seen', Date.now() - 200 * DAY);
    for (const m of [two, other]) store.addFeedback(alex.id, m.id, 'seen', Date.now(), true);
    const seeds = () => likeSeeds(store, [alex]).map((s) => s.title);
    expect(seeds()).toEqual(['Part 1', 'Other', 'Part 2']);
    // Plex dated its copy of a tick today.
    store.db.exec('UPDATE feedback SET plex_synced = 1 WHERE long_ago = 1');
    store.replaceWatched(alex.id, [{ movieId: two.id, viewedAt: Date.now() }], Date.now());
    expect(seeds()).toEqual(['Part 1', 'Other', 'Part 2']);
  });

  it('is asked on the first question only, about movies everyone picking may see', () => {
    const { store, one, other, alex } = home();
    const teen = store.profileRow(store.createLocalProfile('Teen', { restriction: 'teen' }))!;
    for (const row of [alex, teen]) {
      store.addWatched(row.id, one.id, Date.now() - 2 * DAY);
      store.addWatched(row.id, other.id, Date.now() - DAY);
    }
    const asked = (...rows: ProfileRow[]) =>
      optionsFor(store, rows, 'genre', {}).howWasIt!.map((q) => [q.profileId, q.movie.title]);
    expect(asked(alex)).toEqual([[alex.id, 'Other'], [alex.id, 'Part 1']]);
    expect(asked(alex, teen)).toEqual([[alex.id, 'Part 1'], [teen.id, 'Part 1']]);
    expect(optionsFor(store, [alex], 'theme', { genre: 'Action' })).not.toHaveProperty('howWasIt');
  });
});

describe('looking up Plex ids for picks', () => {
  /** A Plex server answering with `handler`, and how many requests it got. */
  async function plexServer(handler: RequestListener) {
    const counter = { requests: 0 };
    const server = createServer((req, res) => {
      counter.requests++;
      handler(req, res);
    });
    const serverUrl = await listen(server);
    cleanups.push(() => server.close());
    const store = tempStore();
    store.update('plex', { adminToken: 'token', machineId: 'machine', serverUrl });
    store.replaceMovies([movie({ plexRatingKey: '1' }), movie({ plexRatingKey: '2' })], Date.now());
    return { store, counter };
  }

  it("stops asking a Plex server it can't reach for a while, so picks don't wait on it", async () => {
    const { store, counter } = await plexServer((req) => req.socket.destroy());
    await ensurePlexIds(store, store.movies());
    expect(counter.requests).toBe(2);
    await ensurePlexIds(store, store.movies());
    expect(counter.requests).toBe(2);
  });

  it('keeps looking up the others when one item is gone', async () => {
    const { store, counter } = await plexServer((req, res) => {
      const found = req.url === '/library/metadata/2';
      res.writeHead(found ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(found ? { MediaContainer: { Metadata: [{ ratingKey: '2', slug: 'two' }] } } : {}));
    });
    await ensurePlexIds(store, store.movies());
    expect(Object.fromEntries(store.movies().map((m) => [m.plexRatingKey, m.plexSlug]))).toEqual({ 1: null, 2: 'two' });
    await ensurePlexIds(store, store.movies());
    expect(counter.requests).toBe(3);
  });
});

describe('picking for a whole screen of answers', () => {
  /** Four movies, and Alex and Sam. */
  function home() {
    const store = tempStore();
    const films = Array.from({ length: 4 }, (_, i) => movie({ title: `Film ${i + 1}` }));
    store.replaceMovies(films, Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const sam = store.profileRow(store.createLocalProfile('Sam'))!;
    // The first read of the Plex settings saves their defaults, a write of its own.
    store.get('plex');
    return { store, films, alex, sam };
  }
  // Each request reads its profiles anew.
  const fresh = (store: Store, ...rows: ProfileRow[]) => rows.map((r) => store.profileRow(r.id)!);

  it('works a group out once for all the answers of a screen, each at its own moment', () => {
    const { store, alex } = home();
    const now = Date.now();
    const first = pickingFor(store, fresh(store, alex), now);
    const again = pickingFor(store, fresh(store, alex), now + 1000);
    expect(again.picking.eligible).toBe(first.picking.eligible);
    expect([first.picking.opts.now, again.picking.opts.now]).toEqual([now, now + 1000]);
  });

  it('changes the very next answer after a mark, an Undo, a profile read, a setting or a sync', async () => {
    const { store, films, alex } = home();
    const total = () => optionsFor(store, fresh(store, alex), 'genre', {}).total;
    expect(total()).toBe(4);
    store.addFeedback(alex.id, films[0]!.id, 'seen');
    expect(total()).toBe(3);
    store.deleteMarks(alex.id, films[0]!.id, 'seen');
    expect(total()).toBe(4);
    store.replaceWatched(alex.id, [{ movieId: films[1]!.id, viewedAt: Date.now() - 1000 }], Date.now());
    expect(total()).toBe(3);
    store.replaceWatched(alex.id, [{ movieId: films[1]!.id, viewedAt: Date.now() - 400 * 86_400_000 }], Date.now());
    expect(total()).toBe(3);
    store.update('app', { includeWatched: true });
    expect(total()).toBe(4);
    store.replaceMovies([...films, movie({ title: 'Film 5' })], Date.now());
    expect(total()).toBe(5);
    store.replaceRequests([{ profileId: alex.id, movieId: films[2]!.id, requestedAt: Date.now() }]);
    const requested = async () => {
      const { picks } = await recommendFor(store, fresh(store, alex), {});
      return picks.some((p) => p.reasons.some((r) => r.kind === 'requested'));
    };
    expect(await requested()).toBe(true);
    store.update('app', { boostRequests: false });
    expect(await requested()).toBe(false);
  });

  it('keeps a group apart from its members, and from the same people in another order', () => {
    const { store, films, alex, sam } = home();
    store.replaceWatchlist(alex.id, [films[0]!.id]);
    store.replaceWatchlist(sam.id, [films[0]!.id]);
    const now = Date.now();
    const [a, ab, ba] = [[alex], [alex, sam], [sam, alex]].map((rows) => pickingFor(store, fresh(store, ...rows), now));
    expect(new Set([a, ab, ba].map((p) => p!.picking.eligible)).size).toBe(3);
    // The order says whose name comes first on a chip.
    expect(ab!.picking.opts.wantedBy?.get(films[0]!.id)?.watchlist).toEqual(['Alex', 'Sam']);
    expect(ba!.picking.opts.wantedBy?.get(films[0]!.id)?.watchlist).toEqual(['Sam', 'Alex']);
  });

  it("counts tonight's watch in taste from the next evening, with nothing written in between", () => {
    const { store, films, alex } = home();
    const evening = new Date(2026, 9, 20, 21).getTime();
    store.replaceWatched(alex.id, [{ movieId: films[0]!.id, viewedAt: evening - 60 * 60 * 1000 }], evening);
    const confidence = (now: number) =>
      (pickingFor(store, fresh(store, alex), now, { taste: true }).picking.opts.taste as TasteProfile).confidence;
    expect(confidence(evening)).toBe(0);
    // 5 am, past the 4 am turnover: one watch of the ten that make taste count for half.
    expect(confidence(evening + 8 * 60 * 60 * 1000)).toBeCloseTo(1 / 11, 10);
  });

  it('keeps four groups at most, dropping the one asked for longest ago', () => {
    const { store } = home();
    const people = ['A', 'B', 'C', 'D', 'E'].map((name) => store.profileRow(store.createLocalProfile(name))!);
    const now = Date.now();
    const first = people.map((p) => pickingFor(store, fresh(store, p), now).picking.eligible);
    expect(pickingFor(store, fresh(store, people[4]!), now).picking.eligible).toBe(first[4]);
    expect(pickingFor(store, fresh(store, people[0]!), now).picking.eligible).not.toBe(first[0]);
  });
});

describe('the Watchlist shortcut', () => {
  /** Alex, with three movies saved in Curatorr and one on Plex's watchlist, and Kids with one the owner saved too. */
  function savers() {
    const store = tempStore();
    const films = Array.from({ length: 7 }, (_, i) => movie({ title: `Film ${i + 1}`, certification: i < 2 ? 'PG' : 'R' }));
    store.replaceMovies(films, Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const kids = store.profileRow(store.createLocalProfile('Kids', { restriction: 'older_kid' }))!;
    for (const i of [1, 2, 3]) store.addFeedback(alex.id, films[i]!.id, 'later');
    store.replaceWatchlist(alex.id, [films[4]!.id]);
    for (const i of [0, 1]) store.addFeedback(kids.id, films[i]!.id, 'later');
    const picks = async (rows: ProfileRow[]) => (await recommendFor(store, rows, { shelf: 'watchlist' })).picks;
    const titles = async (rows: ProfileRow[]) => (await picks(rows)).map((p) => p.movie.title).sort();
    const tile = (rows: ProfileRow[]) =>
      optionsFor(store, rows, 'genre', {}).shelves!.find((s) => s.id === 'watchlist')?.count;
    return { store, films, alex, kids, picks, titles, tile };
  }

  it('offers what is on their watchlist, wherever it was saved, and follows their marks', async () => {
    const { store, films, alex, picks, titles, tile } = savers();
    expect(await titles([alex])).toEqual(['Film 2', 'Film 3', 'Film 4', 'Film 5']);
    expect((await picks([alex])).every((p) => p.onWatchlistOf.includes(alex.id))).toBe(true);
    expect(tile([alex])).toBe(4);
    store.addFeedback(alex.id, films[1]!.id, 'seen');
    store.replaceWatchlist(alex.id, []);
    expect(await titles([alex])).toEqual(['Film 3', 'Film 4']);
    expect(tile([alex])).toBeUndefined();
  });

  it("puts everyone's watchlists together, keeps to their limits, and leads with what they all saved", async () => {
    const { store, alex, kids, picks, titles, tile } = savers();
    // Kids may only see two of the movies, and both are on theirs.
    expect(await titles([alex, kids])).toEqual(['Film 1', 'Film 2']);
    expect(tile([alex, kids])).toBeUndefined();
    const [first, second] = await picks([alex, kids]);
    expect(first!.reasons[0]!.label).toBe("On Alex's and Kids's watchlists");
    expect(second!.reasons[0]!.label).toBe("On Kids's watchlist");
    const sam = store.profileRow(store.createLocalProfile('Sam'))!;
    expect(await titles([sam])).toEqual([]);
    expect(tile([sam, alex])).toBe(4);
  });
});

describe('ruling out a genre', () => {
  /** Films of a few genres, and Alex, who never wants horror, with Sam, who doesn't mind. */
  function horrorHater(...more: StoredMovie[]) {
    const store = tempStore();
    const library = [
      movie({ title: 'Alien', genres: ['Horror', 'Science Fiction'] }),
      movie({ title: 'Hereditary', genres: ['Horror'], keywords: ['family'] }),
      movie({ title: 'It Follows', genres: ['Horror'] }),
      movie({ title: 'Arrival', genres: ['Science Fiction'], keywords: ['family'] }),
      movie({ title: 'Up', genres: ['Family'] }),
      ...more,
    ];
    store.replaceMovies(library, Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const sam = store.profileRow(store.createLocalProfile('Sam'))!;
    store.setRuledOut(alex.id, 'Horror', true);
    const id = (title: string) => library.find((m) => m.title === title)!.id;
    const titlesOf = (res: { picks: { movie: { title: string } }[] }) => res.picks.map((p) => p.movie.title).sort();
    const titles = async (rows: ProfileRow[], c: Criteria = {}) => titlesOf(await recommendFor(store, rows, c));
    const watched = (row: ProfileRow, title: string, daysAgo: number) =>
      store.replaceWatched(row.id, [{ movieId: id(title), viewedAt: Date.now() - daysAgo * 86_400_000 }], Date.now());
    return { store, alex, sam, id, titles, titlesOf, watched };
  }

  it('keeps it out of their picks and their questions, and of any group they are in', async () => {
    const { store, alex, sam, titles } = horrorHater();
    expect(await titles([alex])).toEqual(['Arrival', 'Up']);
    expect(await titles([sam])).toEqual(['Alien', 'Arrival', 'Hereditary', 'It Follows', 'Up']);
    expect(await titles([sam, alex])).toEqual(['Arrival', 'Up']);
    const genres = (rows: ProfileRow[]) => optionsFor(store, rows, 'genre', {}).options.map((o) => o.id);
    expect(genres([sam])).toEqual(['Horror']);
    expect(genres([alex])).toEqual([]);
    expect(genres([sam, alex])).toEqual([]);
    // Each adds their own.
    store.setRuledOut(sam.id, 'Family', true);
    expect(await titles([sam, alex])).toEqual(['Arrival']);
  });

  it('brings it back at once when it is let back in', async () => {
    const { store, alex, titles } = horrorHater();
    // Twice is the same as once.
    store.setRuledOut(alex.id, 'Horror', true);
    expect(await titles([alex])).not.toContain('Alien');
    store.setRuledOut(alex.id, 'Horror', false);
    expect(await titles([alex])).toContain('Alien');
  });

  it('counts for what they saved and for watching again too', async () => {
    const { store, alex, sam, id, titles, watched } = horrorHater();
    store.addFeedback(alex.id, id('Alien'), 'later');
    store.addFeedback(alex.id, id('Up'), 'later');
    expect(await titles([alex], { shelf: 'watchlist' })).toEqual(['Up']);
    watched(sam, 'Hereditary', 400);
    expect(await titles([sam], { shelf: 'again' })).toEqual(['Hereditary']);
    store.setRuledOut(sam.id, 'Horror', true);
    expect(await titles([sam], { shelf: 'again' })).toEqual([]);
  });

  it('is never in "Something like…", nor among the movies it suggests starting from, though a search finds them', async () => {
    const { store, alex, id, titlesOf, watched } = horrorHater();
    watched(alex, 'Hereditary', 3);
    expect(likeSeeds(store, [alex])).toEqual([]);
    expect(likeSeeds(store, [alex], 'hered').map((m) => m.title)).toEqual(['Hereditary']);
    expect(titlesOf(await similarFor(store, [alex], id('Hereditary')))).toEqual(['Arrival']);
    store.setRuledOut(alex.id, 'Horror', false);
    expect(likeSeeds(store, [alex]).map((m) => m.title)).toEqual(['Hereditary']);
  });

  it("doesn't let a part that is out hold back the next one, and still goes on from one they've seen", async () => {
    const part = (n: number, genres: string[]) =>
      movie({ title: `Part ${n}`, genres, saga: { id: 3, title: 'Saga', part: n, parts: 3 } });
    const { store, alex, sam, id, titles, watched } = horrorHater(part(1, ['Horror']), part(2, ['Comedy']), part(3, ['Comedy']));
    expect(await titles([alex])).toEqual(['Arrival', 'Part 2', 'Up']);
    expect(await titles([sam])).toContain('Part 1');
    expect(await titles([sam])).not.toContain('Part 2');
    watched(alex, 'Part 1', 3);
    const next = (await recommendFor(store, [alex], {})).picks.find((p) => p.movie.id === id('Part 2'))!;
    expect(next.reasons.map((r) => r.label)).toContain('Next in Saga');
  });

  it("lists the library's genres in order, with only the movies they may see, and keeps the ones ruled out", () => {
    const { store, alex } = horrorHater(movie({ title: 'Saw', genres: ['Horror', 'Crime'], certification: 'R' }));
    expect(genresFor(store, alex)).toEqual([
      { id: 'Crime', movies: 1, ruledOut: false },
      { id: 'Family', movies: 1, ruledOut: false },
      { id: 'Horror', movies: 4, ruledOut: true },
      { id: 'Science Fiction', movies: 2, ruledOut: false },
    ]);
    const kids = store.profileRow(store.createLocalProfile('Kids', { restriction: 'older_kid' }))!;
    store.replaceMovies([movie({ title: 'Saw', genres: ['Horror'], certification: 'R' }), movie({ genres: ['Drama'], certification: 'G' })], Date.now());
    expect(genresFor(store, kids)).toEqual([{ id: 'Drama', movies: 1, ruledOut: false }]);
    store.replaceMovies([movie({ genres: ['Drama'] })], Date.now());
    expect(genresFor(store, alex)).toEqual([
      { id: 'Drama', movies: 1, ruledOut: false },
      { id: 'Horror', movies: 0, ruledOut: true },
    ]);
  });

  it('moves with the marks to whoever connects a media server, and goes with its profile', () => {
    const { store, alex } = horrorHater();
    const owner = store.upsertPlexProfile({
      plexUserId: 1, name: 'Owner', avatarUrl: null, isAdmin: true, restrictionProfile: null, pinProtected: false,
    });
    store.setRuledOut(owner, 'Horror', true);
    store.setRuledOut(alex.id, 'War', true);
    store.handOverLocalProfile(owner);
    expect(store.ruledOut(owner)).toEqual(new Set(['Horror', 'War']));
    expect(store.ruledOut(alex.id)).toEqual(new Set());
  });
});

describe('watching again', () => {
  /** Six movies Alex saw over a year ago, one of them with a Never, and one that's new. */
  function rewatcher() {
    const store = tempStore();
    const seen = Array.from({ length: 6 }, (_, i) => movie({ title: `Old ${i + 1}`, certification: i ? 'R' : 'PG' }));
    store.replaceMovies([...seen, movie({ title: 'New' })], Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const longAgo = Date.now() - 400 * 86_400_000;
    const history = seen.map((m) => ({ movieId: m.id, viewedAt: longAgo }));
    store.replaceWatched(alex.id, history, Date.now());
    store.addFeedback(alex.id, seen[5]!.id, 'never');
    const titles = async (rows: ProfileRow[], c: Criteria = {}) =>
      (await recommendFor(store, rows, c)).picks.map((p) => p.movie.title).sort();
    const tile = (rows: ProfileRow[]) => optionsFor(store, rows, 'genre', {}).shelves!.find((s) => s.id === 'again')?.count;
    return { store, seen, alex, history, titles, tile };
  }
  const again: Criteria = { shelf: 'again' };

  it('has a shortcut of its own, and leaves the usual picks as they are', async () => {
    const { store, seen, alex, history, titles, tile } = rewatcher();
    expect(await titles([alex], again)).toEqual(['Old 1', 'Old 2', 'Old 3', 'Old 4', 'Old 5']);
    expect(tile([alex])).toBe(5);
    expect(await titles([alex])).toEqual(['New']);
    // Watched again since: it rests from then on.
    store.replaceWatched(alex.id, [...history.slice(1), { movieId: seen[0]!.id, viewedAt: Date.now() - 1000 }], Date.now());
    expect(await titles([alex], again)).toEqual(['Old 2', 'Old 3', 'Old 4', 'Old 5']);
  });

  it('keeps to the limits of whoever is watching, and to what everyone has seen', async () => {
    const { store, alex, history, titles, tile } = rewatcher();
    const kids = store.profileRow(store.createLocalProfile('Kids', { restriction: 'older_kid' }))!;
    expect(await titles([alex, kids], again)).toEqual([]);
    store.replaceWatched(kids.id, history, Date.now());
    expect(await titles([alex, kids], again)).toEqual(['Old 1']);
    expect(tile([alex, kids])).toBeUndefined();
  });

  it('brings nothing back, on a tile or for a group, while that is turned off', async () => {
    const { store, alex, titles, tile } = rewatcher();
    const sam = store.profileRow(store.createLocalProfile('Sam'))!;
    expect(await titles([alex, sam])).toEqual(['New', 'Old 1', 'Old 2', 'Old 3', 'Old 4', 'Old 5']);
    store.update('app', { watchAgain: false });
    expect(await titles([alex, sam])).toEqual(['New']);
    expect(await titles([alex], again)).toEqual([]);
    expect(tile([alex])).toBeUndefined();
    // Sam hasn't seen any of them.
    expect(await titles([sam])).toEqual(['New', 'Old 1', 'Old 2', 'Old 3', 'Old 4', 'Old 5', 'Old 6']);
  });

  it('works out what comes back anew each evening', () => {
    const { store, seen, alex } = rewatcher();
    const evening = new Date(2026, 9, 20, 21).getTime();
    store.replaceWatched(alex.id, [{ movieId: seen[0]!.id, viewedAt: evening - 300 * 86_400_000 }], evening);
    const back = (now: number) => pickingFor(store, [alex], now).picking.opts.again!.map((m) => m.title);
    // The first read of the Plex settings saves their defaults, a write of its own.
    store.get('plex');
    expect(back(evening)).toEqual([]);
    // 5 am, past the 4 am turnover, with nothing written in between.
    expect(back(evening + 8 * 60 * 60 * 1000)).toEqual(['Old 1']);
  });
});

describe('watching together', () => {
  const titles = (res: { picks: { movie: { title: string } }[] }) => res.picks.map((p) => p.movie.title).sort();
  /** A library of five, and Alex, Sam and Kids, who may only see G and PG. */
  function household() {
    const store = tempStore();
    const named = (title: string, extra: Partial<StoredMovie> = {}) => movie({ title, ...extra });
    const library = {
      heat: named('Heat', { certification: 'R' }),
      up: named('Up', { certification: 'PG' }),
      coco: named('Coco', { certification: 'PG' }),
      jaws: named('Jaws', { certification: 'PG' }),
      alien: named('Alien', { certification: 'R' }),
    };
    store.replaceMovies(Object.values(library), Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const sam = store.profileRow(store.createLocalProfile('Sam'))!;
    const kids = store.profileRow(store.createLocalProfile('Kids', { restriction: 'older_kid' }))!;
    return { store, library, alex, sam, kids };
  }

  it("leaves out what anyone saw lately, or marked Never", async () => {
    const { store, library, alex, sam } = household();
    store.replaceWatched(alex.id, [{ movieId: library.heat.id, viewedAt: Date.now() - 1000 }], Date.now());
    store.addFeedback(sam.id, library.up.id, 'seen');
    store.addFeedback(sam.id, library.coco.id, 'never');
    expect(titles(await recommendFor(store, [alex, sam], {}))).toEqual(['Alien', 'Jaws']);
    expect(titles(await recommendFor(store, [sam], {}))).toEqual(['Alien', 'Heat', 'Jaws']);
  });

  it("keeps to the strictest member's limits", async () => {
    const { store, alex, kids } = household();
    expect(titles(await recommendFor(store, [alex, kids], {}))).toEqual(['Coco', 'Jaws', 'Up']);
  });

  it('brings back what only some of them have seen after ten months, and says who', async () => {
    const { store, library, alex, sam } = household();
    const ago = (days: number) => Date.now() - days * 86_400_000;
    store.replaceWatched(alex.id, [{ movieId: library.heat.id, viewedAt: ago(400) }], Date.now());
    store.addFeedback(sam.id, library.up.id, 'seen', ago(400));
    store.addFeedback(sam.id, library.coco.id, 'seen', ago(200));
    const { picks } = await recommendFor(store, [alex, sam], {});
    expect(titles({ picks })).toEqual(['Alien', 'Heat', 'Jaws', 'Up']);
    const chips = (title: string) =>
      picks.find((p) => p.movie.title === title)!.reasons.filter((r) => r.kind === 'again').map((r) => r.label);
    expect(['Alien', 'Heat', 'Up'].map(chips)).toEqual([[], ['Alex has seen this'], ['Sam has seen this']]);
    // Only shortcuts offer what everyone has seen, and there's nothing of that yet.
    expect(pickingFor(store, [alex, sam], Date.now()).picking.opts.again).toEqual([]);
    // On their own, nobody gets back what they have seen.
    expect(titles(await recommendFor(store, [alex], {}))).toEqual(['Alien', 'Coco', 'Jaws', 'Up']);
    expect(titles(await recommendFor(store, [sam], {}))).toEqual(['Alien', 'Heat', 'Jaws']);
    // Someone's Never counts for everyone, however long ago the other saw it.
    store.addFeedback(sam.id, library.heat.id, 'never');
    expect(titles(await recommendFor(store, [alex, sam], {}))).toEqual(['Alien', 'Jaws', 'Up']);
  });

  /** A saga of three parts and another movie; Alex has seen part 1. */
  function startedSaga() {
    const store = tempStore();
    const part = (n: number) => movie({ title: `Saga ${n}`, saga: { id: 9, title: 'Saga', part: n, parts: 3 } });
    const parts = [part(1), part(2), part(3)];
    store.replaceMovies([...parts, movie({ title: 'Other' })], Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const sam = store.profileRow(store.createLocalProfile('Sam'))!;
    const watch = (row: ProfileRow, ...seen: StoredMovie[]) => watchedAgo(1, row, ...seen);
    const watchedAgo = (days: number, row: ProfileRow, ...seen: StoredMovie[]) =>
      store.replaceWatched(
        row.id,
        seen.map((m) => ({ movieId: m.id, viewedAt: Date.now() - days * 86_400_000 })),
        Date.now(),
      );
    watch(alex, parts[0]!);
    return { store, parts, alex, sam, watch, watchedAgo };
  }

  it('goes on past a part only some of them have seen', async () => {
    const { store, alex, sam } = startedSaga();
    expect(titles(await recommendFor(store, [alex], {}))).toEqual(['Other', 'Saga 2']);
    expect(titles(await recommendFor(store, [sam], {}))).toEqual(['Other', 'Saga 1']);
    expect(titles(await recommendFor(store, [alex, sam], {}))).toEqual(['Other', 'Saga 2']);
  });

  it('offers a part only some of them saw long ago beside the first one new to everyone', async () => {
    const { store, parts, alex, sam, watchedAgo } = startedSaga();
    watchedAgo(400, alex, parts[0]!, parts[1]!);
    // Part 2 waits for part 1, which Sam hasn't seen.
    expect(titles(await recommendFor(store, [alex, sam], {}))).toEqual(['Other', 'Saga 1', 'Saga 3']);
  });

  it('carries on from the last part everyone has seen', async () => {
    const { store, parts, alex, sam, watch } = startedSaga();
    watch(alex, parts[0]!, parts[1]!);
    watch(sam, parts[0]!);
    const picks = (await recommendFor(store, [alex, sam], {})).picks;
    expect(picks.map((p) => p.movie.title).sort()).toEqual(['Other', 'Saga 3']);
    expect(picks.find((p) => p.movie.title === 'Saga 3')!.reasons).toContainEqual({ kind: 'saga', label: 'Next in Saga' });
  });

  it('offers the part again when watched movies may come up, once it was long enough ago', async () => {
    const { store, parts, alex, sam, watchedAgo } = startedSaga();
    store.update('app', { includeWatched: true });
    expect(titles(await recommendFor(store, [alex, sam], {}))).toEqual(['Other', 'Saga 2']);
    watchedAgo(400, alex, parts[0]!);
    expect(titles(await recommendFor(store, [alex, sam], {}))).toEqual(['Other', 'Saga 1']);
  });

  it("counts anyone's watchlist and requests, and says whose", async () => {
    const { store, library, alex, sam } = household();
    store.replaceWatchlist(sam.id, [library.jaws.id]);
    store.replaceRequests([{ profileId: sam.id, movieId: library.alien.id, requestedAt: Date.now() }]);
    const picks = (await recommendFor(store, [alex, sam], {})).picks;
    const reasons = (title: string) => picks.find((p) => p.movie.title === title)!.reasons;
    expect(reasons('Jaws')).toContainEqual({ kind: 'watchlist', label: "On Sam's watchlist" });
    expect(reasons('Alien')).toContainEqual({ kind: 'requested', label: 'Sam requested this' });
    const alone = (await recommendFor(store, [alex], {})).picks;
    expect(alone.find((p) => p.movie.title === 'Jaws')!.reasons.some((r) => r.kind === 'watchlist')).toBe(false);
  });

  it('treats a movie someone else in the household asked for as news when it arrives', async () => {
    const { store, library, alex, sam, kids } = household();
    const now = Date.now();
    store.replaceMovies([{ ...library.up, arrivedAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString() }], now);
    store.replaceRequests([{ profileId: kids.id, movieId: library.up.id, requestedAt: now }]);
    const added = async (rows: typeof alex[]) =>
      (await recommendFor(store, rows, {})).picks[0]!.reasons.some((r) => r.kind === 'added');
    expect(await added([alex])).toBe(true);
    expect(await added([alex, sam])).toBe(true);
  });
});

describe('including movies already watched', () => {
  const DAY = 86_400_000;
  /** Heat, watched `days` ago by Alex (null: no date), beside two movies that are new to both. */
  function home() {
    const store = tempStore();
    const [heat, up, jaws] = [movie({ title: 'Heat' }), movie({ title: 'Up' }), movie({ title: 'Jaws' })];
    store.replaceMovies([heat, up, jaws], Date.now());
    const alex = store.profileRow(store.createLocalProfile('Alex', { admin: true }))!;
    const sam = store.profileRow(store.createLocalProfile('Sam'))!;
    const watched = (row: ProfileRow, days: number | null) =>
      store.replaceWatched(row.id, [{ movieId: heat.id, viewedAt: days == null ? null : Date.now() - days * DAY }], Date.now());
    const offered = async (...rows: ProfileRow[]) =>
      (await recommendFor(store, rows, {})).picks.some((p) => p.movie.title === 'Heat');
    return { store, heat, up, alex, sam, watched, offered };
  }

  it('is off until someone turns it on', async () => {
    const { store, alex, watched, offered } = home();
    expect(store.get('app').includeWatched).toBe(false);
    watched(alex, 400);
    expect(await offered(alex)).toBe(false);
  });

  it('leaves out what was watched in the last ten months, whether or not movies come back to watch again', async () => {
    const { store, heat, up, alex, watched, offered } = home();
    for (const watchAgain of [true, false]) {
      store.update('app', { includeWatched: true, watchAgain });
      const by: [days: number | null, offered: boolean][] = [[1, false], [30, false], [298, false], [302, true], [null, true]];
      for (const [days, back] of by) {
        watched(alex, days);
        expect(await offered(alex), `${days} days ago`).toBe(back);
        const alike = (await similarFor(store, [alex], up.id)).picks.map((p) => p.movie.id);
        expect(alike.includes(heat.id), `${days} days ago`).toBe(back);
      }
    }
  });

  it('leaves out what one of a group watched lately', async () => {
    const { store, alex, sam, watched, offered } = home();
    store.update('app', { includeWatched: true });
    watched(alex, 400);
    expect(await offered(alex, sam)).toBe(true);
    watched(sam, 20);
    expect(await offered(alex, sam)).toBe(false);
    expect([await offered(alex), await offered(sam)]).toEqual([true, false]);
  });
});

describe("what's wrong with the picks", () => {
  const HOUR = 3_600_000;
  function household(movies: StoredMovie[]) {
    const store = tempStore();
    store.replaceMovies(movies, Date.now());
    const person = (name: string, over = {}) => store.profileRow(store.createLocalProfile(name, over))!;
    return { store, alex: person('Alex', { admin: true }), person };
  }
  const long = (over = {}) => movie({ runtime: 150, year: 2024, ...over });
  const short = (over = {}) => movie({ runtime: 90, year: 2024, ...over });
  const ids = (movies: StoredMovie[]) => movies.map((m) => m.id);

  it('offers a reason while three picks they have not passed on are left', () => {
    const passed = [long(), long(), long()];
    const others = [short(), short(), short()];
    const { store, alex } = household([...passed, ...others]);
    const wrong = (passedIds: number[]) => wrongFor(store, [alex], {}, { passedIds });
    expect(wrong(ids(passed))).toEqual([{ id: 'long', limits: { under: 'standard' } }]);
    // One of the short ones was passed on as well: just now, or earlier this evening on other picks.
    expect(wrong(ids([...passed, others[0]!]))).toEqual([]);
    store.addFeedback(alex.id, others[0]!.id, 'skipped');
    expect(wrong(ids(passed))).toEqual([]);
  });

  it('counts only what the answers and the limits already set would still bring', () => {
    const passed = [long({ genres: ['Comedy'] }), long({ genres: ['Comedy'], moods: { dark: 4 } })];
    // Without the dark one that's three, without the long ones two.
    const comedies = [short, short, long].map((make) => make({ genres: ['Comedy'] }));
    const { store, alex } = household([...passed, ...comedies, short(), short(), short({ year: 1970 })]);
    const wrong = (c: Criteria) => wrongFor(store, [alex], c, { passedIds: ids(passed) }).map((r) => r.id);
    expect(wrong({})).toContain('long');
    expect(wrong({ genre: 'Comedy' })).toEqual(['heavy']);
    expect(wrong({ genre: 'Comedy', under: 'standard' })).toEqual([]);
  });

  it('goes by what everyone picking may be offered', () => {
    const passed = [long({ certification: 'R' }), long({ certification: 'R' })];
    // Enough for the child as well, or there would be nothing to offer them anyway.
    const { store, alex, person } = household([...passed, ...[1, 2, 3].map(() => short({ certification: 'G' }))]);
    const kid = person('Kid', { restriction: 'little_kid' });
    const wrong = (...rows: ProfileRow[]) => wrongFor(store, rows, {}, { passedIds: ids(passed) }).map((r) => r.id);
    expect(wrong(alex)).toEqual(['long']);
    // Their limits keep both from them, so nothing is said about either.
    expect(wrong(kid)).toEqual([]);
    expect(wrong(alex, kid)).toEqual([]);
  });

  it('works for "Something like…", from a movie they may see', async () => {
    const liked = short({ title: 'Liked', themes: { heist: 6 } });
    const like = (over: object) => ({ themes: { heist: 6 }, ...over });
    const passed = [long(like({})), long(like({}))];
    const others = [short(like({})), short(like({})), short(like({}))];
    const { store, alex, person } = household([liked, ...passed, ...others]);
    const at = { likedId: liked.id, passedIds: ids(passed) };
    expect(wrongFor(store, [alex], {}, at)).toEqual([{ id: 'long', limits: { under: 'standard' } }]);
    const picks = (await similarFor(store, [alex], liked.id, { under: 'standard' })).picks.map((p) => p.movie.id);
    expect(picks.sort()).toEqual(ids(others).sort());

    const kid = person('Kid', { restriction: 'little_kid' });
    store.replaceMovies([{ ...liked, certification: 'R' }, ...passed, ...others], Date.now());
    expect(() => wrongFor(store, [kid], {}, at)).toThrow('Movie not found');
  });

  it('knows the movies on Watch again, which they have seen', () => {
    const seen = [long(), long(), short(), short(), short()];
    const { store, alex } = household(seen);
    store.replaceWatched(alex.id, seen.map((m) => ({ movieId: m.id, viewedAt: Date.now() - 400 * 24 * HOUR })), Date.now());
    const passedIds = ids(seen.slice(0, 2));
    expect(wrongFor(store, [alex], { shelf: 'again' }, { passedIds }).map((r) => r.id)).toEqual(['long']);
    expect(wrongFor(store, [alex], {}, { passedIds })).toEqual([]);
  });
});
