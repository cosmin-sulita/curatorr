// "Decide from every phone": everyone watching together swipes the same movies on their own phone, and the first one they
// all like wins. It's over within the evening, so it's only kept in memory: a restart ends it, and they start again.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  allThrough,
  allowedFor,
  closestMovies,
  dayEnd,
  everyonesPick,
  type Deciding,
  type DecidingAction,
  type Pick,
  type Swipes,
} from '@curatorr/shared';
import type { FastifyBaseLogger } from 'fastify';
import { HttpError } from '../http.ts';
import type { ProfileRow, StoredMovie, Store } from '../store.ts';
import { saveFeedback, undoFeedback } from './marks.ts';
import { countUndealt, limitsFor, shortlistFor, toDTO, type Asked } from './recommend.ts';
import { startedTogether } from './together.ts';

/** Left alone this long, it's over: they settled on something without Curatorr, or went to bed. */
const IDLE_MS = 3 * 60 * 60 * 1000;

/** Someone picked to decide along. */
interface Person {
  id: number;
  joined: boolean;
  /** Everything they swiped, also in the rounds before. */
  swipes: Map<number, boolean>;
  /** The "Not tonight" each no was saved as, by movie, for Undo. */
  passes: Map<number, number>;
}

/** Movies a group is deciding between. Who started it comes first among `people`. */
export interface Decision {
  id: string;
  phase: Deciding['phase'];
  people: Person[];
  asked: Asked;
  /** Every movie dealt so far, and the ones to swipe now. */
  dealt: Pick[];
  round: number;
  movieIds: number[];
  /** How many more there are to deal, once nothing matched. */
  more: number;
  decided: Deciding['decided'];
  /** When someone tapped Watch, and the rows it saved. */
  watching: { at: number; saved: { profileId: number; id: number }[] } | null;
  touchedAt: number;
  /** When the group ends too: the 4 am turnover. */
  until: number;
}

/** What's being decided in each store, the latest last. */
const allDecisions = new WeakMap<Store, Decision[]>();

/** The ones that aren't over yet. */
function decisions(store: Store, now: number): Decision[] {
  const going = (allDecisions.get(store) ?? []).filter((d) => now < d.until && now - d.touchedAt < IDLE_MS);
  allDecisions.set(store, going);
  return going;
}

/** What this profile was last picked to decide along on, or joined. */
export function decisionFor(store: Store, profileId: number, now = Date.now()): Decision | null {
  return decisions(store, now).findLast((d) => d.people.some((p) => p.id === profileId)) ?? null;
}

/** The people still there: a profile can be removed or hidden meanwhile. */
const rowsOf = (store: Store, d: Decision): ProfileRow[] =>
  d.people.flatMap((p) => {
    const row = store.profileRow(p.id);
    return row && !row.hidden ? [row] : [];
  });

/** Whoever joined, and is still there: whom a movie has to please. */
function voters(store: Store, d: Decision) {
  const there = new Set(rowsOf(store, d).map((r) => r.id));
  return d.people.filter((p) => p.joined && there.has(p.id));
}

const swipesOf = (people: Person[]): Swipes[] => people.map((p) => p.swipes);

/**
 * Deals the movies for what a group asked, on the phone of the first of `rows`, who is in at once. Whatever one of them
 * was already deciding on is over, unless it's this very thing: then nobody loses their swipes, and it goes on.
 */
export async function startDeciding(store: Store, rows: ProfileRow[], asked: Asked): Promise<Decision> {
  const going = decisionFor(store, rows[0]!.id);
  const same = going && isDeepStrictEqual([going.people.map((p) => p.id), going.asked], [rows.map((r) => r.id), asked]);
  if (same && (going.phase === 'gathering' || going.phase === 'swiping')) return going;
  const picks = await shortlistFor(store, rows, asked, new Set());
  if (picks.length < 2) throw new HttpError(409, 'There are too few movies to decide between');
  const now = Date.now();
  const d: Decision = {
    id: randomUUID(),
    phase: 'gathering',
    people: rows.map((row, i) => ({ id: row.id, joined: i === 0, swipes: new Map(), passes: new Map() })),
    asked,
    dealt: picks,
    round: 1,
    movieIds: picks.map((p) => p.movie.id),
    more: 0,
    decided: null,
    watching: null,
    touchedAt: now,
    until: dayEnd(now),
  };
  const ids = new Set(rows.map((r) => r.id));
  const others = decisions(store, now).filter((other) => !other.people.some((p) => p.joined && ids.has(p.id)));
  allDecisions.set(store, [...others, d]);
  return d;
}

/** What `profileId`'s phone shows of it. How the others swiped stays out of it until nothing matched. */
export function decidingFor(store: Store, d: Decision, profileId: number): Deciding {
  const inRound = (p: Person) => d.movieIds.filter((id) => p.swipes.has(id)).length;
  const me = d.people.find((p) => p.id === profileId)!;
  return {
    id: d.id,
    phase: d.phase,
    startedBy: d.people[0]!.id,
    people: rowsOf(store, d).map((row) => {
      const person = d.people.find((p) => p.id === row.id)!;
      return { id: row.id, name: row.name, avatarUrl: row.avatar_url, joined: person.joined, swiped: inRound(person) };
    }),
    round: d.round,
    movieIds: d.movieIds,
    mine: [...me.swipes].flatMap(([movieId, like]) => (d.movieIds.includes(movieId) ? [{ movieId, like }] : [])),
    closest: d.phase === 'closest' ? closestMovies(d.dealt.map((p) => p.movie.id), voters(store, d)) : [],
    more: d.phase === 'closest' ? d.more : 0,
    decided: d.decided,
    watchingSince: d.watching?.at ?? null,
  };
}

/** Every movie dealt so far. Watch opens the copy of the profile that asks. */
export const dealtMovies = (store: Store, d: Decision, profileId: number): Pick[] =>
  d.dealt.map((p) => {
    const movie = store.movie(p.movie.id);
    return movie ? { ...p, movie: toDTO(store, movie, profileId) } : p;
  });

/**
 * What someone deciding along did. One that comes too late, since another phone was quicker, changes nothing: their phone
 * shows how things are now.
 */
export async function decide(store: Store, d: Decision, row: ProfileRow, action: DecidingAction, log: FastifyBaseLogger) {
  const me = d.people.find((p) => p.id === row.id)!;
  const now = Date.now();
  if (action.do === 'join') me.joined = true;
  else if (!me.joined) throw new HttpError(409, 'Join first');
  d.touchedAt = now;

  switch (action.do) {
    case 'join':
      // Everyone's in, so nobody has to start it.
      if (d.phase === 'gathering' && voters(store, d).length === rowsOf(store, d).length) d.phase = 'swiping';
      break;
    case 'start':
      if (d.phase === 'gathering' && voters(store, d).length > 1) d.phase = 'swiping';
      break;
    case 'swipe': {
      if (d.phase !== 'swiping' || !d.movieIds.includes(action.movieId) || me.swipes.has(action.movieId)) break;
      me.swipes.set(action.movieId, action.like);
      settle(store, d);
      const movie = action.like ? null : theirs(store, action.movieId, [row]);
      // Their own "Not tonight", nobody else's.
      if (movie) me.passes.set(movie.id, (await saveFeedback(store, [row], movie, 'skipped', log, now)).ids[0]!);
      break;
    }
    case 'unswipe':
      if (d.phase !== 'swiping' || !d.movieIds.includes(action.movieId)) break;
      me.swipes.delete(action.movieId);
      await takeBack(store, row.id, me.passes.get(action.movieId), log);
      me.passes.delete(action.movieId);
      break;
    case 'finish':
      if (d.phase === 'swiping') nothingMatched(store, d);
      break;
    case 'more':
      if (d.phase === 'closest') await dealMore(store, d);
      break;
    case 'choose':
      if (d.phase !== 'closest' || !d.dealt.some((p) => p.movie.id === action.movieId)) break;
      d.phase = 'decided';
      d.decided = { movieId: action.movieId, by: row.id };
      break;
    case 'reopen':
      // Not one everyone liked, nor once they started it.
      if (d.decided?.by == null || d.watching) break;
      d.phase = 'closest';
      d.decided = null;
      break;
    case 'watch':
      if (d.phase === 'decided' && !d.watching) await watch(store, d, log, now);
      break;
    case 'unwatch': {
      const saved = d.watching?.saved ?? [];
      d.watching = null;
      for (const { profileId, id } of saved) await takeBack(store, profileId, id, log);
      break;
    }
    case 'cancel':
      if (row.id !== d.people[0]!.id) throw new HttpError(403, 'Only whoever started it can call it off');
      allDecisions.set(store, decisions(store, now).filter((other) => other !== d));
  }
}

/** After a swipe: a movie everyone likes wins, and once all of them are through without one, the closest ones show. */
function settle(store: Store, d: Decision) {
  const everyone = swipesOf(voters(store, d));
  const movieId = everyonesPick(d.movieIds, everyone);
  if (movieId != null) {
    d.phase = 'decided';
    d.decided = { movieId, by: null };
  } else if (allThrough(d.movieIds, everyone)) nothingMatched(store, d);
}

function nothingMatched(store: Store, d: Decision) {
  d.phase = 'closest';
  try {
    d.more = countUndealt(store, rowsOf(store, d), d.asked, dealtIds(d));
  } catch (err) {
    // "Something like…" a movie that has left the library meanwhile.
    if (!(err instanceof HttpError)) throw err;
    d.more = 0;
  }
}

async function dealMore(store: Store, d: Decision) {
  const picks = await shortlistFor(store, rowsOf(store, d), d.asked, dealtIds(d));
  // Another phone was quicker while these were looked up: it dealt them, or settled on one of the closest.
  if (!picks.length || d.phase !== 'closest') return;
  d.dealt.push(...picks);
  d.movieIds = picks.map((p) => p.movie.id);
  d.round++;
  d.phase = 'swiping';
}

const dealtIds = (d: Decision) => new Set(d.dealt.map((p) => p.movie.id));

/** Watch, tapped on any of the phones: the group started the movie, also whoever has no phone of their own. */
async function watch(store: Store, d: Decision, log: FastifyBaseLogger, now: number) {
  const rows = rowsOf(store, d);
  const movie = theirs(store, d.decided!.movieId, rows);
  if (!movie) throw new HttpError(404, 'Movie not found');
  // At once, so a second phone's tap finds it.
  d.watching = { at: now, saved: [] };
  startedTogether(store, movie.id, rows.map((r) => r.id), now);
  const { ids } = await saveFeedback(store, rows, movie, 'accepted', log, now);
  d.watching = { at: now, saved: rows.map((r, i) => ({ profileId: r.id, id: ids[i]! })) };
}

/** The movie, unless it left the library or someone's limits keep it from them by now: nothing is saved about it then. */
function theirs(store: Store, movieId: number, rows: ProfileRow[]): StoredMovie | null {
  const movie = store.movie(movieId);
  return movie && allowedFor(movie, limitsFor(store, rows)) ? movie : null;
}

async function takeBack(store: Store, profileId: number, id: number | undefined, log: FastifyBaseLogger) {
  const entry = id != null && store.feedbackEntryOf([profileId], id);
  const row = store.profileRow(profileId);
  if (entry && row) await undoFeedback(store, row, entry, log);
}
