import type { AppStatus, Profile, RecommendationsResponse, WizardOptionsResponse } from '@curatorr/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.ts';
import { togetherUntil } from '../session.ts';
import { cookiesOf, tempApp } from '../testing.ts';

describe('watching together (demo data)', () => {
  let close: () => Promise<void>;
  let app: Awaited<ReturnType<typeof buildApp>>['app'];
  let ctx: Awaited<ReturnType<typeof buildApp>>['ctx'];
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    ({ app, ctx, close } = await tempApp('together'));
    for (const p of (await app.inject({ method: 'GET', url: '/api/profiles' })).json() as Profile[]) ids[p.name] = p.id;
  });

  afterAll(async () => {
    await close();
  });

  const together = (names: string[], cookie = '') =>
    app.inject({ method: 'POST', url: '/api/profiles/together', headers: { cookie }, payload: { ids: names.map((n) => ids[n]) } });
  const select = (name: string, cookie = '') =>
    app.inject({ method: 'POST', url: `/api/profiles/${ids[name]}/select`, headers: { cookie } });
  const get = async <T>(url: string, cookie: string) => (await app.inject({ method: 'GET', url, headers: { cookie } })).json() as T;
  const group = async (cookie: string) => {
    const status = await get<AppStatus>('/api/status', cookie);
    return [status.profile?.name, ...status.together.map((p) => p.name)];
  };

  it('picks for everyone in the group, within the strictest limits', async () => {
    const cookie = cookiesOf(await together(['Alex', 'Kids']));
    expect(await group(cookie)).toEqual(['Alex', 'Kids']);
    const picks = (await get<RecommendationsResponse>('/api/recommendations', cookie)).picks;
    expect(picks.length).toBeGreaterThan(3);
    expect(picks.every((p) => ['G', 'PG'].includes(p.movie.certification!))).toBe(true);
    // Alex has watched Back to the Future: not tonight, with Kids. The saga goes on with Part II instead.
    const timeTravel = async (c: string) =>
      (await get<RecommendationsResponse>('/api/recommendations?theme=time-travel', c)).picks.map((p) => p.movie.title);
    const titles = await timeTravel(cookie);
    expect(titles).not.toContain('Back to the Future');
    expect(titles).toContain('Back to the Future Part II');

    // Kids alone starts at the beginning.
    const alone = await timeTravel(cookiesOf(await select('Kids')));
    expect(alone).toContain('Back to the Future');
    expect(alone).not.toContain('Back to the Future Part II');
  });

  it('only says "Because … watched" about movies everyone in the group may see', async () => {
    const cookie = cookiesOf(await together(['Alex', 'Kids']));
    const certification = new Map(ctx.store.movies().map((m) => [m.title, m.certification]));
    const named: string[] = [];
    for (const genre of ['Animation', 'Adventure', 'Family', 'Comedy']) {
      const { picks } = await get<RecommendationsResponse>(`/api/recommendations?genre=${genre}`, cookie);
      for (const r of picks.flatMap((p) => p.reasons)) if (r.kind === 'taste') named.push(r.label.replace(/^Because \S+ watched /, ''));
    }
    expect(named.length).toBeGreaterThan(0);
    // Kids may see G and PG.
    expect(named.filter((title) => !['G', 'PG'].includes(certification.get(title)!))).toEqual([]);
  });

  it("keeps the device's own profile first when it's one of them", async () => {
    const sam = cookiesOf(await select('Sam'));
    const cookie = cookiesOf(await together(['Alex', 'Sam'], sam), sam);
    expect(await group(cookie)).toEqual(['Sam', 'Alex']);
  });

  it('ends the group when one profile is picked on its own', async () => {
    const cookie = cookiesOf(await together(['Alex', 'Sam']));
    const after = cookiesOf(await select('Sam', cookie), cookie);
    expect(await group(after)).toEqual(['Sam']);
  });

  it('refuses fewer than two people, or someone unknown or hidden', async () => {
    expect((await together(['Alex'])).statusCode).toBe(400);
    expect((await together(['Alex', 'Alex'])).statusCode).toBe(400);
    const unknown = await app.inject({ method: 'POST', url: '/api/profiles/together', payload: { ids: [ids.Alex, 9999] } });
    expect(unknown.statusCode).toBe(404);
    ctx.store.setProfileHidden(ids.Sam!, true);
    try {
      expect((await together(['Alex', 'Sam'])).statusCode).toBe(404);
    } finally {
      ctx.store.setProfileHidden(ids.Sam!, false);
    }
  });

  const feedback = (cookie: string, payload: object) =>
    app.inject({ method: 'POST', url: '/api/feedback', headers: { cookie }, payload });
  const undo = (cookie: string, id: number) => app.inject({ method: 'DELETE', url: `/api/feedback/${id}`, headers: { cookie } });
  const kinds = (name: string, movieId: number) =>
    ctx.store.feedback(ids[name]!).filter((e) => e.movieId === movieId).map((e) => e.kind);
  const movieId = (title: string) => ctx.store.movies().find((m) => m.title === title)!.id;

  it("puts a group's Not tonight on everyone, and takes it back for everyone", async () => {
    const cookie = cookiesOf(await together(['Alex', 'Sam']));
    const paddington = movieId('Paddington 2');
    const res = await feedback(cookie, { movieId: paddington, kind: 'skipped' });
    const { ids: rows } = res.json() as { ids: number[] };
    expect(rows).toHaveLength(2);
    expect([kinds('Alex', paddington), kinds('Sam', paddington)]).toEqual([['skipped'], ['skipped']]);
    for (const id of rows) expect((await undo(cookie, id)).statusCode).toBe(200);
    expect([kinds('Alex', paddington), kinds('Sam', paddington)]).toEqual([[], []]);
  });

  it('marks Seen it only for who has seen it, which takes it out of the group\'s picks', async () => {
    const cookie = cookiesOf(await together(['Alex', 'Sam']));
    const up = movieId('Up');
    const res = await feedback(cookie, { movieId: up, kind: 'seen', profileIds: [ids.Sam] });
    expect(res.statusCode).toBe(200);
    expect([kinds('Alex', up), kinds('Sam', up)]).toEqual([[], ['seen']]);
    const titles = async (c: string) =>
      (await get<RecommendationsResponse>('/api/recommendations?genre=Animation', c)).picks.map((p) => p.movie.title);
    expect(await titles(cookie)).not.toContain('Up');
    expect(await titles(cookiesOf(await select('Alex')))).toContain('Up');
    const { ids: rows } = res.json() as { ids: number[] };
    await undo(cookie, rows[0]!);
    expect(kinds('Sam', up)).toEqual([]);
  });

  it('asks each of them how a movie they both watched was, and saves what each says for them alone', async () => {
    const cookie = cookiesOf(await together(['Alex', 'Sam']));
    const paddington = movieId('Paddington 2'); // Sam watched it a week ago
    const asked = async () =>
      (await get<WizardOptionsResponse>('/api/wizard/genre', cookie)).howWasIt!.map((q) => [q.profileId, q.movie.title]);
    const say = (kind: string, who?: number) => feedback(cookie, { movieId: paddington, kind, profileIds: [who] });
    expect(await asked()).toEqual([]);
    ctx.store.addWatched(ids.Alex!, paddington, Date.now() - 24 * 60 * 60 * 1000);
    try {
      expect(await asked()).toEqual([[ids.Alex, 'Paddington 2'], [ids.Sam, 'Paddington 2']]);
      const res = await say('loved', ids.Alex);
      expect(res.json()).toEqual({ id: expect.any(Number), ids: [expect.any(Number)] });
      expect([kinds('Alex', paddington), kinds('Sam', paddington)]).toEqual([['loved'], []]);
      expect(await asked()).toEqual([[ids.Sam, 'Paddington 2']]);
      expect((await say('fine', ids.Kids)).statusCode).toBe(400);

      const sams = (await say('dismissed', ids.Sam)).json() as { id: number };
      expect(await asked()).toEqual([]);
      expect((await undo(cookie, sams.id)).statusCode).toBe(200);
      expect(await asked()).toEqual([[ids.Sam, 'Paddington 2']]);
      await undo(cookie, (res.json() as { id: number }).id);
    } finally {
      ctx.store.removeWatched(ids.Alex!, paddington);
    }
  });

  it('refuses marks for someone outside the group, and Undo of their marks', async () => {
    const cookie = cookiesOf(await together(['Alex', 'Sam']));
    const coco = movieId('Coco');
    expect((await feedback(cookie, { movieId: coco, kind: 'never', profileIds: [ids.Kids] })).statusCode).toBe(400);
    expect((await feedback(cookie, { movieId: coco, kind: 'never', profileIds: [] })).statusCode).toBe(400);
    const kidsOwn = ctx.store.addFeedback(ids.Kids!, coco, 'never');
    expect((await undo(cookie, kidsOwn)).statusCode).toBe(404);
    ctx.store.deleteFeedback(ids.Kids!, kidsOwn);
  });

  it('marks a movie for whoever in the group may see it, and never for a kid it is too old for', async () => {
    const cookie = cookiesOf(await together(['Alex', 'Kids']));
    const godfather = movieId('The Godfather');
    const later = (profileIds: (number | undefined)[]) => feedback(cookie, { movieId: godfather, kind: 'later', profileIds });
    expect((await later([ids.Alex, ids.Kids])).statusCode).toBe(404);
    expect((await feedback(cookie, { movieId: godfather, kind: 'skipped' })).statusCode).toBe(404);
    expect(kinds('Kids', godfather)).toEqual([]);

    // Alex's own lists still work while watching with Kids: Remove, and its Undo.
    expect((await later([ids.Alex])).statusCode).toBe(200);
    const removed = await app.inject({ method: 'DELETE', url: `/api/watchlist/${godfather}`, headers: { cookie } });
    expect(removed.json()).toEqual({ server: 'skipped', onWatchlistOf: [] });
    expect((await feedback(cookie, { movieId: godfather, kind: 'later' })).statusCode).toBe(200);
    expect(kinds('Alex', godfather)).toEqual(['later']);
    await app.inject({ method: 'DELETE', url: `/api/watchlist/${godfather}`, headers: { cookie } });
  });

  it('takes a movie off the watchlists of the people named, and only theirs', async () => {
    const cookie = cookiesOf(await together(['Alex', 'Sam']));
    const bride = movieId('The Princess Bride');
    expect((await feedback(cookie, { movieId: bride, kind: 'later', profileIds: [ids.Alex, ids.Sam] })).statusCode).toBe(200);
    const pick = async () =>
      (await get<RecommendationsResponse>('/api/recommendations?genre=Family', cookie)).picks.find((p) => p.movie.id === bride)!;
    expect((await pick()).onWatchlistOf).toEqual([ids.Alex, ids.Sam]);

    const unlist = (profileIds: number[]) =>
      app.inject({ method: 'DELETE', url: `/api/watchlist/${bride}`, headers: { cookie }, payload: { profileIds } });
    expect((await unlist([ids.Kids!])).statusCode).toBe(400);
    expect((await unlist([ids.Sam!])).json()).toEqual({ server: 'skipped', onWatchlistOf: [ids.Alex] });
    expect([kinds('Alex', bride), kinds('Sam', bride)]).toEqual([['later'], []]);
    expect((await pick()).onWatchlistOf).toEqual([ids.Alex]);
    await unlist([ids.Alex!]);
  });

  it("only undoes a member's marks from tonight, not ones they made before", async () => {
    const cookie = cookiesOf(await together(['Alex', 'Sam']));
    const coco = movieId('Coco');
    const monthAgo = ctx.store.addFeedback(ids.Sam!, coco, 'never', Date.now() - 30 * 24 * 60 * 60 * 1000);
    expect((await undo(cookie, monthAgo)).statusCode).toBe(404);
    expect(kinds('Sam', coco)).toEqual(['never']);
    ctx.store.deleteFeedback(ids.Sam!, monthAgo);
    // The device's own profile can still restore its older marks, as Settings does.
    const alexOwn = ctx.store.addFeedback(ids.Alex!, coco, 'never', Date.now() - 30 * 24 * 60 * 60 * 1000);
    expect((await undo(cookie, alexOwn)).statusCode).toBe(200);
  });

  it('remembers a movie a group starts playing, once however often Watch is tapped', async () => {
    const cookie = cookiesOf(await together(['Alex', 'Sam']));
    const shrek = movieId('Shrek');
    for (let i = 0; i < 2; i++) await feedback(cookie, { movieId: shrek, kind: 'accepted' });
    const pending = ctx.store.pendingTogether().filter((t) => t.movieId === shrek);
    expect(pending.map((t) => [...t.profileIds].sort((a, b) => a - b))).toEqual([[ids.Alex, ids.Sam].sort((a, b) => a! - b!)]);
    expect([kinds('Alex', shrek), kinds('Sam', shrek)]).toEqual([['accepted', 'accepted'], ['accepted', 'accepted']]);
    // On their own, a play is just the profile's.
    await feedback(cookiesOf(await select('Alex')), { movieId: movieId('Elf'), kind: 'accepted' });
    expect(ctx.store.pendingTogether().some((t) => t.movieId === movieId('Elf'))).toBe(false);
  });

  it("is back to one profile once the evening's over", async () => {
    const alex = cookiesOf(await select('Alex'));
    const ended = `curatorr_together=${encodeURIComponent(app.signCookie(`${ids.Sam}|${Date.now() - 1000}`))}`;
    expect(await group(`${alex}; ${ended}`)).toEqual(['Alex']);
  });
});

describe('how long a group lasts', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('until 4 am, also when the evening runs past midnight', () => {
    vi.stubEnv('TZ', 'Europe/Bucharest');
    expect(togetherUntil(Date.parse('2026-10-11T21:00:00+03:00'))).toBe(Date.parse('2026-10-12T04:00:00+03:00'));
    expect(togetherUntil(Date.parse('2026-10-12T01:30:00+03:00'))).toBe(Date.parse('2026-10-12T04:00:00+03:00'));
    // The night the clocks go back.
    expect(togetherUntil(Date.parse('2026-10-24T22:00:00+03:00'))).toBe(Date.parse('2026-10-25T04:00:00+02:00'));
    expect(togetherUntil(Date.parse('2026-10-25T03:30:00+02:00'))).toBe(Date.parse('2026-10-25T04:00:00+02:00'));
  });

  it('for the whole next evening when it starts right after a turnover the clocks changed', () => {
    vi.stubEnv('TZ', 'Europe/Bucharest');
    expect(togetherUntil(Date.parse('2026-03-29T04:30:00+03:00'))).toBe(Date.parse('2026-03-30T04:00:00+03:00'));
  });
});
