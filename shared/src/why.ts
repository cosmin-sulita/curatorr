// "Why isn't this offered?": everything that keeps a movie out of the usual picks, or where it ranks when nothing does.
// It goes by what the picks go by (`picking` in the server's recommend.ts), so the two can't disagree.
import { isRested, lastSeen, restedFrom, type PastViewer } from './again.ts';
import { allowedFor, excludedIds, onServer, type ProfileContext } from './eligibility.ts';
import { wizardOptions } from './facets.ts';
import { watchTimes } from './howWasIt.ts';
import { profileSignals, skippedUntil, wantedIds } from './personal.ts';
import { MAX_RESULTS, rankMovies, type RankOptions } from './ranking.ts';
import { shelfMovies } from './shelves.ts';
import { seenEchoes } from './taste.ts';
import { TASTE_CHIP } from './tastePoints.ts';
import { MIN_OPTION_COUNT, WATCH_AGAIN, genreById } from './taxonomy.ts';
import {
  isVerdict,
  type Criteria,
  type FeedbackKind,
  type MediaServer,
  type Movie,
  type SeenBy,
  type WhyLower,
  type WhyPlace,
  type WhyReason,
} from './types.ts';

/** One of those picking, with what only goes for them. */
export interface WhyPerson extends PastViewer {
  ruledOut: ReadonlySet<string>;
  limits: Pick<ProfileContext, 'allowedCerts' | 'available'>;
  /** Curatorr hasn't read yet what they can open on the media server. */
  unread: boolean;
}

/** What the picks go by, and the people it was worked out for. */
export interface WhyInput {
  ctx: ProfileContext;
  eligible: Movie[];
  opts: RankOptions;
  people: WhyPerson[];
  /** The media server Curatorr uses, also while matching isn't working. */
  server: MediaServer | null;
}

/** Everything that keeps the movie out, so that undoing one thing never brings up the next. None: it can come up. */
export function whyOut(m: Movie, input: WhyInput): WhyReason[] {
  const { ctx, people } = input;
  const reasons: WhyReason[] = [];

  for (const kind of ['never', 'disliked'] as const) {
    const said = people.flatMap((p) => {
      const at = latest(p, m, kind);
      return at == null ? [] : [{ id: p.profileId, at }];
    });
    if (said.length) reasons.push({ kind, who: said.map((s) => s.id), at: Math.max(...said.map((s) => s.at)) });
  }

  const seen = seenReason(m, input);
  if (seen) reasons.push(seen);

  for (const genre of m.genres) {
    const who = people.filter((p) => p.ruledOut.has(genre));
    if (who.length) reasons.push({ kind: 'genre', who: who.map((p) => p.profileId), genre });
  }

  const first = ctx.sagas?.blockedBy.get(m.id);
  if (first) {
    const { id, title, year, posterUrl } = first;
    reasons.push({ kind: 'saga', first: { id, title, year, posterUrl } });
  }

  if (ctx.requireServer && !onServer(m, ctx.requireServer)) {
    // Nobody can open it there, so what each person can open has nothing to add.
    reasons.push({ kind: 'server' });
  } else {
    for (const limit of ['library', 'rating', 'unread'] as const) {
      const who = people.filter((p) => !allowedFor(m, p.limits) && limitOf(p) === limit);
      if (who.length) reasons.push({ kind: 'limits', who: who.map((p) => p.profileId), limit });
    }
  }

  // It only comes back by itself when nothing else keeps it out.
  return reasons.length > 1 ? reasons.map((r) => (r.kind === 'seen' ? { ...r, from: null } : r)) : reasons;
}

/** What someone's limits go by: the list of what they can open once it's read, or their restriction's age ratings. */
const limitOf = (p: WhyPerson) => (p.unread ? 'unread' : p.limits.available ? 'library' : 'rating');

/** When they last marked the movie so, or said so about it. */
function latest(p: WhyPerson, m: Movie, kind: FeedbackKind): number | null {
  const times = p.feedback.flatMap((e) => (e.movieId === m.id && e.kind === kind ? [e.createdAt] : []));
  return times.length ? Math.max(...times) : null;
}

/** Who has seen the movie, if that keeps it out, and when it comes back. */
function seenReason(m: Movie, { ctx, eligible, opts, people, server }: WhyInput): WhyReason | null {
  const marks = ctx.feedback.filter((e) => e.movieId === m.id && e.kind === 'seen');
  if (!excludedIds({ ...ctx, feedback: marks }).has(m.id)) return null;

  const viewers = people.flatMap((p): (SeenBy & { last: number })[] => {
    const echo = seenEchoes(p.feedback);
    const marked = latest(p, m, 'seen');
    // A watched movie that may come up again is only out for a "Seen it".
    const watched =
      !ctx.included?.has(m.id) &&
      (p.watched.some((w) => w.movieId === m.id && !echo(w)) ||
        (!server && p.feedback.some((e) => e.movieId === m.id && isVerdict(e.kind))));
    if (!watched && marked == null) return [];
    const at = watched ? (watchTimes(p, new Map([[m.id, m]]), opts.now, server).get(m.id) ?? null) : null;
    return [{ id: p.profileId, watched, at, marked, last: lastSeen(p, server).get(m.id) ?? 0 }];
  });

  // Known only while seen movies may come back (`app.watchAgain`).
  const before = opts.seen?.get(m.id);
  const all = people.every((p) => p.seen.has(m.id));
  // For someone it's new to, it's only out because of who saw it lately.
  const lately = before && !all ? viewers.filter((v) => !isRested(v.last, opts.now)) : [];
  // While watched movies may come up, one comes back to the usual picks, unless a "Seen it" keeps it out of those.
  const usual = Boolean(opts.includeWatched) && !marks.length;
  const comesBack = usual || (before && !before.rested && (!all || before.favourite));
  const lasts = people.map((p) => lastSeen(p, server).get(m.id) ?? 0);
  return {
    kind: 'seen',
    people: (lately.length ? lately : viewers).map(({ last: _, ...v }) => v),
    shortcut: all && !usual,
    from: comesBack ? restedFrom(Math.max(...lasts)) : null,
    on: shortcutWith(m, eligible, ctx, opts),
  };
}

/** The first question's shortcut that offers a movie everyone has seen: Watch again, or the season's. */
function shortcutWith(m: Movie, eligible: Movie[], ctx: ProfileContext, opts: RankOptions): string | null {
  if (!opts.again?.some((a) => a.id === m.id)) return null;
  const shelf = { seen: opts.seen, again: opts.again, wanted: wantedIds(opts.watchlist, ctx.feedback) };
  const { shelves = [] } = wizardOptions(eligible, 'genre', {}, { ...shelf, now: opts.now, image: () => null });
  const on = shelves.filter((s) => shelfMovies(eligible, s.id, opts.now, shelf).some((o) => o.id === m.id));
  return (on.find((s) => s.id === WATCH_AGAIN.id) ?? on[0])?.id ?? null;
}

/** Where the movie ranks tonight before any question is answered, and what holds it down; null when it can't come up. */
export function placeOf(m: Movie, { ctx, eligible, opts, people }: WhyInput): WhyPlace | null {
  const matches = (c: Criteria) =>
    rankMovies(eligible, c, ctx.feedback, { ...opts, limit: Infinity }).filter((r) => r.tier === 0);
  const placeIn = (ranked: { movie: Movie }[]) => ranked.findIndex((r) => r.movie.id === m.id) + 1;

  const ranked = matches({});
  const at = placeIn(ranked);
  if (!at) return null;

  const genres = m.genres.flatMap((genre) => {
    // The ones the first question offers, which narrow anything down.
    if (!genreById.has(genre)) return [];
    const others = matches({ genre });
    return others.length >= MIN_OPTION_COUNT ? [{ genre, at: placeIn(others), of: others.length }] : [];
  });
  // Only where a list of picks would show it.
  const better = genres.filter((g) => g.at < at && g.at <= MAX_RESULTS);
  const best = better.sort((a, b) => a.at - b.at || b.of - a.of)[0] ?? null;

  const { parts, passed, quality } = ranked[at - 1]!;
  const lower: WhyLower[] = [];
  const signals = profileSignals(ctx.feedback, opts);
  if (parts!.skip < 0) {
    const skips = ctx.feedback.flatMap((e) => (e.movieId === m.id && e.kind === 'skipped' ? [e.createdAt] : []));
    const { last, count } = signals.skips.get(m.id)!;
    lower.push({ kind: 'skipped', at: last, times: count, until: skippedUntil(skips, opts.now), tonight: passed });
  }
  if (parts!.shown < 0) lower.push({ kind: 'shown', evenings: signals.shownEvenings.get(m.id)! });
  if (parts!.seen < 0) {
    lower.push({ kind: 'seen', who: people.flatMap((p) => (p.seen.has(m.id) ? [p.profileId] : [])) });
  }
  // As far down as taste goes up before a pick says so.
  if (parts!.taste <= -TASTE_CHIP) lower.push({ kind: 'taste' });
  const middle = ranked.map((r) => r.quality).sort((a, b) => a - b)[Math.floor(ranked.length / 2)]!;
  if (quality < middle) {
    const { rt, imdb, tmdb } = m.ratings;
    const audience = imdb ? { site: 'IMDb' as const, score: imdb } : tmdb ? { site: 'TMDB' as const, score: tmdb } : null;
    lower.push({ kind: 'ratings', critics: rt || null, audience });
  }
  return { at, of: ranked.length, best, lower };
}
