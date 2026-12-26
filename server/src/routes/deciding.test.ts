import {
  dayEnd,
  dayStart,
  type Deciding,
  type DecidingAction,
  type DecidingResponse,
  type Pick,
  type Profile,
  type RecommendationsResponse,
} from '@curatorr/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decide, decisionFor } from '../services/deciding.ts';
import { cookiesOf, silentLog, tempApp } from '../testing.ts';

const MINUTE = 60_000;
const EVENING = new Date('2026-10-08T20:00');

/**
 * The demo's household on a pretend evening, everyone on their own phone. Alex's is also watching together with those
 * in `ticked`.
 */
async function household(ticked: string[]) {
  vi.useFakeTimers({ toFake: ['Date'], now: EVENING });
  const { app, ctx, close } = await tempApp('deciding');
  const { store } = ctx;
  const profiles = (await app.inject('/api/profiles')).json<Profile[]>();
  const ids = Object.fromEntries(profiles.map((p) => [p.name, p.id]));
  const cookies: Record<string, string> = {};
  for (const name of Object.keys(ids)) {
    cookies[name] = cookiesOf(await app.inject({ method: 'POST', url: `/api/profiles/${ids[name]}/select` }));
  }
  const together = async (names: string[]) => {
    const [lead] = names as [string];
    const res = await app.inject({
      method: 'POST',
      url: '/api/profiles/together',
      headers: { cookie: cookies[lead] },
      payload: { ids: names.map((n) => ids[n]) },
    });
    cookies[lead] = cookiesOf(res, cookies[lead]);
  };
  if (ticked.length) await together(['Alex', ...ticked]);

  /** Someone's phone. */
  const phone = (name: string) => {
    const headers = () => ({ cookie: cookies[name] });
    const send = (method: 'GET' | 'POST', url: string, payload?: object) =>
      app.inject({ method, url, headers: headers(), payload });
    const get = async <T>(url: string) => (await send('GET', url)).json<T>();
    const now = async () => (await get<DecidingResponse>('/api/deciding')).deciding;
    const act = async (action: DecidingAction) => send('POST', `/api/deciding/${(await now())?.id}`, action);
    return {
      get,
      now,
      deal: (address = '') => send('POST', `/api/deciding${address}`),
      /** Does something, whatever comes of it. */
      try: act,
      /** Does something that goes through, and answers what the phone shows then. */
      do: async (action: DecidingAction): Promise<Deciding> => {
        const res = await act(action);
        expect(res.statusCode, res.body).toBe(200);
        return res.json<{ deciding: Deciding }>().deciding;
      },
      swipe: (movieId: number, like: boolean) => act({ do: 'swipe', movieId, like }),
      movies: async () => get<Pick[]>(`/api/deciding/${(await now())?.id}/movies`),
    };
  };
  const feedback = (name: string, kind: string) =>
    store.feedback(ids[name]!).filter((e) => e.kind === kind && e.createdAt >= dayStart(EVENING.getTime()));
  return { app, store, ids, cookies, together, phone, feedback, close };
}

type Household = Awaited<ReturnType<typeof household>>;
type Phone = ReturnType<Household['phone']>;

/** Everyone in `names` joined and swiping. */
async function swiping({ phone }: Household, names: string[], address = '') {
  expect((await phone('Alex').deal(address)).statusCode).toBe(200);
  for (const name of names) await phone(name).do({ do: 'join' });
  const started = await phone('Alex').do({ do: 'start' });
  expect(started.phase).toBe('swiping');
  return started.movieIds;
}

/** Everyone passes on every movie, but for those in `likes`. */
async function swipeAll({ phone }: Household, movieIds: number[], likes: Record<string, number[]>) {
  for (const movieId of movieIds) {
    for (const [name, liked] of Object.entries(likes)) await phone(name).swipe(movieId, liked.includes(movieId));
  }
}

const homes: Household[] = [];
const home = async (...ticked: string[]) => {
  const h = await household(ticked);
  homes.push(h);
  return h;
};

afterEach(async () => {
  for (const h of homes.splice(0)) await h.close();
  vi.useRealTimers();
});

describe('dealing the movies', () => {
  it('deals the picks at the same address to everyone who was ticked, and nobody else', async () => {
    const h = await home('Sam');
    const alex = h.phone('Alex');
    const picks = await alex.get<RecommendationsResponse>('/api/recommendations?genre=Drama');
    const res = await alex.deal('?genre=Drama');
    expect(res.statusCode).toBe(200);
    const { deciding } = res.json<{ deciding: Deciding }>();
    expect(deciding).toMatchObject({ phase: 'gathering', startedBy: h.ids.Alex, round: 1, mine: [], decided: null });
    expect(deciding.movieIds).toEqual(picks.picks.map((p) => p.movie.id));
    expect(deciding.people.map((p) => [p.name, p.joined])).toEqual([['Alex', true], ['Sam', false]]);

    const sam = h.phone('Sam');
    expect((await sam.now())?.id).toBe(deciding.id);
    expect((await sam.movies()).map((p) => p.movie.id)).toEqual(deciding.movieIds);
    // Kids wasn't ticked: there's nothing, also for one who knows its address.
    const kids = h.phone('Kids');
    expect(await kids.now()).toBeNull();
    const headers = { cookie: h.cookies.Kids };
    const address = `/api/deciding/${deciding.id}`;
    expect((await h.app.inject({ url: `${address}/movies`, headers })).statusCode).toBe(404);
    const join = await h.app.inject({ method: 'POST', url: address, headers, payload: { do: 'join' } });
    expect(join.statusCode).toBe(404);
  });

  it('works from "Something like…" too', async () => {
    const h = await home('Sam');
    const alex = h.phone('Alex');
    const like = h.store.movies().find((m) => m.title === 'Inception')!.id;
    const { picks } = await alex.get<RecommendationsResponse>(`/api/recommendations?like=${like}`);
    expect((await alex.deal(`?like=${like}`)).json<{ deciding: Deciding }>().deciding.movieIds).toEqual(picks.map((p) => p.movie.id));
  });

  it("keeps to everyone's limits, also those of someone without a phone", async () => {
    const h = await home('Sam', 'Kids');
    await h.phone('Alex').deal();
    const movies = await h.phone('Alex').movies();
    expect(movies.length).toBeGreaterThan(1);
    expect(movies.filter((p) => !['G', 'PG'].includes(p.movie.certification!))).toEqual([]);
  });

  it('is only for people watching together, with movies to choose between', async () => {
    const h = await home();
    expect((await h.phone('Alex').deal()).statusCode).toBe(400);
    await h.together(['Alex', 'Kids']);
    // Kids may see no horror.
    expect((await h.phone('Alex').deal('?genre=Horror')).statusCode).toBe(409);
    expect((await h.phone('Alex').deal('?genre=Nonsense')).statusCode).toBe(400);
    expect(await h.phone('Kids').now()).toBeNull();
  });

  it('starts once everyone is in, or before when told to', async () => {
    const h = await home('Sam', 'Kids');
    const [alex, sam, kids] = ['Alex', 'Sam', 'Kids'].map(h.phone) as [Phone, Phone, Phone];
    await alex.deal();
    // On their own there's nobody to agree with.
    expect((await alex.do({ do: 'start' })).phase).toBe('gathering');
    expect((await sam.do({ do: 'join' })).phase).toBe('gathering');
    expect((await kids.do({ do: 'join' })).phase).toBe('swiping');

    await alex.deal('?genre=Animation');
    await sam.do({ do: 'join' });
    expect((await alex.do({ do: 'start' })).phase).toBe('swiping');
    // Not without joining first.
    expect((await kids.swipe((await kids.now())!.movieIds[0]!, true)).statusCode).toBe(409);
  });

  it('replaces what one of them was deciding on before', async () => {
    const h = await home('Sam');
    await swiping(h, ['Sam']);
    const before = (await h.phone('Sam').now())!;
    await h.together(['Kids', 'Sam']);
    await h.phone('Kids').deal();
    expect(await h.phone('Alex').now()).toBeNull();
    const after = (await h.phone('Sam').now())!;
    expect(after.startedBy).toBe(h.ids.Kids);
    const late = await h.app.inject({
      method: 'POST',
      url: `/api/deciding/${before.id}`,
      headers: { cookie: h.cookies.Sam },
      payload: { do: 'swipe', movieId: before.movieIds[0], like: true },
    });
    expect(late.statusCode).toBe(404);
  });

  it('goes on when the same people deal the same again, until nothing matched', async () => {
    const h = await home('Sam');
    const ids = await swiping(h, ['Sam'], '?genre=Drama');
    const was = (await h.phone('Alex').now())!;
    await h.phone('Sam').swipe(ids[0]!, true);
    await h.phone('Alex').deal('?genre=Drama');
    expect(await h.phone('Sam').now()).toMatchObject({ id: was.id, mine: [{ movieId: ids[0], like: true }] });
    await h.phone('Alex').do({ do: 'finish' });
    await h.phone('Alex').deal('?genre=Drama');
    const again = (await h.phone('Alex').now())!;
    expect(again).toMatchObject({ phase: 'gathering', mine: [] });
    await h.phone('Alex').deal('?genre=Comedy');
    expect((await h.phone('Alex').now())!.id).not.toBe(again.id);
    // Another group with the same answers.
    const comedy = (await h.phone('Alex').now())!.id;
    await h.together(['Alex', 'Sam', 'Kids']);
    await h.phone('Alex').deal('?genre=Comedy');
    expect((await h.phone('Alex').now())!.id).not.toBe(comedy);
  });

  it('leaves two groups in peace', async () => {
    const h = await home('Kids');
    await h.phone('Alex').deal();
    const { deciding } = (await h.phone('Alex').deal()).json<{ deciding: Deciding }>();
    // Sam ticks Kids, who hasn't joined Alex: Alex still decides, and Kids gets the latest.
    await h.together(['Sam', 'Kids']);
    await h.phone('Sam').deal();
    expect((await h.phone('Alex').now())?.id).toBe(deciding.id);
    expect((await h.phone('Kids').now())?.startedBy).toBe(h.ids.Sam);
  });
});

describe('swiping', () => {
  it('the first movie everyone likes wins, on every phone', async () => {
    const h = await home('Sam');
    const [first, second, third] = (await swiping(h, ['Sam'])) as [number, number, number];
    const [alex, sam] = [h.phone('Alex'), h.phone('Sam')];
    await alex.swipe(first, true);
    await alex.swipe(second, false);
    await alex.swipe(third, true);
    await sam.swipe(first, false);
    await sam.swipe(second, true);
    expect((await sam.now())!.phase).toBe('swiping');
    const won = await sam.do({ do: 'swipe', movieId: third, like: true });
    expect(won).toMatchObject({ phase: 'decided', decided: { movieId: third, by: null } });
    expect(await alex.now()).toMatchObject({ phase: 'decided', decided: { movieId: third, by: null } });
  });

  it('shows how far the others are, not what they liked', async () => {
    const h = await home('Sam');
    const [first, second] = (await swiping(h, ['Sam'])) as [number, number];
    await h.phone('Sam').swipe(first, true);
    await h.phone('Sam').swipe(second, false);
    const seen = (await h.phone('Alex').now())!;
    expect(seen.people.map((p) => p.swiped)).toEqual([0, 2]);
    expect(seen.mine).toEqual([]);
    expect(seen.closest).toEqual([]);
    expect((await h.phone('Sam').now())!.mine).toEqual([{ movieId: first, like: true }, { movieId: second, like: false }]);
  });

  it("a no is that person's own Not tonight, a yes nobody's", async () => {
    const h = await home('Sam');
    const [first, second] = (await swiping(h, ['Sam'])) as [number, number];
    await h.phone('Sam').swipe(first, false);
    await h.phone('Sam').swipe(second, true);
    expect(h.feedback('Sam', 'skipped').map((e) => e.movieId)).toEqual([first]);
    expect(h.feedback('Alex', 'skipped')).toEqual([]);
    for (const name of ['Alex', 'Sam']) expect(h.feedback(name, 'shown')).toEqual([]);
  });

  it('Undo takes the last one back, with its Not tonight', async () => {
    const h = await home('Sam');
    const [first, second] = (await swiping(h, ['Sam'])) as [number, number];
    const sam = h.phone('Sam');
    await sam.swipe(first, false);
    expect((await sam.do({ do: 'unswipe', movieId: first })).mine).toEqual([]);
    expect(h.feedback('Sam', 'skipped')).toEqual([]);
    // Taking a yes back means it can't win on it any more.
    await sam.swipe(second, true);
    await sam.do({ do: 'unswipe', movieId: second });
    expect((await h.phone('Alex').do({ do: 'swipe', movieId: second, like: true })).phase).toBe('swiping');
  });

  it('counts a swipe once, and none on a movie that was never dealt', async () => {
    const h = await home('Sam');
    const [first] = (await swiping(h, ['Sam'])) as [number];
    const sam = h.phone('Sam');
    await Promise.all([sam.swipe(first, false), sam.swipe(first, false), sam.swipe(first, true)]);
    expect((await sam.now())!.mine).toEqual([{ movieId: first, like: false }]);
    expect(h.feedback('Sam', 'skipped')).toHaveLength(1);
    const dealt = new Set((await sam.now())!.movieIds);
    const other = h.store.movies().find((m) => !dealt.has(m.id))!.id;
    expect((await sam.do({ do: 'swipe', movieId: other, like: false })).mine).toHaveLength(1);
    expect(h.feedback('Sam', 'skipped')).toHaveLength(1);
  });

  it('someone late counts from when they join', async () => {
    const h = await home('Sam', 'Kids');
    const [first, second] = (await swiping(h, ['Sam'])) as [number, number];
    await h.phone('Alex').swipe(first, true);
    await h.phone('Kids').do({ do: 'join' });
    await h.phone('Sam').swipe(first, true);
    expect((await h.phone('Sam').now())!.phase).toBe('swiping');
    await h.phone('Kids').swipe(first, true);
    expect((await h.phone('Alex').now())!.decided).toEqual({ movieId: first, by: null });
    // It's what they all like, so there's nothing to go back to.
    expect((await h.phone('Kids').do({ do: 'reopen' })).phase).toBe('decided');
    // Too late for this one.
    expect((await h.phone('Alex').do({ do: 'swipe', movieId: second, like: false })).mine).toHaveLength(1);
    expect(h.feedback('Alex', 'skipped')).toEqual([]);
  });

  it("doesn't wait for someone who's gone from Who's watching", async () => {
    const h = await home('Sam', 'Kids');
    const [first] = (await swiping(h, ['Sam', 'Kids'])) as [number];
    h.store.setProfileHidden(h.ids.Kids!, true);
    await h.phone('Alex').swipe(first, true);
    const now = await h.phone('Sam').do({ do: 'swipe', movieId: first, like: true });
    expect(now.phase).toBe('decided');
    expect(now.people.map((p) => p.name)).toEqual(['Alex', 'Sam']);
  });
});

describe('when nothing matched', () => {
  it('shows what came closest, with who liked it, once everyone is through', async () => {
    const h = await home('Sam', 'Kids');
    const ids = await swiping(h, ['Sam', 'Kids']);
    const [a, b, c] = ids as [number, number, number];
    await swipeAll(h, ids, { Alex: [a, c], Sam: [b, c], Kids: [] });
    const now = (await h.phone('Kids').now())!;
    expect(now.phase).toBe('closest');
    const { Alex, Sam } = h.ids;
    expect(now.closest).toEqual([
      { movieId: c, likedBy: [Alex, Sam] },
      { movieId: a, likedBy: [Alex] },
      { movieId: b, likedBy: [Sam] },
    ]);
  });

  it("goes on without whoever isn't through yet", async () => {
    const h = await home('Sam');
    const [first] = (await swiping(h, ['Sam'])) as [number];
    await h.phone('Sam').swipe(first, true);
    const now = await h.phone('Alex').do({ do: 'finish' });
    expect(now).toMatchObject({ phase: 'closest', closest: [{ movieId: first, likedBy: [h.ids.Sam] }] });
  });

  it('lets a movie go that left the library, or that someone may not see any more', async () => {
    const h = await home('Sam');
    const [gone, kept, grown] = (await swiping(h, ['Sam'])) as [number, number, number];
    h.store.replaceMovies(h.store.movies().filter((m) => m.id !== gone), Date.now());
    const sam = h.phone('Sam');
    expect((await sam.movies()).map((p) => p.movie.id)).toContain(gone);
    expect((await sam.do({ do: 'swipe', movieId: gone, like: false })).mine).toHaveLength(1);
    h.store.db.prepare("UPDATE profiles SET restriction_profile = 'little_kid' WHERE id = ?").run(h.ids.Sam!);
    for (const movieId of [kept, grown]) await sam.swipe(movieId, false);
    const allowed = [kept, grown].filter((id) => h.store.movie(id)!.certification === 'G');
    expect(h.feedback('Sam', 'skipped').map((e) => e.movieId)).toEqual(allowed);
    // Settled on anyway, it can't be started from here.
    await h.phone('Alex').do({ do: 'finish' });
    await h.phone('Alex').do({ do: 'choose', movieId: gone });
    expect((await sam.try({ do: 'watch' })).statusCode).toBe(404);
    expect(h.feedback('Alex', 'accepted')).toEqual([]);
  });

  it('settles on the one somebody taps, and the first tap counts', async () => {
    const h = await home('Sam');
    const ids = await swiping(h, ['Sam']);
    const [a, b] = ids as [number, number];
    // Not while there's still a match to be had.
    expect((await h.phone('Alex').do({ do: 'choose', movieId: a })).phase).toBe('swiping');
    await swipeAll(h, ids, { Alex: [a], Sam: [b] });
    expect((await h.phone('Sam').do({ do: 'choose', movieId: -1 })).phase).toBe('closest');
    await h.phone('Sam').do({ do: 'choose', movieId: b });
    const now = await h.phone('Alex').do({ do: 'choose', movieId: a });
    expect(now).toMatchObject({ phase: 'decided', decided: { movieId: b, by: h.ids.Sam } });
  });

  it('goes back to the others when it should be another one after all, until they start it', async () => {
    const h = await home('Sam');
    const ids = await swiping(h, ['Sam']);
    const [a, b] = ids as [number, number];
    await swipeAll(h, ids, { Alex: [a, b], Sam: [] });
    const { more, closest } = (await h.phone('Sam').now())!;
    await h.phone('Sam').do({ do: 'choose', movieId: a });
    expect(await h.phone('Alex').do({ do: 'reopen' })).toMatchObject({ phase: 'closest', decided: null, closest, more });
    await h.phone('Alex').do({ do: 'choose', movieId: b });
    await h.phone('Alex').do({ do: 'watch' });
    expect((await h.phone('Sam').do({ do: 'reopen' })).decided).toEqual({ movieId: b, by: h.ids.Alex });
  });

  it('deals more for the same answers, none of them twice, and keeps the likes from before', async () => {
    const h = await home('Sam');
    const ids = await swiping(h, ['Sam'], '?genre=Drama');
    await swipeAll(h, ids, { Alex: [ids[0]!], Sam: [] });
    const { more } = (await h.phone('Alex').now())!;
    expect(more).toBeGreaterThan(1);
    // Both phones at once still get the same ones.
    const [alex, sam] = await Promise.all([h.phone('Alex').do({ do: 'more' }), h.phone('Sam').do({ do: 'more' })]);
    expect(alex).toMatchObject({ phase: 'swiping', round: 2, mine: [] });
    expect(sam.movieIds).toEqual(alex.movieIds);
    expect(alex.movieIds).toHaveLength(more);
    expect(alex.movieIds.filter((id) => ids.includes(id))).toEqual([]);
    const movies = await h.phone('Sam').movies();
    expect(movies.map((p) => p.movie.id)).toEqual([...ids, ...alex.movieIds]);
    expect(movies.filter((p) => !p.movie.genres.includes('Drama'))).toEqual([]);

    await swipeAll(h, alex.movieIds, { Alex: [], Sam: [alex.movieIds[1]!] });
    const now = (await h.phone('Sam').now())!;
    expect(now.closest.map((m) => m.movieId)).toEqual([ids[0], alex.movieIds[1]]);
  });

  it('leaves it at the movie somebody taps while more are looked up', async () => {
    const h = await home('Sam');
    const ids = await swiping(h, ['Sam']);
    await swipeAll(h, ids, { Alex: [ids[0]!], Sam: [] });
    const d = decisionFor(h.store, h.ids.Alex!)!;
    const does = (name: string, action: DecidingAction) =>
      decide(h.store, d, h.store.profileRow(h.ids[name]!)!, action, silentLog);
    await Promise.all([does('Alex', { do: 'more' }), does('Sam', { do: 'choose', movieId: ids[0]! })]);
    expect(await h.phone('Alex').now()).toMatchObject({ phase: 'decided', round: 1, decided: { by: h.ids.Sam } });
    await h.phone('Alex').do({ do: 'reopen' });
    await Promise.all([does('Alex', { do: 'more' }), does('Sam', { do: 'more' })]);
    const movies = (await h.phone('Sam').movies()).map((m) => m.movie.id);
    expect(new Set(movies).size).toBe(movies.length);
    expect((await h.phone('Sam').now())!.round).toBe(2);
  });

  it('says when there are no more', async () => {
    const h = await home('Sam');
    // A shortcut with a few movies on it, all of them dealt at once.
    const ids = await swiping(h, ['Sam'], '?shelf=watchlist');
    await swipeAll(h, ids, { Alex: [], Sam: [] });
    expect(await h.phone('Alex').do({ do: 'more' })).toMatchObject({ phase: 'closest', closest: [], more: 0, round: 1 });
  });

  it('has no more like a movie that left the library meanwhile', async () => {
    const h = await home('Sam');
    const like = h.store.movies().find((m) => m.title === 'Inception')!.id;
    await swiping(h, ['Sam'], `?like=${like}`);
    h.store.replaceMovies(h.store.movies().filter((m) => m.id !== like), Date.now());
    expect(await h.phone('Alex').do({ do: 'finish' })).toMatchObject({ phase: 'closest', more: 0 });
  });
});

describe('once it is decided', () => {
  /** Alex and Sam agree on the first movie, with Kids ticked but without a phone. */
  const agreed = async () => {
    const h = await home('Sam', 'Kids');
    const [first] = (await swiping(h, ['Sam'])) as [number];
    await h.phone('Alex').swipe(first, true);
    await h.phone('Sam').swipe(first, true);
    return { h, first };
  };

  it('Watch on any phone counts once, for everyone who was ticked', async () => {
    const { h, first } = await agreed();
    const [now] = await Promise.all([h.phone('Sam').do({ do: 'watch' }), h.phone('Alex').do({ do: 'watch' })]);
    expect(now.watchingSince).toBe(EVENING.getTime());
    for (const name of ['Alex', 'Sam', 'Kids']) {
      expect(h.feedback(name, 'accepted').map((e) => e.movieId)).toEqual([first]);
    }
    const members = [h.ids.Alex, h.ids.Sam, h.ids.Kids];
    expect(h.store.pendingTogether()).toMatchObject([{ movieId: first, profileIds: members }]);
  });

  it('and can be taken back on another phone', async () => {
    const { h } = await agreed();
    await h.phone('Sam').do({ do: 'watch' });
    expect((await h.phone('Alex').do({ do: 'unwatch' })).watchingSince).toBeNull();
    for (const name of ['Alex', 'Sam', 'Kids']) expect(h.feedback(name, 'accepted')).toEqual([]);
    expect((await h.phone('Alex').do({ do: 'watch' })).watchingSince).not.toBeNull();
    expect(h.feedback('Kids', 'accepted')).toHaveLength(1);
  });

  it('nothing is watched before', async () => {
    const h = await home('Sam');
    await swiping(h, ['Sam']);
    expect((await h.phone('Alex').do({ do: 'watch' })).watchingSince).toBeNull();
    expect(h.feedback('Alex', 'accepted')).toEqual([]);
  });
});

describe('ending it', () => {
  it('whoever started it can call it off, for everyone', async () => {
    const h = await home('Sam');
    await swiping(h, ['Sam']);
    expect((await h.phone('Sam').try({ do: 'cancel' })).statusCode).toBe(403);
    const res = await h.phone('Alex').try({ do: 'cancel' });
    expect(res.json()).toEqual({ deciding: null });
    expect(await h.phone('Sam').now()).toBeNull();
  });

  it('is over three hours after the last tap', async () => {
    const h = await home('Sam');
    const [first] = (await swiping(h, ['Sam'])) as [number];
    vi.setSystemTime(EVENING.getTime() + 170 * MINUTE);
    await h.phone('Sam').swipe(first, true);
    vi.setSystemTime(EVENING.getTime() + 340 * MINUTE);
    expect(await h.phone('Alex').now()).not.toBeNull();
    // Asking what's new isn't a tap.
    vi.setSystemTime(EVENING.getTime() + 351 * MINUTE);
    expect(await h.phone('Alex').now()).toBeNull();
  });

  it('is over with the group, at 4 am', async () => {
    const h = await home('Sam');
    const until = dayEnd(EVENING.getTime());
    vi.setSystemTime(until - 10 * MINUTE);
    await swiping(h, ['Sam']);
    vi.setSystemTime(until - 1);
    expect(await h.phone('Sam').now()).not.toBeNull();
    vi.setSystemTime(until);
    expect(await h.phone('Sam').now()).toBeNull();
  });
});
