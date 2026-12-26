import { afterEach, describe, expect, it } from 'vitest';
import type { ProfileRow, Store, StoredMovie } from '../store.ts';
import { storedMovieMaker, tempStore } from '../testing.ts';
import { optionsFor, pickingFor, recommendFor } from './recommend.ts';
import { offersWhichSeen, whichSeenFor } from './whichSeen.ts';

const DAY = 86_400_000;
const movie = storedMovieMaker({ genres: ['Drama'], certification: 'PG', ratings: { rt: 80, imdb: 8 } });
const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

/** A library, best known first, and Alex, who is new, Sam and Kids, who may only see G and PG. */
function home(fields: Partial<Omit<StoredMovie, 'ratings'>>[] = []) {
  const { store, close } = tempStore('which-seen');
  closers.push(close);
  const named = (title: string, votes: number | null, extra: Partial<Omit<StoredMovie, 'ratings'>> = {}) =>
    movie({ title, votes, ...extra });
  const library = {
    alien: named('Alien', 900, { certification: 'R', genres: ['Horror'] }),
    up: named('Up', 800),
    jaws: named('Jaws', 700),
    heat: named('Heat', 600, { certification: 'R' }),
    coco: named('Coco', 500),
    elf: named('Elf', 400),
    big: named('Big', null),
  };
  store.replaceMovies([...Object.values(library).reverse(), ...fields.map((f) => movie(f))], Date.now());
  const row = (name: string, opts = {}) => store.profileRow(store.createLocalProfile(name, opts))!;
  return { store, library, alex: row('Alex', { admin: true }), sam: row('Sam'), kids: row('Kids', { restriction: 'older_kid' }) };
}
const listed = (store: Store, row: ProfileRow, q = '') => whichSeenFor(store, row, q).map((m) => m.title);
const tick = (store: Store, row: ProfileRow, m: StoredMovie) => store.addFeedback(row.id, m.id, 'seen', Date.now(), true);

describe('the movies on "Which have you seen?"', () => {
  it('are the best known first, then by rating, that each profile may see', () => {
    const { store, library, alex, kids } = home();
    store.replaceMovies([...store.movies(), movie({ title: 'Zulu', ratings: { rt: 95, imdb: 9 } })], Date.now());
    expect(listed(store, alex)).toEqual(['Alien', 'Up', 'Jaws', 'Heat', 'Coco', 'Elf', 'Zulu', 'Big']);
    expect(listed(store, kids)).toEqual(['Up', 'Jaws', 'Coco', 'Elf', 'Zulu', 'Big']);
    // The next sync tells how many rated it.
    store.replaceMovies([...store.movies().filter((m) => m.id !== library.big.id), { ...library.big, votes: 850 }], Date.now());
    expect(listed(store, kids)).toEqual(['Big', 'Up', 'Jaws', 'Coco', 'Elf', 'Zulu']);
  });

  it('leave out what is out of their picks for good, or seen already, also while watched movies may come up', () => {
    const { store, library, alex } = home();
    store.replaceWatched(alex.id, [{ movieId: library.up.id, viewedAt: Date.now() - DAY }], Date.now());
    store.addFeedback(alex.id, library.jaws.id, 'seen');
    store.addFeedback(alex.id, library.heat.id, 'never');
    store.addFeedback(alex.id, library.coco.id, 'disliked');
    store.setRuledOut(alex.id, 'Horror', true);
    expect(listed(store, alex)).toEqual(['Elf', 'Big']);
    store.update('app', { includeWatched: true });
    expect(listed(store, alex)).toEqual(['Elf', 'Big']);
  });

  it('have every part of a saga, and only what the media server has', () => {
    const saga = (part: number) => ({ id: 5, title: 'Saga', part, parts: 2 });
    const { store, alex } = home([
      { title: 'Part 1', votes: 2, saga: saga(1), plexRatingKey: '1' },
      { title: 'Part 2', votes: 1, saga: saga(2), plexRatingKey: '2' },
    ]);
    expect(listed(store, alex)).toEqual(expect.arrayContaining(['Part 1', 'Part 2']));
    store.update('plex', { adminToken: 'token', machineId: 'machine', serverUrl: 'http://127.0.0.1:9' });
    expect(listed(store, alex)).toEqual(['Part 1', 'Part 2']);
  });

  it('stop at 300, and a search finds the rest', () => {
    const { store, alex } = home(Array.from({ length: 300 }, (_, i) => ({ title: `Film ${i}`, votes: 1000 + i })));
    expect(listed(store, alex)).toHaveLength(300);
    expect(listed(store, alex)).not.toContain('Up');
    expect(listed(store, alex, 'up')).toEqual(['Up']);
  });

  it('are found by title whatever they said of them, except outside their limits', () => {
    const { store, library, alex, kids } = home();
    const id = tick(store, alex, library.up);
    store.addFeedback(alex.id, library.jaws.id, 'never');
    store.addFeedback(alex.id, library.elf.id, 'fine');
    const found = (q: string, row = alex) => whichSeenFor(store, row, q).map(({ mark, watched }) => ({ mark, watched }));
    expect(found('up')).toEqual([{ mark: id, watched: false }]);
    expect(found('jaws')).toEqual([{ mark: null, watched: false }]);
    // Without a media server, saying how it was says they watched it.
    expect(found('elf')).toEqual([{ mark: null, watched: true }]);
    expect(found('up', kids)).toEqual([{ mark: null, watched: false }]);
    expect(found('heat', kids)).toEqual([]);
  });
});

describe('a movie ticked there', () => {
  const titles = async (store: Store, ...rows: ProfileRow[]) =>
    (await recommendFor(store, rows, {})).picks.map((p) => p.movie.title).sort();

  it('is on the Seen it list as seen long ago, unless they also marked it seen on a pick', () => {
    const { store, library, alex } = home();
    tick(store, alex, library.up);
    expect(store.markedMovies(alex.id)).toMatchObject([{ kind: 'seen', longAgo: true }]);
    store.addFeedback(alex.id, library.up.id, 'seen');
    expect(store.markedMovies(alex.id).map((m) => 'longAgo' in m)).toEqual([false]);
  });

  it('is out of their own picks, and on Watch again at once', async () => {
    const { store, library, alex } = home();
    for (const m of [library.up, library.jaws, library.coco]) tick(store, alex, m);
    expect(await titles(store, alex)).toEqual(['Alien', 'Big', 'Elf', 'Heat']);
    const again = await recommendFor(store, [alex], { shelf: 'again' });
    expect(again.picks.map((p) => p.movie.title).sort()).toEqual(['Coco', 'Jaws', 'Up']);
    expect(optionsFor(store, [alex], 'genre', {}).shelves!.map((s) => s.id)).toContain('again');
  });

  it("comes up a little lower with someone who hasn't seen it, while one just marked on a pick rests", async () => {
    const { store, library, alex, sam } = home();
    tick(store, alex, library.up);
    store.addFeedback(alex.id, library.jaws.id, 'seen');
    const { picks } = await recommendFor(store, [alex, sam], {});
    expect(picks.map((p) => p.movie.title)).not.toContain('Jaws');
    // Ten points for having been seen, and two for the day's jitter.
    const score = (title: string) => picks.find((p) => p.movie.title === title)!;
    expect(score('Coco').score - score('Up').score).toBeGreaterThan(5);
    expect(score('Up').reasons.map((r) => r.label)).toContain('Alex has seen this');
  });
});

describe('the card on the first question', () => {
  const offered = (store: Store, ...rows: ProfileRow[]) => {
    const now = rows.map((r) => store.profileRow(r.id)!);
    return offersWhichSeen(store, now, optionsFor(store, now, 'genre', {}));
  };

  it('is for someone who has seen fewer than five movies, until they tick one or close it', () => {
    const { store, library, alex, sam, kids } = home();
    const { up, jaws, coco, elf, big } = library;
    const watch = (...movies: StoredMovie[]) =>
      store.replaceWatched(alex.id, movies.map((m) => ({ movieId: m.id, viewedAt: Date.now() - 100 * DAY })), Date.now());
    watch(up, jaws, coco);
    store.addFeedback(alex.id, elf.id, 'seen');
    expect(offered(store, alex)).toBe(true);
    watch(up, jaws, coco, big);
    expect(offered(store, alex)).toBe(false);

    tick(store, sam, up);
    expect(offered(store, sam)).toBe(false);

    expect(offered(store, kids)).toBe(true);
    store.closeWhichSeen(kids.id);
    expect(offered(store, kids)).toBe(false);
  });

  it("doesn't come when watching together, with \"How was it?\", or when watched movies may come up anyway", () => {
    const { store, library, alex, sam } = home();
    expect(offered(store, sam, alex)).toBe(false);
    store.addFeedback(alex.id, library.up.id, 'accepted', Date.now() - DAY);
    expect(offered(store, alex)).toBe(false);
    store.saveReply(alex.id, library.up.id, 'dismissed');
    expect(offered(store, alex)).toBe(true);
    store.update('app', { includeWatched: true });
    expect(offered(store, alex)).toBe(false);
  });

  it('waits until the media server has said what they watched, and for movies to tick', () => {
    const { store, alex, sam } = home([{ title: 'Part 1', plexRatingKey: '1' }]);
    store.update('plex', { adminToken: 'token', machineId: 'machine', serverUrl: 'http://127.0.0.1:9' });
    expect(offered(store, alex)).toBe(false);
    store.replaceWatched(alex.id, [], Date.now());
    expect(offered(store, alex)).toBe(true);
    store.replaceWatched(sam.id, [{ movieId: pickingFor(store, [sam], Date.now()).picking.eligible[0]!.id, viewedAt: null }], Date.now());
    expect(offered(store, sam)).toBe(false);
  });
});
