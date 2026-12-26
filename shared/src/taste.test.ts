import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rankMovies } from './scoring.ts';
import { tasteEvents, tasteProfile } from './taste.ts';
import type { FeedbackEvent, Movie, VerdictKind } from './types.ts';
import { DAY, movieMaker, noRatings } from './testing.ts';

const movie = movieMaker({ genres: ['Horror'], posterUrl: null, fanartUrl: null });

// 9 pm in UTC, so the 4 am turnover is well away from every event below.
const NOW = Date.parse('2026-10-08T21:00:00Z');

const zombie = (title?: string) => movie({ title, keywords: ['zombie', 'outbreak', 'survival'], themes: { zombies: 6 } });
const romance = (title?: string) =>
  movie({ title, genres: ['Romance'], keywords: ['wedding', 'love', 'paris'], themes: { romance: 6 } });
const watchedAt = (ms: Movie[], daysAgo: number) => ms.map((m) => ({ movieId: m.id, viewedAt: NOW - daysAgo * DAY }));

beforeEach(() => vi.stubEnv('TZ', 'UTC'));
afterEach(() => vi.unstubAllEnvs());

describe('tasteProfile', () => {
  it('likes movies like the ones watched', () => {
    const seen = Array.from({ length: 5 }, () => zombie());
    const [z, r] = [zombie(), romance()];
    const taste = tasteProfile([...seen, z, r], tasteEvents(watchedAt(seen, 10), []), NOW);
    expect(taste.affinity(z)).toBeGreaterThan(taste.affinity(r));
  });

  it('counts for nothing without history, and for more with more of it', () => {
    const library = Array.from({ length: 30 }, () => zombie());
    const confidence = (n: number) => tasteProfile(library, tasteEvents(watchedAt(library.slice(0, n), 5), []), NOW).confidence;
    expect(confidence(0)).toBe(0);
    expect(confidence(10)).toBeCloseTo(0.5, 5);
    expect(confidence(30)).toBeGreaterThan(confidence(10));
  });

  it('leans toward what was watched lately', () => {
    const longAgo = Array.from({ length: 5 }, () => romance());
    const lately = Array.from({ length: 5 }, () => zombie());
    const [z, r] = [zombie(), romance()];
    const events = tasteEvents([...watchedAt(longAgo, 400), ...watchedAt(lately, 7)], []);
    const taste = tasteProfile([...longAgo, ...lately, z, r], events, NOW);
    expect(taste.affinity(z)).toBeGreaterThan(taste.affinity(r));
  });

  it("leaves tonight's watches until tomorrow, so the picks stay put all evening", () => {
    const seen = Array.from({ length: 5 }, () => zombie());
    const events = tasteEvents(watchedAt(seen, 1 / 24), []);
    expect(tasteProfile(seen, events, NOW).confidence).toBe(0);
    expect(tasteProfile(seen, events, NOW + DAY).confidence).toBeGreaterThan(0);
  });

  it("doesn't like a movie more for having been started, only what's like it", () => {
    const seen = Array.from({ length: 5 }, () => zombie());
    const [started, alike, z] = [romance(), romance(), zombie()];
    const library = [...seen, started, alike, z];
    const accepted = { movieId: started.id, kind: 'accepted' as const, createdAt: NOW - DAY };
    const before = tasteProfile(library, tasteEvents(watchedAt(seen, 10), []), NOW);
    const after = tasteProfile(library, tasteEvents(watchedAt(seen, 10), [accepted]), NOW);
    expect(after.affinity(started)).toBeCloseTo(before.affinity(started), 10);
    expect(after.affinity(alike)).toBeGreaterThan(before.affinity(alike));
  });

  it("finds nothing like the only movie watched in itself", () => {
    const [only, z] = [romance(), zombie()];
    const taste = tasteProfile([only, z], tasteEvents(watchedAt([only], 10), []), NOW);
    expect(taste.affinity(only)).toBe(0);
  });

  it('explains a pick with the watched movie it resembles most', () => {
    const night = zombie('Night of the Living Dead');
    const notebook = romance('The Notebook');
    const pick = zombie();
    const taste = tasteProfile([night, notebook, pick], tasteEvents(watchedAt([night, notebook], 10), []), NOW);
    expect(taste.because(pick)).toEqual({ movie: night, loved: false });
  });

  it("explains a pick only with a watched movie it may name, such as one everyone picking may see", () => {
    const dawn = movie({ title: 'Dawn of the Dead', certification: 'R', keywords: ['zombie', 'outbreak', 'survival'], themes: { zombies: 6 } });
    const shaun = movie({ title: 'Shaun of the Dead', certification: 'PG', keywords: ['zombie', 'pub'], themes: { zombies: 3 } });
    const pick = zombie();
    const library = [dawn, shaun, pick];
    const events = tasteEvents(watchedAt([dawn, shaun], 10), []);
    expect(tasteProfile(library, events, NOW).because(pick)?.movie.title).toBe('Dawn of the Dead');
    const notR = (m: Movie) => m.certification !== 'R';
    const taste = tasteProfile(library, events, NOW, notR);
    expect(taste.because(pick)?.movie.title).toBe('Shaun of the Dead');
    // What it likes stays the same.
    expect(taste.affinity(pick)).toBe(tasteProfile(library, events, NOW).affinity(pick));
  });
});

describe('what they said of a movie', () => {
  const said = (m: Movie, kind: VerdictKind, daysAgo = 1): FeedbackEvent => ({
    movieId: m.id,
    kind,
    createdAt: NOW - daysAgo * DAY,
  });

  it('makes more of a movie they loved, and less of one that was fine, than of one they said nothing of', () => {
    const [seenZombie, seenRomance, z, r] = [zombie(), romance(), zombie(), romance()];
    const library = [seenZombie, seenRomance, z, r];
    const watched = watchedAt([seenZombie, seenRomance], 10);
    /** How much more it likes another zombie movie than another romance. */
    const lean = (...feedback: FeedbackEvent[]) => {
      const taste = tasteProfile(library, tasteEvents(watched, feedback), NOW);
      return taste.affinity(z) - taste.affinity(r);
    };
    expect(lean()).toBeCloseTo(0, 10);
    expect(lean(said(seenZombie, 'loved'))).toBeGreaterThan(0.1);
    expect(lean(said(seenZombie, 'fine'))).toBeLessThan(-0.1);
    expect(lean(said(seenZombie, 'disliked'))).toBeLessThan(lean(said(seenZombie, 'fine')));
  });

  it('likes fewer movies like one that wasn\'t for them, though one bad horror movie doesn\'t rule out horror', () => {
    const [good, bad, z, r] = [zombie(), zombie(), zombie(), romance()];
    const library = [good, bad, z, r];
    const only = tasteProfile(library, tasteEvents(watchedAt([bad], 10), [said(bad, 'disliked')]), NOW);
    expect(only.affinity(z)).toBeLessThan(-0.9);
    expect(only.affinity(z)).toBeLessThan(only.affinity(r));
    const both = tasteProfile(library, tasteEvents(watchedAt([good, bad], 10), [said(bad, 'disliked')]), NOW);
    expect(both.affinity(z)).toBeGreaterThan(both.affinity(r));
  });

  it('compares a movie that may come up again with the rest of the taste, below 0 when it is unlike it', () => {
    const [disliked, started] = [zombie(), zombie()];
    const accepted: FeedbackEvent = { movieId: started.id, kind: 'accepted', createdAt: NOW - DAY };
    const events = tasteEvents(watchedAt([disliked], 10), [said(disliked, 'disliked'), accepted]);
    expect(tasteProfile([disliked, started], events, NOW).affinity(started)).toBeLessThan(-0.9);
  });

  it('names a movie they loved as one they loved, and never one that wasn\'t for them', () => {
    const [night, dawn, pick] = [zombie('Night of the Living Dead'), zombie('Dawn of the Dead'), zombie()];
    const library = [night, dawn, pick];
    const watched = watchedAt([night, dawn], 10);
    const because = (...feedback: FeedbackEvent[]) =>
      tasteProfile(library, tasteEvents(watched, feedback), NOW).because(pick);
    expect(because(said(dawn, 'loved'))).toEqual({ movie: dawn, loved: true });
    expect(because(said(night, 'disliked'))).toEqual({ movie: dawn, loved: false });
    expect(because(said(night, 'disliked'), said(dawn, 'disliked'))).toBeNull();
  });

  it("counts at once for last night's movie, and from tomorrow for tonight's", () => {
    const [lastNight, tonight, z] = [zombie(), zombie(), zombie()];
    const library = [lastNight, tonight, z];
    const watched = [...watchedAt([lastNight], 1), ...watchedAt([tonight], 1 / 24)];
    const justNow = (m: Movie) => said(m, 'loved', 0);
    const taste = tasteProfile(library, tasteEvents(watched, [justNow(lastNight), justNow(tonight)]), NOW);
    expect(taste.confidence).toBeCloseTo(1 / 11, 10);
    expect(taste.because(z)?.movie).toBe(lastNight);
  });
});

describe('tasteEvents', () => {
  it('weighs a movie by what they said of it, dated by the watch', () => {
    const [loved, fine, disliked] = [movie(), movie(), movie()];
    const [closed, marked, undated] = [movie(), movie(), movie()];
    const watch = (m: Movie, viewedAt: number | null = NOW - 2 * DAY) => ({ movieId: m.id, viewedAt });
    const reply = (m: Movie, kind: FeedbackEvent['kind']) => ({ movieId: m.id, kind, createdAt: NOW });
    const events = tasteEvents(
      [watch(loved), watch(fine), watch(disliked), watch(closed), watch(undated, null)],
      [
        reply(loved, 'loved'),
        reply(fine, 'fine'),
        reply(disliked, 'disliked'),
        reply(closed, 'dismissed'),
        // Watched along on another account: only the mark says so, and what they said.
        { movieId: marked.id, kind: 'seen', createdAt: NOW - DAY },
        reply(marked, 'loved'),
        reply(undated, 'loved'),
      ],
    );
    expect(events).toEqual([
      { movieId: loved.id, at: NOW - 2 * DAY, weight: 2, loved: true },
      { movieId: fine.id, at: NOW - 2 * DAY, weight: 0.5 },
      { movieId: disliked.id, at: NOW - 2 * DAY, weight: -0.5 },
      { movieId: closed.id, at: NOW - 2 * DAY, weight: 1 },
      { movieId: undated.id, at: NOW, weight: 2, loved: true },
      { movieId: marked.id, at: NOW - DAY, weight: 2, loved: true },
    ]);
  });

  it('counts a movie once, by its strongest sign', () => {
    const [a, b] = [movie(), movie()];
    const events = tasteEvents(
      [{ movieId: a.id, viewedAt: NOW - DAY }],
      [
        { movieId: a.id, kind: 'seen', createdAt: NOW },
        { movieId: b.id, kind: 'seen', createdAt: NOW },
        { movieId: b.id, kind: 'skipped', createdAt: NOW },
      ],
    );
    expect(events).toEqual([
      { movieId: a.id, at: NOW - DAY, weight: 1 },
      { movieId: b.id, at: NOW, weight: 0.3 },
    ]);
  });

  it('counts the watch "Seen it" made on the media server as the mark, not as a watch', () => {
    const [a, b] = [movie(), movie()];
    // Plex dates it when Curatorr marks it, in whole seconds, so just before the mark; another server's clock may run ahead.
    const events = tasteEvents(
      [
        { movieId: a.id, viewedAt: NOW - 1000 },
        { movieId: b.id, viewedAt: NOW + 2 * 60_000 },
      ],
      [
        { movieId: a.id, kind: 'seen', createdAt: NOW, serverSynced: true },
        { movieId: b.id, kind: 'seen', createdAt: NOW, serverSynced: true },
      ],
    );
    expect(events).toEqual([
      { movieId: a.id, at: NOW, weight: 0.3 },
      { movieId: b.id, at: NOW, weight: 0.3 },
    ]);
  });

  it('still counts a real watch of a movie marked "Seen it"', () => {
    const [rewatched, watchedFirst] = [movie(), movie()];
    const events = tasteEvents(
      [
        { movieId: rewatched.id, viewedAt: NOW + 3 * DAY },
        // Watched in Plex just before the tap, so the mark had nothing to change there.
        { movieId: watchedFirst.id, viewedAt: NOW - 5 * 60_000 },
      ],
      [
        { movieId: rewatched.id, kind: 'seen', createdAt: NOW, serverSynced: true },
        { movieId: watchedFirst.id, kind: 'seen', createdAt: NOW },
      ],
    );
    expect(events).toEqual([
      { movieId: rewatched.id, at: NOW + 3 * DAY, weight: 1 },
      { movieId: watchedFirst.id, at: NOW - 5 * 60_000, weight: 1 },
    ]);
  });
});

describe('ranking with taste', () => {
  // 30 zombie movies watched: taste counts three quarters, worth ±4.5 points between two candidates.
  const seen = Array.from({ length: 30 }, (_, i) => zombie(i === 0 ? 'Dawn of the Dead' : undefined));
  const z = { ...zombie(), ratings: { ...noRatings, rt: 80 } };
  const r = { ...romance(), ratings: { ...noRatings, rt: 82 } };
  const tasteOf = (watches = seen) => tasteProfile([...seen, z, r], tasteEvents(watchedAt(watches, 3), []), NOW);

  it('puts what the profile tends to watch first, and says why', () => {
    const ranked = rankMovies([r, z], {}, [], { now: NOW, seed: 'test', taste: tasteOf() });
    expect(ranked.map((x) => x.movie.id)).toEqual([z.id, r.id]);
    expect(ranked[0]!.reasons[0]).toEqual({ kind: 'taste', label: 'Because you watched Dawn of the Dead' });
    expect(ranked[1]!.reasons.some((x) => x.kind === 'taste')).toBe(false);
  });

  it('changes nothing without history', () => {
    const without = rankMovies([r, z], {}, [], { now: NOW, seed: 'test' });
    expect(rankMovies([r, z], {}, [], { now: NOW, seed: 'test', taste: tasteOf([]) })).toEqual(without);
  });

  it('keeps the personal chips first and the rating last', () => {
    const ranked = rankMovies([r, z], {}, [], { now: NOW, seed: 'test', taste: tasteOf(), requested: new Set([z.id]) });
    expect(ranked[0]!.reasons.map((x) => x.kind)).toEqual(['requested', 'taste', 'rating']);
  });
});
