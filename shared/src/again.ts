// "Watch again": the movies someone picking has seen before, and when they may come back.
import { DAY, dayEnd, dayStart } from './clock.ts';
import { watchTimes, type Viewer } from './howWasIt.ts';
import { seenEchoes } from './taste.ts';
import { isVerdict, type MediaServer, type Movie } from './types.ts';

/**
 * A movie rests this long after someone picking last saw it: ten months, so last December's Christmas movies are back
 * this December.
 */
const REST_DAYS = 300;

/** Whether a movie last seen at `at` may come back on the evening `now` belongs to. */
export const isRested = (at: number, now: number) => at <= dayStart(now) - REST_DAYS * DAY;

/** The start of the first evening a movie last seen at `at` may come back on, going by `isRested`. */
export function restedFrom(at: number) {
  const over = at + REST_DAYS * DAY;
  return dayStart(over) === over ? over : dayEnd(over);
}

/** A movie someone picking has seen before. */
export interface SeenBefore {
  /** Who has seen it, when it's new to someone else picking; null when everyone has. */
  by: string[] | null;
  /** How many people are picking. */
  people: number;
  /** When it was last watched, if Curatorr knows of everyone who has seen it: a "Seen it" mark may be about years ago. */
  at: number | null;
  /** Who said they loved it. */
  lovedBy: string[];
  /** Nobody picking has seen it in the last ten months, so it may come back. */
  rested: boolean;
  /** Whether it's one for Watch again: everyone picking has seen it, and nobody found it only fine. */
  favourite: boolean;
}

/** One of those picking, and every movie they have seen: watched, or marked "Seen it". */
export interface PastViewer extends Viewer {
  name: string;
  seen: Set<number>;
}

/** What shortcuts and ranking need to know of the movies seen before. */
export interface ComingBack {
  /** Every movie someone picking has seen. */
  seen?: Map<number, SeenBefore>;
  /** The movies everyone picking has seen that may come back: a season's shortcut and Watch again offer them. */
  again?: Movie[];
}

/** Every movie someone picking has seen, as of the start of the evening, so that nothing comes back halfway through it. */
export function seenBefore(
  viewers: PastViewer[],
  movies: Movie[],
  { now, server }: { now: number; server: MediaServer | null },
): Map<number, SeenBefore> {
  const evening = dayStart(now);
  const byId = new Map(movies.map((m) => [m.id, m]));
  const people = viewers.map((v) => {
    const said = (kind: 'loved' | 'fine') => new Set(v.feedback.flatMap((e) => (e.kind === kind ? [e.movieId] : [])));
    return {
      name: v.name,
      seen: v.seen,
      last: lastSeen(v, server),
      watched: watchTimes(v, byId, evening, server),
      loved: said('loved'),
      fine: said('fine'),
    };
  });
  const out = new Map<number, SeenBefore>();
  for (const id of new Set(viewers.flatMap((v) => [...v.seen]))) {
    const who = people.filter((p) => p.seen.has(id));
    const all = who.length === people.length;
    const times = who.map((p) => p.watched.get(id));
    out.set(id, {
      by: all ? null : who.map((p) => p.name),
      people: people.length,
      at: times.every((t) => t != null) ? Math.max(...times) : null,
      lovedBy: people.flatMap((p) => (p.loved.has(id) ? [p.name] : [])),
      rested: who.every((p) => isRested(p.last.get(id) ?? 0, now)),
      favourite: all && !people.some((p) => p.fine.has(id)),
    });
  }
  return out;
}

/**
 * When someone last saw each movie, by whatever says so. A "Seen it" mark counts from when it was made: they had seen it
 * by then. A movie Curatorr has no date for was seen long ago, and so was one ticked in "Which have you seen?", also
 * once the media server has its copy of that.
 */
export function lastSeen(v: Viewer, server: MediaServer | null) {
  const last = new Map<number, number>();
  const add = (id: number, at: number) => last.set(id, Math.max(last.get(id) ?? 0, at));
  const ticked = seenEchoes(v.feedback.filter((e) => e.longAgo));
  for (const w of v.watched) if (w.viewedAt != null && !ticked(w)) add(w.movieId, w.viewedAt);
  for (const e of v.feedback) {
    if (e.longAgo) continue;
    // Without a media server, only what they did and said in Curatorr tells that they watched it, or watched it again.
    if (e.kind === 'seen' || (!server && (e.kind === 'accepted' || isVerdict(e.kind)))) add(e.movieId, e.createdAt);
  }
  return last;
}
