import { DAY, dayStart, eveningsBefore } from './clock.ts';
import { seenEchoes } from './taste.ts';
import { isReply, type FeedbackEvent, type MediaServer, type Movie } from './types.ts';

/** Only movies watched tonight or on the 13 evenings before: after that, it's hard to say how one was. */
const ASK_EVENINGS = 14;
/** Only the last few movies, answered or not, so it never turns into a survey. */
const ASK_MOVIES = 3;
/** How long a movie takes, in minutes, when Radarr doesn't know. */
export const USUAL_RUNTIME = 90;

/** What someone watched on the media server, and what they did and said in Curatorr. */
export interface Viewer {
  profileId: number;
  watched: { movieId: number; viewedAt: number | null }[];
  feedback: FeedbackEvent[];
}

/** Whom to ask "How was it?" about which movie. `daysAgo` counts evenings, from 0 for today. */
export interface ToAsk {
  profileId: number;
  movie: Movie;
  daysAgo: number;
}

/**
 * Whom to ask "How was it?", in the order to ask: about the movies everyone picking watched lately, the last one first,
 * each of `viewers` who hasn't said yet, in their order. `movies` are the ones they may all see.
 */
export function toAsk(
  viewers: Viewer[],
  movies: Movie[],
  { now, server }: { now: number; server: MediaServer | null },
): ToAsk[] {
  const byId = new Map(movies.map((m) => [m.id, m]));
  const since = dayStart(now) - (ASK_EVENINGS - 1) * DAY;
  const times = viewers.map((v) => watchTimes(v, byId, now, server));
  const lately = movies
    .flatMap((movie) => {
      const at = times.map((t) => t.get(movie.id) ?? 0);
      return at.every((t) => t >= since) ? [{ movie, at }] : [];
    })
    .sort((a, b) => Math.max(...b.at) - Math.max(...a.at))
    .slice(0, ASK_MOVIES);
  return lately.flatMap(({ movie, at }) =>
    viewers.flatMap((v, i) => {
      if (hasSaid(v, movie.id)) return [];
      return [{ profileId: v.profileId, movie, daysAgo: eveningsBefore(at[i]!, now) }];
    }),
  );
}

/** Whether they already said how it was, closed the question, or never want to see the movie again. */
const hasSaid = (v: Viewer, movieId: number) =>
  v.feedback.some((e) => e.movieId === movieId && (isReply(e.kind) || e.kind === 'never'));

/** Someone watched a movie, at the time that is known: when it ended, or when they started it. */
export interface Viewing {
  movieId: number;
  at: number;
  /** The media server's history shows it. */
  onServer: boolean;
  /** When a "Seen it" said they finished it, if that's how Curatorr knows. */
  markedAt?: number;
}

/**
 * What someone watched and when, as far as Curatorr can tell: on the media server, which knows each movie's last time
 * and where a "Seen it" mark's own copy isn't a watch, or started in Curatorr, once it should be over. With a media
 * server, one started in Curatorr only counts when it was marked "Seen it" next, as it is for whoever watched along on
 * another account. Without one, nothing else tells. "Seen it" alone doesn't count: that may have been years ago, as in
 * "Which have you seen?".
 */
export function viewings(v: Viewer, movies: Map<number, Movie>, now: number, server: MediaServer | null): Viewing[] {
  const echo = seenEchoes(v.feedback);
  const found: Viewing[] = v.watched.flatMap((w) =>
    w.viewedAt != null && !echo(w) ? [{ movieId: w.movieId, at: w.viewedAt, onServer: true }] : [],
  );

  const started = datesOf(v.feedback.filter((e) => {
    const length = (movies.get(e.movieId)?.runtime || USUAL_RUNTIME) * 60_000;
    return e.kind === 'accepted' && e.createdAt + length <= now;
  }));
  const marked = server && datesOf(v.feedback.filter((e) => e.kind === 'seen' && !e.longAgo));
  for (const [movieId, times] of started) {
    for (const at of new Set(times)) {
      if (!marked) {
        found.push({ movieId, at, onServer: false });
        continue;
      }
      // A mark is about the last one started before it.
      const next = Math.min(...times.filter((t) => t > at));
      const markedAt = Math.min(...(marked.get(movieId) ?? []).filter((t) => t >= at && t < next));
      if (Number.isFinite(markedAt)) found.push({ movieId, at, onServer: false, markedAt });
    }
  }
  return found;
}

/** The dates of each movie's events. */
function datesOf(events: FeedbackEvent[]) {
  const dates = new Map<number, number[]>();
  for (const e of events) dates.set(e.movieId, [...(dates.get(e.movieId) ?? []), e.createdAt]);
  return dates;
}

/** When someone last watched each movie, by `viewings`. */
export function watchTimes(v: Viewer, movies: Map<number, Movie>, now: number, server: MediaServer | null) {
  const times = new Map<number, number>();
  for (const { movieId, at } of viewings(v, movies, now, server)) times.set(movieId, Math.max(times.get(movieId) ?? 0, at));
  return times;
}
